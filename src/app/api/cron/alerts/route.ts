import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { and, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { db, pool } from "@/db";
import { alerts, pushDeliveries, pushSubscriptions, signals, users } from "@/db/schema";
import {
  classifyVolatility,
  computeAtr,
  fetchCandles,
  fetchEconomicCalendar,
  getFeedHealth,
} from "@/lib/market-data";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import { expireDueSignals } from "@/lib/signal-cooldown";
import { isMarketWeekendClosed } from "@/lib/market-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !supplied) return false;
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}


function getWeekendPerformanceSlot(at: Date): "morning" | "evening" | null {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Kampala", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at).map(({ type, value }) => [type, value]));
  if (parts.weekday !== "Sat" && parts.weekday !== "Sun") return null;
  if (parts.minute !== "00") return null;
  if (parts.hour === "08") return "morning";
  if (parts.hour === "20") return "evening";
  return null;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const vapidPublic = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT || "mailto:support@freyrai.com";
  const pushConfigured = Boolean(vapidPublic && vapidPrivate);
  if (pushConfigured) webpush.setVapidDetails(vapidSubject, vapidPublic!, vapidPrivate!);

  const lockClient = await pool.connect();
  let lockAcquired = false;
  try {
    const lockResult = await lockClient.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [741852963]);
    lockAcquired = lockResult.rows[0]?.locked === true;
    if (!lockAcquired) {
      lockClient.release();
      return NextResponse.json({ error: "Alert scan already running." }, { status: 409 });
    }
  } catch (error) {
    lockClient.release();
    throw error;
  }

  try {
    const nowDate = new Date();
    const now = nowDate.getTime();
    const weekendClosed = isMarketWeekendClosed("XAUUSD", nowDate);
    const performanceSlot = weekendClosed ? getWeekendPerformanceSlot(nowDate) : null;
    const [allUsers, m15, calendar] = await Promise.all([
      db.select().from(users),
      weekendClosed ? Promise.resolve(null) : fetchCandles("XAUUSD", "15m"),
      weekendClosed ? Promise.resolve(null) : fetchEconomicCalendar(),
    ]);
    const feedHealth = weekendClosed ? [] : getFeedHealth();
    let scannedUsers = 0;
    let createdAlerts = 0;
    let sentPush = 0;
    let failedPush = 0;

    for (const user of allUsers) {
      await expireDueSignals(user.id);
      const generated: (typeof alerts.$inferInsert)[] = [];
      const prefs = user.notificationPrefs;
      const [openSignals] = await Promise.all([
        db.select().from(signals).where(eq(signals.userId, user.id)),
      ]);

      if (weekendClosed) {
        // Weekend mode is deliberately quiet: only the scheduled weekly performance report is generated.
        if (performanceSlot && prefs?.browserEnabled) {
          const subscriptions = await db.select({ endpoint: pushSubscriptions.endpoint })
            .from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
          if (subscriptions.length) {
            const weekStart = now - 7 * 24 * 60 * 60_000;
            const recentSignals = openSignals.filter((item) =>
              !item.fingerprint.startsWith("seed-") && item.publishedAt.getTime() >= weekStart
            );
            const resolved = recentSignals.filter((item) =>
              item.status === "TP_HIT" || item.status === "TP2_REACHED" || item.status === "SL_HIT"
            );
            const wins = resolved.filter((item) => item.status === "TP_HIT" || item.status === "TP2_REACHED");
            const losses = resolved.filter((item) => item.status === "SL_HIT");
            const winR = wins.reduce((sum, item) => sum + item.riskReward, 0);
            const lossR = losses.length;
            const netR = winR - lossR;
            const winRate = resolved.length ? (wins.length / resolved.length) * 100 : 0;
            const profitFactor = lossR > 0 ? winR / lossR : (winR > 0 ? 99 : 0);
            const title = `FREYR Weekly Performance · ${performanceSlot === "morning" ? "Morning" : "Evening"} · ${new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala", dateStyle: "short" }).format(nowDate)}`;
            const [alreadySent] = await db.select({ id: alerts.id }).from(alerts).where(and(
              eq(alerts.userId, user.id), eq(alerts.title, title),
            )).limit(1);
            if (!alreadySent) {
              generated.push({
                userId: user.id, category: "WEEKLY_PERFORMANCE", severity: "INFO", symbol: "XAUUSD",
                title,
                message: `Last 7 days: ${recentSignals.length} signals published; ${resolved.length} resolved (${wins.length} wins, ${losses.length} losses); win rate ${winRate.toFixed(1)}%; net ${netR >= 0 ? "+" : ""}${netR.toFixed(2)}R; profit factor ${profitFactor.toFixed(2)}. Only confirmed TP/SL outcomes are counted; pending, invalidated and expired signals are excluded.`,
              });
            }
          }
        }
      } else {
      if (!weekendClosed && m15?.status === "UNAVAILABLE") {
        generated.push({
          userId: user.id, category: "FEED", severity: "CRITICAL", symbol: "XAUUSD",
          title: "Gold Data Feed Interruption Detected",
          message: `XAUUSD market feed is unavailable (${m15.error ?? "network error"}). Signal monitoring is degraded until restored.`,
        });
      } else if (!weekendClosed && m15 && m15.candles.length >= 15) {
        const liquidity = analyzeLiquidityAndStructure({ symbol: "XAUUSD", timeframe: "15m", candles: m15.candles });
        const lastPrice = m15.candles[m15.candles.length - 1].close;
        const event = liquidity.lastStructureEvent;
        if (event) {
          const sweep = event.type === "SWEEP" || event.type === "STOP_HUNT";
          generated.push({
            userId: user.id, category: sweep ? "LIQUIDITY_SWEEP" : "STRUCTURE",
            severity: sweep ? "WARNING" : "INFO", symbol: "XAUUSD",
            title: `${event.label} at $${event.price.toFixed(2)}`,
            message: `${event.detail} XAU/USD quote $${lastPrice.toFixed(2)}.`,
          });
        }
        const atr = computeAtr(m15.candles, 14);
        const volatility = classifyVolatility(atr, lastPrice);
        if (volatility.state === "ELEVATED" || volatility.state === "HIGH") {
          generated.push({
            userId: user.id, category: "VOLATILITY", severity: "WARNING", symbol: "XAUUSD",
            title: `${volatility.state} Volatility Detected on XAUUSD`,
            message: `M15 ATR(14) at $${atr?.toFixed(2)} (${volatility.pct?.toFixed(2)}% of spot). Size positions strictly inside risk limits.`,
          });
        }
        for (const signal of openSignals.filter((item) => item.symbol === "XAUUSD" && item.status === "PENDING")) {
          const distance = Math.abs(lastPrice - signal.entryPrice);
          if (atr && distance <= atr * 1.5) {
            generated.push({
              userId: user.id, category: "ENTRY_ZONE", severity: "WARNING", symbol: "XAUUSD",
              title: `XAU/USD approaching entry ($${signal.entryPrice.toFixed(2)})`,
              message: `Spot $${lastPrice.toFixed(2)} is within $${distance.toFixed(2)} of pending ${signal.direction} trigger.`,
            });
          }
        }
      }

      const upcoming = calendar?.events.find((event) =>
        event.impact === "High" && event.isGoldSensitive && event.timestamp > now && event.timestamp <= now + 12 * 3600_000
      );
      if (upcoming) {
        const hours = Math.max(0.1, (upcoming.timestamp - now) / 3600_000).toFixed(1);
        generated.push({
          userId: user.id, category: "ECONOMIC", severity: "WARNING", symbol: "XAUUSD",
          title: `Upcoming High-Impact Release: ${upcoming.currency} ${upcoming.title}`,
          message: `Scheduled in ${hours}h · Forecast ${upcoming.forecast} vs Prior ${upcoming.previous}. Guard gold positions for release volatility.`,
        });
      }
      }

      if (!weekendClosed) {
      for (const health of feedHealth) {
        if (health.status === "UNAVAILABLE") generated.push({
          userId: user.id, category: "FEED", severity: "CRITICAL", symbol: "SYSTEM",
          title: `Data Feed Interrupted: ${health.name}`,
          message: health.lastError ?? "Upstream feed temporarily unreachable.",
        });
      }
      }

      const enabled: Record<string, boolean> = weekendClosed ? {
        WEEKLY_PERFORMANCE: true,
      } : {
        FEED: prefs?.systemErrors ?? true,
        STRUCTURE: prefs?.bosChoch ?? true,
        LIQUIDITY_SWEEP: prefs?.liquiditySweeps ?? true,
        VOLATILITY: prefs?.volatility ?? true,
        ENTRY_ZONE: prefs?.entryZone ?? true,
        ECONOMIC: prefs?.economicEvents ?? true,
      };
      const candidates = generated.filter((row) => enabled[row.category]);
      if (candidates.length) {
        const existing = await db.select({ title: alerts.title }).from(alerts).where(and(
          eq(alerts.userId, user.id),
          inArray(alerts.title, candidates.map((row) => row.title)),
          gte(alerts.createdAt, new Date(now - 60 * 60_000)),
        ));
        const seen = new Set(existing.map((row) => row.title));
        const additions = candidates.filter((row) => !seen.has(row.title)).slice(0, 8);
        if (additions.length) {
          const inserted = await db.insert(alerts).values(additions).returning();
          createdAlerts += inserted.length;
        }
      }

      // Re-read current preferences immediately before delivery; the initial user snapshot may be stale.
      if (pushConfigured) {
        const [freshUser] = await db.select({ notificationPrefs: users.notificationPrefs }).from(users).where(eq(users.id, user.id)).limit(1);
        const deliveryPrefs = freshUser?.notificationPrefs;
        if (deliveryPrefs?.browserEnabled) {
        const [subscriptions, pendingAlerts] = await Promise.all([
          db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id)),
          db.select().from(alerts).where(and(
            eq(alerts.userId, user.id),
            isNull(alerts.pushSentAt),
            gte(alerts.createdAt, new Date(now - 10 * 60_000)),
          )),
        ]);
        const categoryEnabled: Record<string, boolean> = weekendClosed ? {
          WEEKLY_PERFORMANCE: true,
        } : {
          SIGNAL: prefs.newSignals ?? true,
          ENTRY_ZONE: prefs.entryZone ?? true,
          LIQUIDITY_SWEEP: prefs.liquiditySweeps ?? true,
          STRUCTURE: prefs.bosChoch ?? true,
          ECONOMIC: prefs.economicEvents ?? true,
          SL_TP: prefs.slTpHits ?? true,
          VOLATILITY: prefs.volatility ?? true,
          INVALIDATION: prefs.invalidations ?? true,
          SYSTEM: prefs.systemErrors ?? true,
          FEED: prefs.systemErrors ?? true,
        };
        for (const alert of pendingAlerts) {
          if (!categoryEnabled[alert.category]) {
            await db.update(alerts).set({ pushSentAt: new Date() }).where(and(eq(alerts.id, alert.id), isNull(alerts.pushSentAt)));
            continue;
          }
          if (!subscriptions.length) continue;
          let retryNeeded = false;
          for (const subscription of subscriptions) {
            const [created] = await db.insert(pushDeliveries).values({
              alertId: alert.id, endpoint: subscription.endpoint, status: "SENDING", claimedAt: new Date(),
            }).onConflictDoNothing().returning({ alertId: pushDeliveries.alertId });
            let shouldSend = Boolean(created);
            if (!shouldSend) {
              const [claim] = await db.update(pushDeliveries).set({
                status: "SENDING", claimedAt: new Date(), lastError: null,
              }).where(and(
                eq(pushDeliveries.alertId, alert.id),
                eq(pushDeliveries.endpoint, subscription.endpoint),
                or(
                  eq(pushDeliveries.status, "FAILED"),
                  and(eq(pushDeliveries.status, "SENDING"), lt(pushDeliveries.claimedAt, new Date(now - 2 * 60_000))),
                ),
              )).returning({ alertId: pushDeliveries.alertId });
              shouldSend = Boolean(claim);
            }
            if (!shouldSend) continue;
            try {
              await webpush.sendNotification({
                endpoint: subscription.endpoint,
                keys: { p256dh: subscription.p256dh, auth: subscription.auth },
              }, JSON.stringify({
                title: alert.title, body: alert.message, tag: `freyr-alert-${alert.id}`, url: "/#alerts",
              }), { TTL: 300, urgency: alert.severity === "CRITICAL" ? "high" : "normal" });
              await db.update(pushDeliveries).set({ status: "SENT", sentAt: new Date(), lastError: null })
                .where(and(eq(pushDeliveries.alertId, alert.id), eq(pushDeliveries.endpoint, subscription.endpoint)));
              sentPush++;
            } catch (error) {
              const statusCode = (error as { statusCode?: number }).statusCode;
              if (statusCode === 404 || statusCode === 410) {
                await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, subscription.endpoint));
                await db.update(pushDeliveries).set({ status: "SENT", sentAt: new Date(), lastError: null })
                  .where(and(eq(pushDeliveries.alertId, alert.id), eq(pushDeliveries.endpoint, subscription.endpoint)));
              } else {
                failedPush++;
                retryNeeded = true;
                await db.update(pushDeliveries).set({ status: "FAILED", lastError: String(error).slice(0, 1000) })
                  .where(and(eq(pushDeliveries.alertId, alert.id), eq(pushDeliveries.endpoint, subscription.endpoint)));
                console.error("Web Push delivery failed:", statusCode ?? "unknown", error);
              }
            }
          }
          if (!retryNeeded) {
            const incomplete = await db.select({ endpoint: pushDeliveries.endpoint }).from(pushDeliveries)
              .where(and(eq(pushDeliveries.alertId, alert.id), inArray(pushDeliveries.status, ["FAILED", "SENDING"])));
            if (!incomplete.length) await db.update(alerts).set({ pushSentAt: new Date() })
              .where(and(eq(alerts.id, alert.id), isNull(alerts.pushSentAt)));
          }
        }
        }
      }
      scannedUsers++;
    }

    return NextResponse.json({
      ok: true, scannedUsers, createdAlerts, sentPush, failedPush,
      pushConfigured, scannedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Scheduled alert scan failed:", error);
    return NextResponse.json({ error: "Scheduled alert scan failed." }, { status: 500 });
  } finally {
    if (lockAcquired) {
      try { await lockClient.query("SELECT pg_advisory_unlock($1)", [741852963]); }
      finally { lockClient.release(); }
    } else {
      lockClient.release();
    }
  }
}
