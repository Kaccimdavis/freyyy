import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq, inArray, lt } from "drizzle-orm";
import { deliverPendingSignalPushes } from "@/lib/signal-push";
import { db, pool } from "@/db";
import { alerts, signalEvents, signals, users } from "@/db/schema";
import { fetchModFlowSignals } from "@/lib/modflow-client";
import { shouldFailModFlowScan, shouldReapStaleScanLock } from "@/lib/signal-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secrets = [process.env.CRON_SECRET, process.env.FREYR_MODFLOW_SHARED_SECRET].filter(
    (value): value is string => Boolean(value)
  );
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!supplied) return false;
  const candidate = Buffer.from(supplied);
  return secrets.some((secret) => {
    const expected = Buffer.from(secret);
    return expected.length === candidate.length && timingSafeEqual(expected, candidate);
  });
}

function countReason(rejected: Record<string, number>, reason: string) {
  rejected[reason] = (rejected[reason] ?? 0) + 1;
}


async function syncModFlowLifecycle(userId: number, snapshot: Awaited<ReturnType<typeof fetchModFlowSignals>>) {
  const candidates = await db.select().from(signals).where(and(
    eq(signals.userId, userId),
    eq(signals.symbol, "XAUUSD"),
    inArray(signals.strategyName, ["ModFlow Order Flow", "ModFlow Orderflow"]),
    inArray(signals.status, ["PENDING", "ACTIVE", "TP1_REACHED"]),
  )).orderBy(signals.publishedAt);
  if (!candidates.length) return 0;

  const statusById = new Map(candidates.map((row) => [row.id, row.status]));
  let updated = 0;

  const matchTrade = (trade: Record<string, unknown> | null | undefined) => {
    if (!trade) return undefined;
    const entryTime = Number(trade.entry_time_ms);
    const entryPrice = Number(trade.entry_price);
    const direction = trade.direction === "buy" ? "BUY" : trade.direction === "sell" ? "SELL" : null;
    if (!direction || !Number.isFinite(entryTime) || entryTime <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) return undefined;
    const tradeTarget = Number(trade.take_profit);
    return candidates
      .filter((row) =>
        row.direction === direction &&
        entryTime >= row.publishedAt.getTime() - 30_000 &&
        entryTime <= row.publishedAt.getTime() + 3 * 60 * 60_000 &&
        Math.abs(row.entryPrice - entryPrice) <= 0.1 &&
        (!Number.isFinite(tradeTarget) || tradeTarget <= 0 || Math.abs(row.takeProfit - tradeTarget) <= 0.1)
      )
      .sort((a, b) =>
        Math.abs(a.publishedAt.getTime() - entryTime) - Math.abs(b.publishedAt.getTime() - entryTime)
      )[0];
  };

  const matchExitEvent = (event: (typeof snapshot.signals)[number]) => {
    const trade = event.active_trade;
    if (!trade || String(trade.phase ?? "").toLowerCase() !== "closed") return undefined;
    const direction = event.direction === "buy" ? "BUY" : event.direction === "sell" ? "SELL" : null;
    const entryPrice = Number(event.entry_price);
    const entryTime = Number(trade.entry_time_ms);
    const tradeTarget = Number(trade.take_profit);
    if (
      !direction || !Number.isFinite(entryPrice) || entryPrice <= 0 ||
      !Number.isFinite(entryTime) || entryTime <= 0 ||
      !Number.isFinite(tradeTarget) || tradeTarget <= 0
    ) return undefined;
    return candidates
      .filter((row) =>
        row.direction === direction &&
        entryTime >= row.publishedAt.getTime() - 30_000 &&
        entryTime <= row.publishedAt.getTime() + 3 * 60 * 60_000 &&
        Math.abs(row.entryPrice - entryPrice) <= 0.05 &&
        Math.abs(row.takeProfit - tradeTarget) <= 0.01
      )
      .sort((a, b) =>
        Math.abs(a.publishedAt.getTime() - entryTime) - Math.abs(b.publishedAt.getTime() - entryTime)
      )[0];
  };

  const applyTradePhase = async (trade: Record<string, unknown> | null | undefined, eventNote?: string) => {
    const matched = matchTrade(trade);
    if (!matched) return;
    const phase = String(trade?.phase ?? "");
    const tradeNote = String(eventNote ?? trade?.notes ?? "");
    // A generic ModFlow "closed" phase is not proof that the published signal
    // reached its price target or stop. Negative confluence / engine cleanup must
    // never cancel or remove a published signal.
    const reportedExitPrice = Number(trade?.exit_price);
    const reportedTarget = Number(trade?.take_profit ?? matched.takeProfit);
    const tpPriceConfirmed = Number.isFinite(reportedExitPrice) && reportedExitPrice > 0 &&
      Number.isFinite(reportedTarget) && reportedTarget > 0 &&
      (matched.direction === "BUY" ? reportedExitPrice >= reportedTarget : reportedExitPrice <= reportedTarget);
    // TP is finalized only by the dedicated exit-event path below. A persisted
    // phase snapshot alone is not sufficient evidence that this published target
    // was reached; snapshots can be stale or belong to a different lifecycle.
    const targetStatus = phase === "closed" && (tradeNote.startsWith("STOP_LOSS_HIT") || tradeNote.startsWith("MANAGED_STOP_HIT"))
        ? "SL_HIT"
        : phase === "expired" || tradeNote.startsWith("EXPIRED") || tradeNote.startsWith("PENDING_EXPIRED")
          ? "EXPIRED"
          : ["position_open", "break_even", "trailing"].includes(phase) ? "ACTIVE" : null;
    if (!targetStatus || statusById.get(matched.id) === targetStatus) return;

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(signals)
        .where(and(eq(signals.id, matched.id), eq(signals.userId, userId))).for("update");
      if (!current || current.status === targetStatus) return;
      // Terminal outcomes cannot be overwritten by stale or out-of-order events.
      if (["TP_HIT", "SL_HIT", "EXPIRED", "INVALIDATED", "CLOSED"].includes(current.status)) return;
      await tx.update(signals).set({
        status: targetStatus,
        closedAt: ["EXPIRED", "TP_HIT", "SL_HIT"].includes(targetStatus) ? new Date() : null,
      }).where(eq(signals.id, matched.id));
      const lifecycleEventType = targetStatus === "TP_HIT" ? "MODFLOW_TP_HIT" : targetStatus === "SL_HIT" ? "MODFLOW_SL_HIT" : targetStatus === "EXPIRED" ? "MODFLOW_EXPIRED" : "MODFLOW_ENTRY_CONFIRMED";
      const lifecycleNote = targetStatus === "EXPIRED"
        ? "ModFlow explicitly expired this published setup."
        : targetStatus === "TP_HIT"
          ? "ModFlow confirmed that Take Profit was hit."
          : targetStatus === "SL_HIT"
            ? "ModFlow confirmed that Stop Loss was hit."
            : "ModFlow confirmed the entry and now owns all trade management.";
      await tx.insert(signalEvents).values({
        signalId: matched.id,
        eventType: lifecycleEventType,
        previousStatus: current.status,
        newStatus: targetStatus,
        observedPrice: Number(trade?.exit_price) ||
          (targetStatus === "TP_HIT" ? Number(trade?.take_profit ?? matched.takeProfit) :
            targetStatus === "SL_HIT" ? Number(trade?.stop_loss ?? matched.stopLoss) : null),
        note: lifecycleNote,
      });
      if (targetStatus === "TP_HIT" || targetStatus === "SL_HIT") {
        const [owner] = await tx.select({ prefs: users.notificationPrefs })
          .from(users).where(eq(users.id, userId)).limit(1);
        if (owner?.prefs.slTpHits) {
          await tx.insert(alerts).values({
            userId,
            category: "SL_TP",
            severity: targetStatus === "SL_HIT" ? "WARNING" : "INFO",
            symbol: "XAUUSD",
            title: targetStatus === "TP_HIT" ? "Take Profit hit" : "Stop Loss hit",
            message: lifecycleNote,
          });
        }
      }
    });
    statusById.set(matched.id, targetStatus);
    updated++;
  };

  const applyExitEvent = async (event: (typeof snapshot.signals)[number]) => {
    const note = String(event.notes ?? "");
    const targetStatus = note.startsWith("TAKE_PROFIT_HIT") ? "TP_HIT"
      : note.startsWith("STOP_LOSS_HIT") || note.startsWith("MANAGED_STOP_HIT") ? "SL_HIT"
      : null;
    if (event.action !== "exit" || !targetStatus) return;
    const matched = matchExitEvent(event);
    if (!matched || ["TP_HIT", "SL_HIT", "EXPIRED", "INVALIDATED", "CLOSED"].includes(statusById.get(matched.id) ?? matched.status)) return;
    // observed_price is populated directly from the live tick that triggered
    // check_price_exit. Do not fall back to a persisted exit_price or signal level.
    const exitPrice = Number(event.observed_price);
    const tradeTarget = Number(event.active_trade?.take_profit);
    const tradeExit = Number(event.active_trade?.exit_price);
    if (
      !Number.isFinite(exitPrice) || exitPrice <= 0 ||
      !Number.isFinite(tradeTarget) || Math.abs(tradeTarget - matched.takeProfit) > 0.01 ||
      !Number.isFinite(tradeExit) || Math.abs(tradeExit - exitPrice) > 0.01 ||
      (matched.direction === "BUY" ? exitPrice < matched.takeProfit : exitPrice > matched.takeProfit)
    ) return;
    if (targetStatus === "SL_HIT" && (!Number.isFinite(exitPrice) || exitPrice <= 0)) return;
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(signals)
        .where(and(eq(signals.id, matched.id), eq(signals.userId, userId))).for("update");
      if (!current || ["TP_HIT", "SL_HIT", "EXPIRED", "INVALIDATED", "CLOSED"].includes(current.status)) return;
      await tx.update(signals).set({ status: targetStatus, closedAt: new Date(event.timestamp_ms) })
        .where(eq(signals.id, matched.id));
      await tx.insert(signalEvents).values({
        signalId: matched.id,
        eventType: targetStatus === "TP_HIT" ? "MODFLOW_TP_HIT" : "MODFLOW_SL_HIT",
        previousStatus: current.status,
        newStatus: targetStatus,
        observedPrice: exitPrice,
        note: targetStatus === "TP_HIT"
          ? "ModFlow confirmed that Take Profit was hit."
          : "ModFlow confirmed that Stop Loss was hit.",
      });
      const [owner] = await tx.select({ prefs: users.notificationPrefs })
        .from(users).where(eq(users.id, userId)).limit(1);
      if (owner?.prefs.slTpHits) await tx.insert(alerts).values({
        userId,
        category: "SL_TP",
        severity: targetStatus === "SL_HIT" ? "WARNING" : "INFO",
        symbol: "XAUUSD",
        title: targetStatus === "TP_HIT" ? "Take Profit hit" : "Stop Loss hit",
        message: targetStatus === "TP_HIT" ? "ModFlow confirmed that Take Profit was hit." : "ModFlow confirmed that Stop Loss was hit.",
      });
    });
    statusById.set(matched.id, targetStatus);
    updated++;
  };

  // Persisted event snapshots make lifecycle recovery work even after a ModFlow restart.
  for (const event of snapshot.signals) {
    await applyTradePhase(event.active_trade, event.notes);
    await applyExitEvent(event);
    if (!["break_even", "trail", "exit_warning", "exit", "milestone"].includes(event.action)) continue;
    const trade = event.active_trade;
    const matched = matchTrade(trade);
    if (!matched) continue;
    const eventType = "MODFLOW_" + event.action.toUpperCase();
    const stop = Number(trade?.stop_loss);
    const note = [
      event.notes || ("ModFlow lifecycle event: " + event.action + "."),
      Number.isFinite(stop) && stop > 0 ? "ModFlow-managed stop: " + stop.toFixed(2) + "." : "",
      "Event timestamp: " + event.timestamp_ms + ".",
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
        previousStatus: statusById.get(matched.id) ?? matched.status,
        newStatus: statusById.get(matched.id) ?? matched.status,
        observedPrice: event.signals[0]?.price_level ?? (typeof event.observed_price === "number" ? event.observed_price : null),
        note,
      });
      const hardLevelExit = event.action === "exit" &&
        (String(event.notes).startsWith("STOP_LOSS_HIT") ||
         String(event.notes).startsWith("TAKE_PROFIT_HIT") ||
         String(event.notes).startsWith("MANAGED_STOP_HIT"));
      const alreadyResolvedByTradePhase = hardLevelExit &&
        ["TP_HIT", "SL_HIT"].includes(statusById.get(matched.id) ?? "");
      const category = event.action === "milestone" ? "MILESTONE" :
        event.action === "exit_warning" || (event.action === "exit" && !hardLevelExit) ? "INVALIDATION" : "SL_TP";
      const enabled = category === "INVALIDATION" ? owner?.prefs.invalidations : owner?.prefs.slTpHits;
      if (enabled && !alreadyResolvedByTradePhase) await tx.insert(alerts).values({
        userId,
        category,
        severity: event.action === "exit_warning" || String(event.notes).startsWith("STOP_LOSS_HIT") ? "WARNING" : "INFO",
        symbol: "XAUUSD",
        title: hardLevelExit
          ? String(event.notes).startsWith("TAKE_PROFIT_HIT") ? "Take Profit hit" : "Stop Loss hit"
          : "ModFlow · " + event.action.replaceAll("_", " "),
        message: note,
      });
    });
    updated++;
  }

  await applyTradePhase(snapshot.active_trade);

  // ModFlow can only manage one Gold trade at a time. If it confirms a newer
  // active entry outside an older signal's three-hour entry window, the older
  // Freyr card is stale even if its exit event was missed during an outage.
  // Close it as unverified, never as a win or loss.
  const liveTrade = snapshot.active_trade;
  const liveEntryTime = Number(liveTrade?.entry_time_ms);
  if (liveTrade && Number.isFinite(liveEntryTime) && liveEntryTime > 0) {
    const superseded = candidates.filter((row) =>
      liveEntryTime > row.publishedAt.getTime() + 3 * 60 * 60_000 + 120_000 &&
      ["PENDING", "ACTIVE", "TP1_REACHED"].includes(row.status)
    );
    for (const stale of superseded) {
      const nextStatus = stale.status === "PENDING" ? "EXPIRED" : "CLOSED";
      await db.transaction(async (tx) => {
        const [current] = await tx.select().from(signals)
          .where(and(eq(signals.id, stale.id), eq(signals.userId, userId))).for("update");
        if (!current || !["PENDING", "ACTIVE", "TP1_REACHED"].includes(current.status)) return;
        await tx.update(signals).set({
          status: nextStatus,
          closedAt: new Date(liveEntryTime),
        }).where(eq(signals.id, stale.id));
        await tx.insert(signalEvents).values({
          signalId: stale.id,
          eventType: "MODFLOW_SUPERSEDED",
          previousStatus: current.status,
          newStatus: nextStatus,
          observedPrice: Number(liveTrade.entry_price) || null,
          note: "ModFlow confirmed a newer active Gold trade. This older signal is no longer active; its outcome remains unverified.",
        });
      });
      statusById.set(stale.id, nextStatus);
      updated++;
    }
  }
  return updated;
}

async function expirePendingSignals(userId: number, now: Date) {
  const expiryCutoff = new Date(now.getTime() - 3 * 60 * 60_000);
  await db.transaction(async (tx) => {
    const expired = await tx.update(signals).set({
      status: "EXPIRED",
      closedAt: now,
    }).where(and(
      eq(signals.userId, userId),
      eq(signals.symbol, "XAUUSD"),
      inArray(signals.strategyName, ["ModFlow Order Flow", "ModFlow Orderflow"]),
      eq(signals.status, "PENDING"),
      lt(signals.publishedAt, expiryCutoff),
    )).returning({ id: signals.id });

    if (expired.length) {
      await tx.insert(signalEvents).values(expired.map((row) => ({
        signalId: row.id,
        eventType: "EXPIRED",
        previousStatus: "PENDING",
        newStatus: "EXPIRED",
        note: "Signal expired because ModFlow did not confirm an active entry within 3 hours. The signal remains in history.",
      })));
    }
  });
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  const lock = await pool.connect();
  let acquired = false;
  try {
    let result = await lock.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [741852964]);
    acquired = result.rows[0]?.locked === true;
    if (!acquired) {
      const holders = await lock.query<{
        pid: number;
        state: string | null;
        state_age_seconds: number | null;
        query_age_seconds: number | null;
      }>(
        `SELECT a.pid, a.state,
                EXTRACT(EPOCH FROM (clock_timestamp() - a.state_change))::integer AS state_age_seconds,
                CASE WHEN a.query_start IS NULL THEN NULL
                     ELSE EXTRACT(EPOCH FROM (clock_timestamp() - a.query_start))::integer END AS query_age_seconds
         FROM pg_locks AS l
         JOIN pg_stat_activity AS a ON a.pid = l.pid
         WHERE l.locktype = 'advisory'
           AND l.classid = 0::oid
           AND l.objid = $1::oid
           AND l.objsubid = 1
           AND l.granted
           AND a.pid <> pg_backend_pid()`,
        [741852964],
      );
      for (const holder of holders.rows) {
        if (!shouldReapStaleScanLock({
          state: holder.state,
          stateAgeSeconds: holder.state_age_seconds,
          queryAgeSeconds: holder.query_age_seconds,
        })) continue;
        const terminated = await lock.query<{ terminated: boolean }>(
          "SELECT pg_terminate_backend($1) AS terminated",
          [holder.pid],
        );
        if (terminated.rows[0]?.terminated) {
          console.warn("Cleared stale ModFlow signal scan lock holder", {
            pid: holder.pid,
            state: holder.state,
            stateAgeSeconds: holder.state_age_seconds,
            queryAgeSeconds: holder.query_age_seconds,
          });
        }
      }
      result = await lock.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [741852964]);
      acquired = result.rows[0]?.locked === true;
    }
    if (!acquired) {
      console.warn("ModFlow signal scan skipped: advisory lock is still held");
      return NextResponse.json(
        { ok: false, skipped: "SCAN_ALREADY_RUNNING", scanned: 0, published: 0 },
        { status: 503, headers: { "Retry-After": "10" } },
      );
    }
    console.info("ModFlow signal scan acquired advisory lock");

    // ModFlow is the only scanner and decision engine. An unavailable, stale, malformed,
    // or unauthenticated response stops publication; Freyr never falls back to local analysis.
    // Preliminary alert_only decisions are intentionally silent; only confirmed entry events
    // create signal rows and new-signal notifications.
    let snapshot;
    try {
      snapshot = await fetchModFlowSignals();
    } catch (error) {
      console.error("ModFlow signal scan unavailable; publication blocked:", error);
      return NextResponse.json({ ok: false, error: "MODFLOW_UNAVAILABLE", published: 0 }, { status: 503 });
    }

    const eventMap = new Map<string, (typeof snapshot.signals)[number]>();
    for (const event of [...snapshot.signals, ...snapshot.pending_events]) {
      const key = event.event_id ?? `${event.timestamp_ms}:${event.action}:${event.direction}:${event.entry_price}`;
      eventMap.set(key, event);
    }
    const allEvents = [...eventMap.values()].sort((a, b) => a.timestamp_ms - b.timestamp_ms);
    const lifecycleSnapshot = { ...snapshot, signals: allEvents };
    const isFreshEvent = (event: (typeof allEvents)[number]) =>
      Number.isFinite(event.timestamp_ms) &&
      event.timestamp_ms <= now.getTime() + 30_000 &&
      now.getTime() - event.timestamp_ms <= 10 * 60_000;
    const freshEvents = allEvents
      .filter((event) => event.action === "enter")
      .filter(isFreshEvent)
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
        await syncModFlowLifecycle(user.id, lifecycleSnapshot);

        for (const event of freshEvents) {
          const direction = event.direction === "buy" ? "BUY" : event.direction === "sell" ? "SELL" : null;
          const entryPrice = event.entry_price;
          const stopLoss = event.suggested_sl;
          const takeProfit = event.suggested_tp;
          const riskReward = event.risk_reward;

          // Integrity checks only. Trade direction, levels, confidence, risk/reward and
          // approval are calculated by ModFlow; Freyr does not recalculate or override them.
          const validPriceGeometry = direction === "BUY"
            ? stopLoss < entryPrice && entryPrice < takeProfit
            : direction === "SELL"
              ? takeProfit < entryPrice && entryPrice < stopLoss
              : false;
          const evidenceMatchesDirection = event.signals.length > 0 &&
            event.signals.every((item) => item.direction === event.direction);
          if (!direction || ![entryPrice, stopLoss, takeProfit, riskReward, event.composite_score].every(
            (value) => typeof value === "number" && Number.isFinite(value) && value > 0
          ) || !validPriceGeometry || !evidenceMatchesDirection) {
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
            if (existing) return { kind: "duplicate" as const };

            // A user may have only one unresolved XAUUSD signal at a time.
            // Lock the row so concurrent scans cannot publish a second entry
            // while the first signal is still pending or active in Freyr.
            const [unresolved] = await tx.select({ id: signals.id }).from(signals).where(and(
              eq(signals.userId, user.id),
              eq(signals.symbol, "XAUUSD"),
              inArray(signals.status, ["PENDING", "ACTIVE", "TP1_REACHED"]),
            )).for("update").limit(1);
            if (unresolved) return { kind: "blocked" as const };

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
              strategyName: "ModFlow Order Flow",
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
              title: "New live signal",
              message: "Open the app for entry, Stop Loss, and Take Profit.",
            });
            return { kind: "created" as const, signal: created };
          });
          if (result?.kind === "created") {
            published++;
            const immediateDelivery = await deliverPendingSignalPushes(user.id);
            pushDelivered += immediateDelivery.sent;
            pushFailed += immediateDelivery.failed;
          } else if (result?.kind === "blocked") {
            countReason(rejected, "UNRESOLVED_SIGNAL_BLOCKED");
          } else {
            countReason(rejected, "DUPLICATE_MODFLOW_EVENT");
          }
        }
        await syncModFlowLifecycle(user.id, snapshot);
        await expirePendingSignals(user.id, now);
      } catch (error) {
        console.error("ModFlow signal delivery failed for user", user.id, error);
        countReason(rejected, "USER_DELIVERY_ERROR");
      }
    }

    // Signal rows are committed before push delivery. A failed browser push remains in
    // pushDeliveries for its own retry path and must not cause ModFlow to replay the scan.
    const deliveryFailed = shouldFailModFlowScan(rejected);
    console.info("ModFlow signal scan completed", {
      scanned,
      modflowEvents: freshEvents.length,
      published,
      pushDelivered,
      pushFailed,
      rejected,
      deliveryFailed,
    });
    return NextResponse.json({
      ok: !deliveryFailed,
      engine: "modflow",
      scanned,
      modflowEvents: freshEvents.length,
      published,
      pushDelivered,
      pushFailed,
      rejected,
    }, { status: deliveryFailed ? 503 : 200 });
  } finally {
    if (acquired) await lock.query("SELECT pg_advisory_unlock($1)", [741852964]).catch(() => undefined);
    lock.release();
  }
}
