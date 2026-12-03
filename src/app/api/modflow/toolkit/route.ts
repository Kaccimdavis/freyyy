import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";
import { runModFlowAnalysis } from "@/lib/engines/modflow";
import { calculateSessionVwap, detectVwapSetup } from "@/lib/engines/vwap";
import type { Candle, OrderBookSnapshot } from "@/lib/market-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 45;

function aggregate15m(input: Awaited<ReturnType<typeof fetchModFlowAnalysisMarketData>>["candles"], now: number): Candle[] {
  const frame = 900_000;
  const buckets = new Map<number, Candle & { count: number }>();
  for (const c of input) {
    const time = Math.floor(c.timestamp_ms / frame) * frame;
    if (time + frame > now) continue;
    const old = buckets.get(time);
    if (old) {
      old.high = Math.max(old.high, c.high);
      old.low = Math.min(old.low, c.low);
      old.close = c.close;
      old.volume += c.volume;
      old.buyVolume = (old.buyVolume ?? 0) + c.buy_volume;
      old.sellVolume = (old.sellVolume ?? 0) + c.sell_volume;
      old.count++;
    } else {
      buckets.set(time, { time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, buyVolume: c.buy_volume, sellVolume: c.sell_volume, count: 1 });
    }
  }
  return [...buckets.values()].filter((c) => c.count === 15).sort((a, b) => a.time - b.time).slice(-96);
}

export async function GET() {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to access the order-flow toolkit." }, { status: 401 });
    const live = await fetchModFlowAnalysisMarketData();
    const now = Date.now();
    if (live.data_age_ms > 180_000 || !live.orderbook || live.orderbook.stale ||
      now - live.orderbook.timestamp_ms > 180_000 || now - live.candles.at(-1)!.timestamp_ms > 180_000) {
      return NextResponse.json({ error: "Order-flow feed is stale or incomplete. No toolkit readings were produced." }, { status: 503 });
    }
    const book = live.orderbook;
    if (!book.bids.length || !book.asks.length || book.bids[0].price <= 0 || book.asks[0].price <= book.bids[0].price) {
      return NextResponse.json({ error: "The live DOM snapshot is invalid." }, { status: 503 });
    }
    const bid = book.bids[0].price, ask = book.asks[0].price, mid = (bid + ask) / 2;
    const orderBook: OrderBookSnapshot = {
      symbol: "XAUUSD", providerSymbol: live.provider_symbol, source: live.source, status: "LIVE",
      timestamp: book.timestamp_ms, fetchedAt: new Date(book.timestamp_ms).toISOString(),
      bestBid: bid, bestAsk: ask, midPrice: mid, spread: ask - bid, spreadBps: (ask - bid) / mid * 10_000,
      bids: book.bids.map((x, i) => ({ price: x.price, size: x.quantity, orders: 1, cumulative: book.bids.slice(0, i + 1).reduce((s, y) => s + y.quantity, 0), notional: x.price * x.quantity })),
      asks: book.asks.map((x, i) => ({ price: x.price, size: x.quantity, orders: 1, cumulative: book.asks.slice(0, i + 1).reduce((s, y) => s + y.quantity, 0), notional: x.price * x.quantity })),
      totalBidVolume: book.bids.reduce((s, x) => s + x.quantity, 0),
      totalAskVolume: book.asks.reduce((s, x) => s + x.quantity, 0),
    };
    const vwap = calculateSessionVwap(live.candles.map((c) => ({
      time: c.timestamp_ms, open: c.open, high: c.high, low: c.low, close: c.close,
      volume: c.volume, buyVolume: c.buy_volume, sellVolume: c.sell_volume,
    })), now);
    const execution = aggregate15m(live.candles, now);
    if (!vwap || execution.length < 4) return NextResponse.json({ error: "Insufficient current-session volume or completed 15M candles for VWAP analysis." }, { status: 503 });
    const analysis = runModFlowAnalysis({ symbol: "XAUUSD", timeframe: "15m", candles: execution, candleStatus: "LIVE", candleSource: live.source, orderBook });
    const setup = detectVwapSetup(execution, vwap);
    const totalDepth = orderBook.totalBidVolume + orderBook.totalAskVolume;
    return NextResponse.json({
      market: "XAUUSD", source: live.source, dataAgeMs: live.data_age_ms, observedAt: new Date(now).toISOString(),
      vwap: { ...vwap, setup },
      dom: { status: "LIVE", bestBid: bid, bestAsk: ask, spread: ask - bid, bidVolume: orderBook.totalBidVolume, askVolume: orderBook.totalAskVolume, bidSharePct: totalDepth ? orderBook.totalBidVolume / totalDepth * 100 : null, bids: orderBook.bids.slice(0, 10), asks: orderBook.asks.slice(0, 10), walls: analysis.walls },
      footprint: { status: execution.every((c) => (c.buyVolume ?? 0) + (c.sellVolume ?? 0) > 0) ? "AGGRESSOR_CANDLE_DATA" : "PARTIAL", detail: "15M candle-level aggressor buy/sell volume is available. True per-price footprint cells require trade-by-price data and are not inferred from OHLCV." },
      volumeProfile: { status: "LIVE", poc: analysis.volumeProfile.poc, vah: analysis.volumeProfile.vah, val: analysis.volumeProfile.val, buckets: analysis.volumeProfile.buckets.slice(-24) },
      heatmap: { status: "UNAVAILABLE", detail: "A live DOM snapshot is available, but historical depth updates are not supplied. A liquidity heatmap is withheld until a timestamped depth stream is connected." },
      delta: { latest: analysis.deltaBars.at(-1)?.delta ?? null, cvdSlope: analysis.summary.cvdSlope, events: analysis.events.slice(-10) },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Order-flow toolkit unavailable:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Order-flow toolkit unavailable." }, { status: 503 });
  }
}
