import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { alerts, pushSubscriptions, signals, users } from "@/db/schema";
import {
  classifyVolatility,
  computeAtr,
  fetchCandles,
  fetchEconomicCalendar,
  getFeedHealth,
} from "@/lib/market-data";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import { expireDueSignals } from "@/lib/signal-cooldown";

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

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const vapidPublic = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT || "mailto:support@freyrai.com";
  const pushConfigured = Boolean(vapidPublic && vapidPrivate);
  if (pushConfigured) webpush.setVapidDetails(vapidSubject, vapidPublic!, vapidPrivate!);

  try {
    const [allUsers, m15, calendar] = await Promise.all([
      db.select().from(users),
      fetchCandles("XAUUSD", "15m"),
      fetchEconomicCalendar(),
    ]);
    const feedHealth = getFeedHealth();
    const now = Date.now();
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

      if (m15.status === "UNAVAILABLE") {
        generated.push({
          userId: user.id, category: "FEED", severity: "CRITICAL", symbol: "XAUUSD",
          title: "Gold Data Feed Interruption Detected",
          message: `XAUUSD market feed is unavailable (${m15.error ?? "network error"}). Signal monitoring is degraded until restored.`,
        });
      } else if (m15.candles.length >= 15) {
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

      const upcoming = calendar.events.find((event) =>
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

      for (const health of feedHealth) {
        if (health.status === "UNAVAILABLE") generated.push({
          userId: user.id, category: "FEED", severity: "CRITICAL", symbol: "SYSTEM",
          title: `Data Feed Interrupted: ${health.name}`,
          message: health.lastError ?? "Upstream feed temporarily unreachable.",
        });
      }

      const enabled: Record<string, boolean> = {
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

      // Also deliver alerts created by the foreground scanner while the app was open.
      // A recent alert is marked only after all active device subscriptions were attempted.
      if (pushConfigured && prefs?.browserEnabled) {
        const [subscriptions, pendingAlerts] = await Promise.all([
          db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id)),
          db.select().from(alerts).where(and(
            eq(alerts.userId, user.id),
            isNull(alerts.pushSentAt),
            gte(alerts.createdAt, new Date(now - 10 * 60_000)),
          )),
        ]);
        for (const alert of pendingAlerts) {
          if (!subscriptions.length) break;
          let retryNeeded = false;
          const payload = JSON.stringify({
            title: alert.title,
            body: alert.message,
            tag: `freyr-alert-${alert.id}`,
            url: "/#alerts",
          });
          for (const subscription of subscriptions) {
            try {
              await webpush.sendNotification({
                endpoint: subscription.endpoint,
                keys: { p256dh: subscription.p256dh, auth: subscription.auth },
              }, payload, { TTL: 300, urgency: alert.severity === "CRITICAL" ? "high" : "normal" });
              sentPush++;
            } catch (error) {
              const statusCode = (error as { statusCode?: number }).statusCode;
              if (statusCode === 404 || statusCode === 410) {
                await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, subscription.endpoint));
              } else {
                failedPush++;
                retryNeeded = true;
                console.error("Web Push delivery failed:", statusCode ?? "unknown", error);
              }
            }
          }
          if (!retryNeeded) {
            await db.update(alerts).set({ pushSentAt: new Date() }).where(eq(alerts.id, alert.id));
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
  }
}
