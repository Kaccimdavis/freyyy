import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/db";
import { alerts, pushDeliveries, pushSubscriptions, users } from "@/db/schema";

const SIGNAL_ALERT_TTL_MS = 3 * 60 * 60 * 1000;

export async function deliverPendingSignalPushes(userId: number): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;

  try {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) return { sent, failed };

    const [user] = await db.select({ notificationPrefs: users.notificationPrefs })
      .from(users).where(eq(users.id, userId)).limit(1);
    const prefs = user?.notificationPrefs;
    if (!prefs?.browserEnabled) return { sent, failed };

    const now = Date.now();
    const activeSince = new Date(now - SIGNAL_ALERT_TTL_MS);

    // Signal alerts are only actionable while the published signal is within its three-hour notification window.
    await db.update(alerts).set({ pushSentAt: new Date(now) }).where(and(
      eq(alerts.userId, userId),
      eq(alerts.category, "SIGNAL"),
      isNull(alerts.pushSentAt),
      lt(alerts.createdAt, activeSince),
    ));

    if (prefs.newSignals === false) {
      await db.update(alerts).set({ pushSentAt: new Date(now) }).where(and(
        eq(alerts.userId, userId),
        eq(alerts.category, "SIGNAL"),
        isNull(alerts.pushSentAt),
        gt(alerts.createdAt, activeSince),
      ));
      return { sent, failed };
    }

    const [subscriptions, pendingAlerts] = await Promise.all([
      db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)),
      db.select().from(alerts).where(and(
        eq(alerts.userId, userId),
        eq(alerts.category, "SIGNAL"),
        isNull(alerts.pushSentAt),
        gt(alerts.createdAt, activeSince),
      )),
    ]);
    if (!subscriptions.length || !pendingAlerts.length) return { sent, failed };

    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:support@freyrai.com",
      publicKey,
      privateKey,
    );

    for (const alert of pendingAlerts) {
      for (const subscription of subscriptions) {
        const [created] = await db.insert(pushDeliveries).values({
          alertId: alert.id,
          endpoint: subscription.endpoint,
          status: "SENDING",
          claimedAt: new Date(),
        }).onConflictDoNothing().returning({ alertId: pushDeliveries.alertId });

        let shouldSend = Boolean(created);
        if (!shouldSend) {
          const retryBefore = new Date(Date.now() - 5 * 60 * 1000);
          const staleSendingBefore = new Date(Date.now() - 2 * 60 * 1000);
          const [claim] = await db.update(pushDeliveries).set({
            status: "SENDING",
            claimedAt: new Date(),
            lastError: null,
          }).where(and(
            eq(pushDeliveries.alertId, alert.id),
            eq(pushDeliveries.endpoint, subscription.endpoint),
            or(
              and(eq(pushDeliveries.status, "FAILED"), lt(pushDeliveries.claimedAt, retryBefore)),
              and(eq(pushDeliveries.status, "SENDING"), lt(pushDeliveries.claimedAt, staleSendingBefore)),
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
            title: alert.title,
            body: alert.message,
            tag: `freyr-signal-${alert.id}`,
            url: "/#signals",
          }), { TTL: 3 * 60 * 60, urgency: alert.severity === "CRITICAL" ? "high" : "normal" });

          await db.update(pushDeliveries).set({
            status: "SENT",
            sentAt: new Date(),
            lastError: null,
          }).where(and(
            eq(pushDeliveries.alertId, alert.id),
            eq(pushDeliveries.endpoint, subscription.endpoint),
          ));
          sent++;
        } catch (error) {
          const statusCode = (error as { statusCode?: number }).statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, subscription.endpoint));
            await db.update(pushDeliveries).set({
              status: "SENT",
              sentAt: new Date(),
              lastError: null,
            }).where(and(
              eq(pushDeliveries.alertId, alert.id),
              eq(pushDeliveries.endpoint, subscription.endpoint),
            ));
          } else {
            failed++;
            await db.update(pushDeliveries).set({
              status: "FAILED",
              lastError: String(error).slice(0, 1000),
            }).where(and(
              eq(pushDeliveries.alertId, alert.id),
              eq(pushDeliveries.endpoint, subscription.endpoint),
            ));
            console.error("Signal push delivery failed:", statusCode ?? "unknown", error);
          }
        }
      }

      const incomplete = await db.select({ endpoint: pushDeliveries.endpoint })
        .from(pushDeliveries).where(and(
          eq(pushDeliveries.alertId, alert.id),
          or(eq(pushDeliveries.status, "FAILED"), eq(pushDeliveries.status, "SENDING")),
        ));
      if (!incomplete.length) {
        await db.update(alerts).set({ pushSentAt: new Date() }).where(and(
          eq(alerts.id, alert.id),
          isNull(alerts.pushSentAt),
        ));
      }
    }
  } catch (error) {
    console.error("Pending signal push processing failed:", error);
    failed++;
  }

  return { sent, failed };
}
