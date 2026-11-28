import { NextResponse } from "next/server";
import webpush from "web-push";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const { user } = await getActiveUser();
    if (!user.notificationPrefs?.browserEnabled) {
      return NextResponse.json({ error: "Enable background push notifications first." }, { status: 400 });
    }
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
      return NextResponse.json({ error: "VAPID keys are not configured." }, { status: 503 });
    }
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:support@freyrai.com", publicKey, privateKey);
    const subscriptions = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
    if (!subscriptions.length) return NextResponse.json({ error: "This device has not registered a push subscription." }, { status: 404 });
    let sent = 0;
    for (const subscription of subscriptions) {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        }, JSON.stringify({
          title: "Freyr push test",
          body: "Background notifications are working on this device.",
          tag: "freyr-push-test",
          url: "/#settings",
        }), { TTL: 300, urgency: "normal" });
        sent++;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, subscription.endpoint));
        }
        console.error("Push test delivery failed:", statusCode ?? "unknown", error);
      }
    }
    return NextResponse.json({ ok: sent > 0, sent, registeredDevices: subscriptions.length });
  } catch (error) {
    console.error("Push test failed:", error);
    return NextResponse.json({ error: "Unable to send test notification." }, { status: 500 });
  }
}
