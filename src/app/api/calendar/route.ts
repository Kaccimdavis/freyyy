import { NextRequest, NextResponse } from "next/server";
import { clearMarketCache, fetchEconomicCalendar, fetchFallbackCalendar, isCalendarRelease, type EconomicEvent } from "@/lib/market-data";
import { db } from "@/db";
import { systemState } from "@/db/schema";
import { eq } from "drizzle-orm";

const SNAPSHOT_KEY = "economic_calendar_snapshot";

async function readSnapshot() {
  try {
    const [row] = await db.select().from(systemState).where(eq(systemState.key, SNAPSHOT_KEY)).limit(1);
    const value = row?.value as { events?: unknown; fetchedAt?: unknown } | undefined;
    const now = Date.now();
    const events = Array.isArray(value?.events)
      ? (value.events as EconomicEvent[]).filter((event) => Number.isFinite(event.timestamp) && event.timestamp > now)
      : [];
    return events.length ? { events, fetchedAt: typeof value?.fetchedAt === "string" ? value.fetchedAt : new Date().toISOString() } : null;
  } catch { return null; }
}

async function writeSnapshot(events: EconomicEvent[]) {
  const upcoming = events.filter((event) => Number.isFinite(event.timestamp) && event.timestamp > Date.now());
  if (!upcoming.length) return;
  try {
    const fetchedAt = new Date().toISOString();
    await db.insert(systemState).values({ key: SNAPSHOT_KEY, value: { events: upcoming, fetchedAt } })
      .onConflictDoUpdate({ target: systemState.key, set: { value: { events: upcoming, fetchedAt }, updatedAt: new Date() } });
  } catch { /* Snapshot persistence is best-effort. */ }
}

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    if (searchParams.get("refresh") === "1") {
      clearMarketCache();
    }
    const feed = await fetchEconomicCalendar();
    // Show upcoming releases only. The upstream weekly feed includes already-released
    // events from earlier in the week, so remove them on every request (including cache fallbacks).
    const now = Date.now();
    let cal = {
      ...feed,
      events: feed.events.filter((event) =>
        isCalendarRelease(event.impact) &&
        Number.isFinite(event.timestamp) &&
        event.timestamp > now
      ),
    };
    if (cal.events.length > 0) await writeSnapshot(cal.events);
    else {
      const snapshot = await readSnapshot();
      if (snapshot) cal = { ...cal, events: snapshot.events, status: "CACHED", fetchedAt: snapshot.fetchedAt,
        error: "Showing the last saved schedule while the provider recovers." };
      else {
        const secondary = await fetchFallbackCalendar();
        cal = { ...secondary, events: secondary.events.filter((event) => isCalendarRelease(event.impact)) };
      }
    }
    const now = Date.now();
    const highCount = cal.events.filter((e) => e.impact === "High").length;
    const goldCount = cal.events.filter((e) => e.isGoldSensitive).length;
    const nextHigh =
      cal.events.find((e) => e.timestamp >= now && e.impact === "High" && e.isGoldSensitive) ??
      cal.events.find((e) => e.timestamp >= now && e.impact === "High") ??
      null;

    return NextResponse.json({
      ...cal,
      stats: {
        total: cal.events.length,
        mediumImpact: cal.events.filter((e) => e.impact === "Medium").length,
        bankHolidays: cal.events.filter((e) => e.impact === "Holiday").length,
        highImpact: highCount,
        goldSensitive: goldCount,
        nextHighImpact: nextHigh,
      },
    });
  } catch (err) {
    console.error("Calendar API error:", err);
    return NextResponse.json(
      {
        events: [],
        source: "Forex Factory Weekly Feed",
        status: "UNAVAILABLE",
        fetchedAt: new Date().toISOString(),
        cacheAgeSec: 0,
        error: "Failed to load economic calendar",
      },
      { status: 500 }
    );
  }
}
