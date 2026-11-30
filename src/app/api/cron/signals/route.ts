import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { deliverPendingSignalPushes } from "@/lib/signal-push";
import { db, pool } from "@/db";
import { alerts, signalEvents, signals, systemState, users } from "@/db/schema";
import { fetchModFlowSignals } from "@/lib/modflow-client";
import { withSignalWorkspace } from "@/lib/signal-cooldown";
import { getActiveSessions } from "@/lib/market-data";
import { isMarketWeekendClosed } from "@/lib/market-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\\s+/i, "") ?? "";
  if (!secret || !supplied) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isSessionOpen(now: Date) {
  return getActiveSessions(now.getTime()).sessions.some((session) =>
    session.active && (session.code === "LDN" || session.code === "NY")
  );
}

function countReason(rejected: Record<string, number>, reason: string) {
  rejected[reason] = (rejected[reason] ?? 0) + 1;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  if (isMarketWeekendClosed("XAUUSD", now)) {
    return NextResponse.json({ ok: true, skipped: "WEEKEND_CLOSED", scanned: 0, published: 0 });
  }
  if (!isSessionOpen(now)) {
    return NextResponse.json({ ok: true, skipped: "OUTSIDE_LONDON_NEW_YORK", scanned: 0, published: 0 });
  }

  const lock = await pool.connect();
  let acquired = false;
  try {
    const result = await lock.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [741852964]);
    acquired = result.rows[0]?.locked === true;
    if (!acquired) return NextResponse.json({ ok: true, skipped: "SCAN_ALREADY_RUNNING", scanned: 0, published: 0 });

    // ModFlow is the only scanner and decision engine. An unavailable, stale, malformed,
    // or unauthenticated response stops publication; Freyr never falls back to local analysis.
    let snapshot;
    try {
      snapshot = await fetchModFlowSignals();
    } catch (error) {
      console.error("ModFlow signal scan unavailable; publication blocked:", error);
      return NextResponse.json({ ok: false, error: "MODFLOW_UNAVAILABLE", published: 0 }, { status: 503 });
    }

    const freshEvents = snapshot.signals
      .filter((event) => event.action === "enter")
      .filter((event) => Number.isFinite(event.timestamp_ms) && now.getTime() - event.timestamp_ms <= 10 * 60_000)
      .sort((a, b) => a.timestamp_ms - b.timestamp_ms);

    const owners = await db.select().from(users);
    let scanned = 1;
    let published = 0;
    let pushDelivered = 0;
    let pushFailed = 0;
    const rejected: Record<string, number> = {};

    for (const user of owners) {
      try {
        const queuedDelivery = await deliverPendingSignalPushes(user.id);
        pushDelivered += queuedDelivery.sent;
        pushFailed += queuedDelivery.failed;

        const masterKey = `automation_master:${user.id}`;
        const [masterRow] = await db.select().from(systemState).where(eq(systemState.key, masterKey)).limit(1);
        const master = masterRow?.value as { masterEnabled?: boolean; emergencyStopped?: boolean } | undefined;
        if (!master?.masterEnabled || master.emergencyStopped) {
          countReason(rejected, master?.emergencyStopped ? "EMERGENCY_STOP" : "MONITORING_DISABLED");
          continue;
        }

        for (const event of freshEvents) {
          const direction = event.direction === "buy" ? "BUY" : event.direction === "sell" ? "SELL" : null;
          const entryPrice = event.entry_price;
          const stopLoss = event.suggested_sl;
          const takeProfit = event.suggested_tp;
          const riskReward = event.risk_reward;

          // Integrity checks only. Trade direction, levels, confidence, risk/reward and
          // approval are calculated by ModFlow; Freyr does not recalculate or override them.
          if (!direction || ![entryPrice, stopLoss, takeProfit, riskReward, event.composite_score].every(
            (value) => typeof value === "number" && Number.isFinite(value) && value > 0
          ) || !event.signals.length) {
            countReason(rejected, "MALFORMED_MODFLOW_EVENT");
            continue;
          }

          const fingerprint = `MODFLOW:XAUUSD:${event.timestamp_ms}:${direction}:${entryPrice.toFixed(2)}`;
          const result = await withSignalWorkspace(user.id, async ({ tx, now: publishAt, prefs }) => {
            const [existing] = await tx.select({ id: signals.id }).from(signals).where(and(
              eq(signals.userId, user.id),
              eq(signals.fingerprint, fingerprint),
            )).limit(1);
            if (existing) return null;

            const confirmations = event.signals.map((item) =>
              `${String(item.signal_type).replaceAll("_", " ")} · ${Number(item.strength).toFixed(0)}% · ${Number(item.price_level).toFixed(2)}`
            );
            const [created] = await tx.insert(signals).values({
              userId: user.id,
              symbol: "XAUUSD",
              direction,
              timeframe: "1m",
              entryPrice,
              stopLoss,
              takeProfit,
              riskReward,
              confidence: Math.round(event.composite_score),
              strategyName: "ModFlow Orderflow",
              marketConditions: event.notes || "Signal generated and managed by ModFlow.",
              confirmations,
              invalidationRule: "Signal lifecycle and invalidation are managed exclusively by ModFlow.",
              dataSource: snapshot.source,
              dataStatus: "LIVE",
              status: "PENDING",
              fingerprint,
              publishedAt: new Date(event.timestamp_ms),
            }).returning();

            await tx.insert(signalEvents).values({
              signalId: created.id,
              eventType: "PUBLISHED",
              newStatus: "PENDING",
              observedPrice: entryPrice,
              note: "Published from an authenticated ModFlow entry event. Freyr did not recalculate or approve trade levels.",
            });

            if (prefs.newSignals) await tx.insert(alerts).values({
              userId: user.id,
              category: "SIGNAL",
              severity: "INFO",
              symbol: "XAUUSD",
              title: `New XAUUSD ${direction.toLowerCase()} signal`,
              message: "ModFlow generated a new gold signal. Open Signals to view its levels and evidence.",
            });
            return created;
          });

          if (result) {
            published++;
            const immediateDelivery = await deliverPendingSignalPushes(user.id);
            pushDelivered += immediateDelivery.sent;
            pushFailed += immediateDelivery.failed;
          } else {
            countReason(rejected, "DUPLICATE_MODFLOW_EVENT");
          }
        }
      } catch (error) {
        console.error("ModFlow signal delivery failed for user", user.id, error);
        countReason(rejected, "USER_DELIVERY_ERROR");
      }
    }

    return NextResponse.json({
      ok: true,
      engine: "modflow",
      scanned,
      modflowEvents: freshEvents.length,
      published,
      pushDelivered,
      pushFailed,
      rejected,
      session: getActiveSessions(now.getTime()).currentLabel,
    });
  } finally {
    if (acquired) await lock.query("SELECT pg_advisory_unlock($1)", [741852964]).catch(() => undefined);
    lock.release();
  }
}
