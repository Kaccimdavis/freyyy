import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { deliverPendingSignalPushes } from "@/lib/signal-push";
import { db, pool } from "@/db";
import { alerts, signalEvents, signals, systemState, users } from "@/db/schema";
import { fetchModFlowSignals } from "@/lib/modflow-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !supplied) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function countReason(rejected: Record<string, number>, reason: string) {
  rejected[reason] = (rejected[reason] ?? 0) + 1;
}


async function syncModFlowLifecycle(userId: number, snapshot: Awaited<ReturnType<typeof fetchModFlowSignals>>) {
  const trade = snapshot.active_trade;
  if (!trade) return 0;
  const entryTimeMs = Number(trade.entry_time_ms);
  const tradeEntryPrice = Number(trade.entry_price);
  if (!Number.isFinite(entryTimeMs) || entryTimeMs <= 0 || !Number.isFinite(tradeEntryPrice) || tradeEntryPrice <= 0) return 0;
  const direction = trade.direction === "buy" ? "BUY" : trade.direction === "sell" ? "SELL" : null;
  if (!direction) return 0;

  const candidates = await db.select().from(signals).where(and(
    eq(signals.userId, userId),
    eq(signals.symbol, "XAUUSD"),
    inArray(signals.status, ["PENDING", "ACTIVE"]),
  )).orderBy(signals.publishedAt);
  const matched = candidates.find((row) =>
    row.direction === direction &&
    Math.abs(row.publishedAt.getTime() - entryTimeMs) <= 120_000 &&
    Math.abs(row.entryPrice - tradeEntryPrice) <= 0.1
  );
  if (!matched) return 0;

  let updated = 0;
  const phase = String(trade.phase ?? "");
  const targetStatus = phase === "closed"
    ? "CLOSED"
    : ["position_open", "break_even", "trailing"].includes(phase) ? "ACTIVE" : null;

  if (targetStatus && matched.status !== targetStatus) {
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(signals)
        .where(and(eq(signals.id, matched.id), eq(signals.userId, userId))).for("update");
      if (!current || current.status === targetStatus) return;
      await tx.update(signals).set({
        status: targetStatus,
        closedAt: targetStatus === "CLOSED" ? new Date() : null,
      }).where(eq(signals.id, matched.id));
      await tx.insert(signalEvents).values({
        signalId: matched.id,
        eventType: targetStatus === "CLOSED" ? "MODFLOW_CLOSED" : "MODFLOW_ENTRY_CONFIRMED",
        previousStatus: current.status,
        newStatus: targetStatus,
        observedPrice: tradeEntryPrice,
        note: targetStatus === "CLOSED"
          ? `ModFlow closed the trade. ${String(trade.notes ?? "")}`.trim()
          : "ModFlow confirmed the entry and now owns all trade management.",
      });
    });
    updated++;
  }

  const lifecycleEvents = snapshot.signals.filter((event) =>
    ["break_even", "trail", "exit_warning", "exit"].includes(event.action) &&
    event.active_trade &&
    typeof event.active_trade.entry_time_ms === "number" &&
    Math.abs(Number(event.active_trade.entry_time_ms) - entryTimeMs) <= 120_000
  );
  for (const event of lifecycleEvents) {
    const eventType = `MODFLOW_${event.action.toUpperCase()}`;
    const stop = Number(event.active_trade?.stop_loss);
    const note = [
      event.notes || `ModFlow lifecycle event: ${event.action}.`,
      Number.isFinite(stop) && stop > 0 ? `ModFlow-managed stop: ${stop.toFixed(2)}.` : "",
      `Event timestamp: ${event.timestamp_ms}.`,
    ].filter(Boolean).join(" ");
    await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: signalEvents.id }).from(signalEvents).where(and(
        eq(signalEvents.signalId, matched.id),
        eq(signalEvents.eventType, eventType),
        eq(signalEvents.note, note),
      )).limit(1);
      if (existing) return;
      const [owner] = await tx.select({ prefs: users.notificationPrefs })
        .from(users).where(eq(users.id, userId)).limit(1);
      await tx.insert(signalEvents).values({
        signalId: matched.id,
        eventType,
        previousStatus: matched.status,
        newStatus: targetStatus ?? matched.status,
        observedPrice: event.signals[0]?.price_level ?? null,
        note,
      });
      const category = event.action === "exit_warning" || event.action === "exit" ? "INVALIDATION" : "SL_TP";
      const enabled = category === "INVALIDATION" ? owner?.prefs.invalidations : owner?.prefs.slTpHits;
      if (enabled) await tx.insert(alerts).values({
        userId,
        category,
        severity: event.action === "exit" || event.action === "exit_warning" ? "WARNING" : "INFO",
        symbol: "XAUUSD",
        title: `ModFlow · ${event.action.replaceAll("_", " ")}`,
        message: note,
      });
    });
    updated++;
  }
  return updated;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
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
      .filter((event) => Number.isFinite(event.timestamp_ms) && event.timestamp_ms <= now.getTime() + 30_000 && now.getTime() - event.timestamp_ms <= 10 * 60_000)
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
        await syncModFlowLifecycle(user.id, snapshot);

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
          const result = await db.transaction(async (tx) => {
            const [owner] = await tx.select({ prefs: users.notificationPrefs })
              .from(users).where(eq(users.id, user.id)).for("update");
            if (!owner) return null;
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

            if (owner.prefs.newSignals) await tx.insert(alerts).values({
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
    });
  } finally {
    if (acquired) await lock.query("SELECT pg_advisory_unlock($1)", [741852964]).catch(() => undefined);
    lock.release();
  }
}
