import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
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
    const rows = (await db.select().from(signals)
      .where(and(
        eq(signals.userId, user.id),
        inArray(signals.strategyName, ["ModFlow Order Flow", "ModFlow Orderflow"]),
      ))
      .orderBy(desc(signals.publishedAt), desc(signals.id)))
      .filter((row) => !isExampleSignal(row));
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
    // History and performance include only published, automated ModFlow signals.
    const realSignals = rows;
    const wins = realSignals.filter((row) => isTargetHit(row.status)).length;
    const losses = realSignals.filter((row) => row.status === "SL_HIT").length;

    return NextResponse.json({
      marketStatus: getMarketScheduleStatus("XAUUSD"),
      engine: "modflow",
      signals: rows.map((row) => {
        const { legacyPartialTarget: _archived, ...published } = row;
        const quote = isOpenSignal(row.status) ? quotes.get(row.symbol) : undefined;
        return {
          ...published,
          expiresAt: row.status === "PENDING" ? new Date(row.publishedAt.getTime() + 3 * 60 * 60_000).toISOString() : null,
          immutableLocked: true,
          example: false,
          managedBy: "MODFLOW",
          currentPrice: quote?.price ?? null,
          quoteObservedAt: quote ? new Date(quote.observedAt).toISOString() : null,
          events: eventMap.get(row.id) ?? [],
        };
      }),
      currentPrices: Object.fromEntries([...quotes].map(([symbol, quote]) => [symbol, quote.price])),
      cooldown: { hasOpen: active.length > 0, remainingMs: 0, nextAvailableAt: null, cooldownMs: 0 },
      stats: {
        total: realSignals.length,
        activeCount: active.length,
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
