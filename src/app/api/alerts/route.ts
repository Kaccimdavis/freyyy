import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "@/db";
import { alerts } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";
import { fetchEconomicCalendar } from "@/lib/market-data";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user } = await getActiveUser();
    const list = await db.select().from(alerts)
      .where(eq(alerts.userId, user.id))
      .orderBy(desc(alerts.createdAt))
      .limit(60);
    const [unread] = await db.select({ value: count() }).from(alerts)
      .where(and(eq(alerts.userId, user.id), eq(alerts.isRead, false)));
    return NextResponse.json({
      alerts: list,
      unreadCount: unread.value,
      preferences: user.notificationPrefs,
    });
  } catch (err) {
    console.error("Alerts GET error:", err);
    return NextResponse.json({ error: "Unable to load alerts" }, { status: 500 });
  }
}

const PatchSchema = z.object({
  action: z.enum(["mark_read", "mark_all_read", "scan_live", "clear_read"]),
  id: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { user } = await getActiveUser();
    const parsed = PatchSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid alert action" }, { status: 400 });
    const { action, id } = parsed.data;
    let created = 0;

    if (action === "mark_read" && id) {
      await db.update(alerts).set({ isRead: true })
        .where(and(eq(alerts.id, id), eq(alerts.userId, user.id)));
    } else if (action === "mark_all_read") {
      await db.update(alerts).set({ isRead: true }).where(eq(alerts.userId, user.id));
    } else if (action === "clear_read") {
      await db.delete(alerts).where(and(eq(alerts.userId, user.id), eq(alerts.isRead, true)));
    } else if (action === "scan_live") {
      // Freyr does not scan price action or settle trades. ModFlow performs those tasks
      // continuously; this manual refresh only checks informational economic-calendar events.
      const client = await pool.connect();
      let acquired = false;
      try {
        const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [741852963]);
        acquired = lock.rows[0]?.locked === true;
        if (!acquired) return NextResponse.json({ error: "Alert refresh already running. Retry shortly." }, { status: 409 });

        const calendar = await fetchEconomicCalendar();
        const now = Date.now();
        const upcoming = calendar.events.find((event) =>
          event.impact === "High" &&
          event.isGoldSensitive &&
          event.timestamp > now &&
          event.timestamp <= now + 12 * 60 * 60_000
        );
        if (upcoming && user.notificationPrefs.economicEvents) {
          const title = `Upcoming High-Impact Release: ${upcoming.currency} ${upcoming.title}`;
          const [existing] = await db.select({ id: alerts.id }).from(alerts).where(and(
            eq(alerts.userId, user.id),
            eq(alerts.title, title),
            gte(alerts.createdAt, new Date(now - 60 * 60_000)),
          )).limit(1);
          if (!existing) {
            const hours = Math.max(0.1, (upcoming.timestamp - now) / 3_600_000).toFixed(1);
            await db.insert(alerts).values({
              userId: user.id,
              category: "ECONOMIC",
              severity: "WARNING",
              symbol: "XAUUSD",
              title,
              message: `Scheduled in ${hours}h · Forecast ${upcoming.forecast} vs Prior ${upcoming.previous}. Review event risk before trading.`,
            });
            created++;
          }
        }
      } finally {
        if (acquired) {
          try { await client.query("SELECT pg_advisory_unlock($1)", [741852963]); }
          finally { client.release(); }
        } else {
          client.release();
        }
      }
    }

    const updated = await db.select().from(alerts)
      .where(eq(alerts.userId, user.id))
      .orderBy(desc(alerts.createdAt))
      .limit(60);
    return NextResponse.json({
      created,
      alerts: updated,
      unreadCount: updated.filter((alert) => !alert.isRead).length,
      marketScanningManagedBy: "modflow",
    });
  } catch (err) {
    console.error("Alert action failed:", err);
    return NextResponse.json({ error: "Unable to process alert action" }, { status: 500 });
  }
}
