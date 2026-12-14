import { NextRequest, NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { signalEvents, signals } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";
import { isExampleSignal, isOpenSignal, isTargetHit } from "@/lib/signal-policy";
import { fetchSignalQuotes } from "@/lib/signal-quotes";
import { getMarketScheduleStatus } from "@/lib/market-schedule";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user } = await getActiveUser();
    // Read-only projection. Freyr must not expire, approve, invalidate, or settle trades.
    const rows = await db.select().from(signals)
      .where(eq(signals.userId, user.id))
      .orderBy(desc(signals.publishedAt), desc(signals.id));
    const events = rows.length
      ? await db.select().from(signalEvents)
        .where(inArray(signalEvents.signalId, rows.map((row) => row.id)))
        .orderBy(desc(signalEvents.createdAt), desc(signalEvents.id))
      : [];

    const active = rows.filter((row) => isOpenSignal(row.status));
    const quotes = await fetchSignalQuotes([...new Set(active.map((row) => row.symbol))]);
    const eventMap = new Map<number, typeof events>();
    for (const event of events) {
      const list = eventMap.get(event.signalId) ?? [];
      list.push(event);
      eventMap.set(event.signalId, list);
    }
    // Keep archived Freyr signals visible, but report performance only for the
    // signals generated and managed by the ModFlow engine.
    const realSignals = rows.filter((row) => !isExampleSignal(row) && row.strategyName === "ModFlow Order Flow");
    const wins = realSignals.filter((row) => isTargetHit(row.status)).length;
    const losses = realSignals.filter((row) => row.status === "SL_HIT").length;

    return NextResponse.json({
      marketStatus: getMarketScheduleStatus("XAUUSD"),
      engine: "modflow",
      signals: rows.map((row) => {
        const { legacyPartialTarget: _archived, ...published } = row;
        const quote = !isExampleSignal(row) && isOpenSignal(row.status) ? quotes.get(row.symbol) : undefined;
        return {
          ...published,
          expiresAt: row.status === "PENDING" ? new Date(row.publishedAt.getTime() + 3 * 60 * 60_000).toISOString() : null,
          immutableLocked: true,
          example: isExampleSignal(row),
          managedBy: isExampleSignal(row) ? "EXAMPLE" : row.strategyName === "ModFlow Order Flow" ? "MODFLOW" : "LEGACY_FREYR",
          currentPrice: quote?.price ?? null,
          quoteObservedAt: quote ? new Date(quote.observedAt).toISOString() : null,
          events: eventMap.get(row.id) ?? [],
        };
      }),
      currentPrices: Object.fromEntries([...quotes].map(([symbol, quote]) => [symbol, quote.price])),
      cooldown: { hasOpen: active.length > 0, remainingMs: 0, nextAvailableAt: null, cooldownMs: 0 },
      stats: {
        total: realSignals.length,
        activeCount: active.filter((row) => !isExampleSignal(row) && row.strategyName === "ModFlow Order Flow").length,
        wins,
        losses,
        winRate: wins + losses > 0 ? Number(((wins / (wins + losses)) * 100).toFixed(1)) : null,
      },
    });
  } catch (err) {
    console.error("Signals read failed:", err);
    return NextResponse.json({ error: "Unable to load signals" }, { status: 500 });
  }
}

export async function POST(_req: NextRequest) {
  return NextResponse.json({
    error: "Freyr no longer generates or publishes trading signals. ModFlow is the sole signal engine.",
    engine: "modflow",
  }, { status: 410 });
}
