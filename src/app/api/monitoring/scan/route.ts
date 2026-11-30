import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gt, count, max } from "drizzle-orm";
import { db } from "@/db";
import { alerts } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { user } = await getActiveUser();
    const since = Number(request.nextUrl.searchParams.get("after"));
    const cursor = request.nextUrl.searchParams.has("after") &&
      Number.isSafeInteger(since) && since >= 0 && since < 2_147_483_647 ? since : null;

    // ModFlow performs all market scanning and signal lifecycle monitoring.
    // This endpoint only returns Freyr's notification inbox state.
    const [[state], [latest]] = await Promise.all([
      db.select({ unread: count() }).from(alerts)
        .where(and(eq(alerts.userId, user.id), eq(alerts.isRead, false))),
      db.select({ id: max(alerts.id) }).from(alerts).where(eq(alerts.userId, user.id)),
    ]);
    const newAlerts = cursor === null ? [] : await db.select({
      id: alerts.id,
      title: alerts.title,
      message: alerts.message,
      category: alerts.category,
    }).from(alerts).where(and(
      eq(alerts.userId, user.id),
      gt(alerts.id, cursor),
      eq(alerts.isRead, false),
    )).orderBy(desc(alerts.id)).limit(8);

    return NextResponse.json({
      checked: 0,
      updated: 0,
      lifecycleManagedBy: "modflow",
      newestAlertId: latest?.id ?? 0,
      unreadCount: state?.unread ?? 0,
      newAlerts,
      browserEnabled: user.notificationPrefs.browserEnabled,
    });
  } catch (err) {
    console.error("Notification inbox read failed:", err);
    return NextResponse.json({ error: "Unable to load notification inbox" }, { status: 500 });
  }
}
