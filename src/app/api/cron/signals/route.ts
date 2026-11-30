import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { deliverPendingSignalPushes } from "@/lib/signal-push";
import { db, pool } from "@/db";
import { alerts, riskConfigs, signalEvents, signals, systemState, users } from "@/db/schema";
import { runMultiEngineAnalysis } from "@/lib/engines/ai-analyst";
import { SIGNAL_MIN_CONFIDENCE, meetsMinimumRiskReward, validSignalLevels } from "@/lib/signal-policy";
import { readSignalGate, signalResponse, withSignalWorkspace } from "@/lib/signal-cooldown";
import { getActiveSessions } from "@/lib/market-data";
import { isMarketWeekendClosed } from "@/lib/market-schedule";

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

function isSessionOpen(now: Date) {
  return getActiveSessions(now.getTime()).sessions.some((session) =>
    session.active && (session.code === "LDN" || session.code === "NY")
  );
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
    const owners = await db.select().from(users);
    let scanned = 0;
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
          rejected[master?.emergencyStopped ? "EMERGENCY_STOP" : "MONITORING_DISABLED"] = (rejected[master?.emergencyStopped ? "EMERGENCY_STOP" : "MONITORING_DISABLED"] ?? 0) + 1;
          continue;
        }

        const [risk] = await db.select().from(riskConfigs).where(eq(riskConfigs.userId, user.id)).limit(1);
        const minRiskReward = Math.max(1.2, risk?.minRiskReward ?? 1.8);
        const threshold = SIGNAL_MIN_CONFIDENCE;
        const gate = await withSignalWorkspace(user.id, ({ tx, now: lockedNow }) => readSignalGate(tx, user.id, lockedNow));
        if (gate.hasOpen) { rejected.OPEN_SIGNAL = (rejected.OPEN_SIGNAL ?? 0) + 1; continue; }
        if (gate.remainingMs > 0) { rejected.COOLDOWN = (rejected.COOLDOWN ?? 0) + 1; continue; }

        const analysis = await runMultiEngineAnalysis({
          symbol: "XAUUSD",
          confidenceThreshold: threshold,
          minRiskReward,
          footprintConfluences: user.chartPrefs?.footprintConfluences,
        });
        scanned++;

        const verifiedEngineData = analysis.engineBreakdown.slice(0, 4).every((engine) =>
          engine.dataStatus === "LIVE" || engine.dataStatus === "DELAYED"
        );
        if (!verifiedEngineData || (analysis.dataStatus !== "LIVE" && analysis.dataStatus !== "DELAYED")) {
          rejected.UNVERIFIED_MARKET_DATA = (rejected.UNVERIFIED_MARKET_DATA ?? 0) + 1;
          continue;
        }
        if (analysis.setupState !== "VALID" || analysis.direction === "NEUTRAL" || analysis.confirmationsCount < 2) {
          const reason = analysis.setupState === "INVALID" ? "NO_DIRECTIONAL_CONFLUENCE" : "CONFIDENCE_RR_OR_NEWS_GATE";
          rejected[reason] = (rejected[reason] ?? 0) + 1;
          continue;
        }
        const direction = analysis.direction === "BULLISH" ? "BUY" : "SELL";
        if (analysis.confidenceScore < SIGNAL_MIN_CONFIDENCE ||
            !validSignalLevels(direction, analysis.entryPrice, analysis.stopLoss, analysis.takeProfit) ||
            !meetsMinimumRiskReward(analysis.riskReward, minRiskReward)) {
          rejected.FINAL_RISK_VALIDATION = (rejected.FINAL_RISK_VALIDATION ?? 0) + 1;
          continue;
        }

        const result = await withSignalWorkspace(user.id, async ({ tx, now: publishAt, prefs }) => {
          const latestGate = await readSignalGate(tx, user.id, publishAt);
          if (latestGate.hasOpen || latestGate.remainingMs > 0) return null;
          const [created] = await tx.insert(signals).values({
            userId: user.id,
            symbol: "XAUUSD",
            direction,
            timeframe: "15m",
            entryPrice: analysis.entryPrice,
            stopLoss: analysis.stopLoss,
            takeProfit: analysis.takeProfit,
            riskReward: analysis.riskReward,
            confidence: analysis.confidenceScore,
            strategyName: "FREYR autonomous confluence",
            marketConditions: analysis.setupExplanation,
            confirmations: analysis.supportingEvidence,
            invalidationRule: analysis.invalidationConditions[0] ?? "A confirmed move beyond the stop invalidates this setup.",
            dataSource: analysis.dataSource,
            dataStatus: analysis.dataStatus,
            status: "PENDING",
            fingerprint: `XAUUSD:${direction}:15m:${Math.round(analysis.entryPrice)}`,
            publishedAt: publishAt,
          }).returning();
          await tx.insert(signalEvents).values({
            signalId: created.id,
            eventType: "PUBLISHED",
            newStatus: "PENDING",
            observedPrice: analysis.currentPrice > 0 ? analysis.currentPrice : null,
            note: "Autonomously published during London/New York after all publication gates passed. Original levels locked.",
          });
          if (prefs.newSignals) await tx.insert(alerts).values({
            userId: user.id,
            category: "SIGNAL",
            severity: "INFO",
            symbol: "XAUUSD",
            title: `New XAUUSD ${direction.toLowerCase()} signal`,
            message: "Freyr autonomously published a verified setup. Open Signals to view the locked levels and evidence.",
          });
          return created;
        });
        if (result) {
          published++;
          const immediateDelivery = await deliverPendingSignalPushes(user.id);
          pushDelivered += immediateDelivery.sent;
          pushFailed += immediateDelivery.failed;
        } else rejected.PUBLISH_GATE_CHANGED = (rejected.PUBLISH_GATE_CHANGED ?? 0) + 1;
      } catch (error) {
        console.error("Autonomous signal scan failed for user", user.id, error);
        rejected.USER_SCAN_ERROR = (rejected.USER_SCAN_ERROR ?? 0) + 1;
      }
    }

    return NextResponse.json({ ok: true, scanned, published, pushDelivered, pushFailed, rejected, session: getActiveSessions(now.getTime()).currentLabel });
  } finally {
    if (acquired) await lock.query("SELECT pg_advisory_unlock($1)", [741852964]).catch(() => undefined);
    lock.release();
  }
}
