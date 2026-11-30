import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { db } from "@/db";
import { aiAnalyses, type ChartAnalysisSnapshot } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";
import { chartVisionConfigured, readChartLabels } from "@/lib/chart-vision";
import { runModFlowAnalysis } from "@/lib/engines/modflow";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import { INSTRUMENTS, type Candle, type OrderBookSnapshot } from "@/lib/market-data";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 45;

const FRAME = { "3m": 180_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000 };
const MAX_BYTES = 3_300_000;
const Payload = z.object({ symbol: z.literal("XAUUSD").default("XAUUSD"), timeframe: z.enum(["3m", "5m", "15m", "1h", "4h", "1d"]).default("15m"),
  capturedAt: z.iso.datetime({ offset: true }).optional(), imageDataUrl: z.string().max(4_400_035), readLabels: z.boolean().default(false),
});
const visionRequests = new Map<number, number[]>();

export async function GET() {
  const { isAuthenticated } = await getActiveUser();
  return NextResponse.json({ canSave: isAuthenticated, visionAvailable: isAuthenticated && chartVisionConfigured() });
}

export async function POST(req: NextRequest) {
  try {
    if (Number(req.headers.get("content-length")) > 4_405_000) return NextResponse.json({ error: "Image must be under 3.3 MB." }, { status: 413 });
    const { user, isAuthenticated } = await getActiveUser();
    const parsed = Payload.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Choose a market and attach a PNG, JPEG or WebP under 3.3 MB." }, { status: 400 });
    const input = parsed.data;
    const market = INSTRUMENTS.find((item) => item.symbol === input.symbol);
    if (!market) return NextResponse.json({ error: "This market isn’t supported." }, { status: 400 });
    if (market.provider === "yahoo" && input.timeframe === "3m") return NextResponse.json({ error: "The reference feed doesn’t provide 3-minute candles. Choose 5 minutes or longer." }, { status: 422 });
    const raster = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.imageDataUrl);
    if (!raster) return NextResponse.json({ error: "Attach a PNG, JPEG or WebP chart image." }, { status: 400 });
    const pixels = Buffer.from(raster[2], "base64");
    if (pixels.length > MAX_BYTES) return NextResponse.json({ error: "Image must be under 3.3 MB." }, { status: 413 });
    let clean: string;
    try {
      const isPng = pixels.length >= 8 && pixels.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const isJpeg = pixels[0] === 255 && pixels[1] === 216 && pixels[2] === 255;
      const isWebp = pixels.toString("ascii", 0, 4) === "RIFF" && pixels.toString("ascii", 8, 12) === "WEBP";
      if (!(raster[1] === "png" ? isPng : raster[1] === "jpeg" ? isJpeg : isWebp)) throw new Error("Not a supported raster");
      const image = sharp(pixels, { limitInputPixels: 16_000_000, failOn: "error" });
      const metadata = await image.metadata();
      if (metadata.width < 80 || metadata.height < 60 || (metadata.pages ?? 1) > 1) throw new Error("Invalid chart dimensions");
      const sanitized = await image.autoOrient().resize({ width: 1920, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
      clean = `data:image/webp;base64,${sanitized.toString("base64")}`;
    } catch {
      return NextResponse.json({ error: "The image couldn’t be opened. Upload a readable chart screenshot." }, { status: 400 });
    }

    let capturedAt = input.capturedAt;
    let labelReading: ChartAnalysisSnapshot["labelReading"] = "USER_SELECTED";
    let visionWarning: string | null = null;
    if (input.readLabels) {
      if (!isAuthenticated) return NextResponse.json({ error: "Sign in to analyze chart screenshots." }, { status: 401 });
      if (!chartVisionConfigured()) {
        visionWarning = "OpenAI Vision is not configured; the selected chart timeframe was used.";
      } else {
      const stamp = Date.now();
      for (const [id, previous] of visionRequests) {
        const recent = previous.filter((time) => stamp - time <= 30_000);
        if (recent.length) visionRequests.set(id, recent);
        else visionRequests.delete(id);
      }
      const recent = visionRequests.get(user.id) ?? [];
      if (recent.length >= 4) return NextResponse.json({ error: "You can read up to four chart images every 30 seconds." }, { status: 429 });
      visionRequests.set(user.id, [...recent, stamp]);
      try {
        const labels = await readChartLabels(clean);
        const displayed = labels.symbol?.toUpperCase().split(":").pop()?.replace(/[^A-Z0-9]/g, "");
        const known = displayed ? INSTRUMENTS.find((item) => item.symbol === displayed || item.providerSymbol.toUpperCase() === displayed) : undefined;
        if (known && known.symbol !== market.symbol) return NextResponse.json({ error: `The image appears to show ${known.symbol}. Confirm the market before reviewing.` }, { status: 422 });
        if (labels.timeframe && labels.timeframe !== input.timeframe) return NextResponse.json({ error: `The image appears to show ${labels.timeframe} candles. Confirm the timeframe before reviewing.` }, { status: 422 });
        // Vision may read a chart timestamp, but screenshot review always uses the current hosted ModFlow feed.
        if (known || labels.timeframe || labels.capturedAt) labelReading = "IMAGE_ASSISTED";
      } catch {
        visionWarning = "OpenAI Vision could not read the chart labels; the selected chart timeframe was used.";
      }
      }
    }
    const now = Date.now();
    if (capturedAt) return NextResponse.json({ error: "Historical screenshot analysis is not available from the live ModFlow feed. Upload a current chart." }, { status: 422 });
    const end = now;
    if (!Number.isFinite(end) || end > now || end < now - 5 * 365 * 86_400_000) return NextResponse.json({ error: "Choose a chart time in the past." }, { status: 400 });
    const frame = FRAME[input.timeframe];
    const start = Math.floor(end / frame) * frame - 122 * frame;
    const live = await fetchModFlowAnalysisMarketData();
    const minuteBars = live.candles;
    const grouped = new Map<number, Candle & { buyVolume: number; sellVolume: number; count: number }>();
    for (const candle of minuteBars) {
      const bucket = Math.floor(candle.timestamp_ms / frame) * frame;
      if (bucket + frame > end || bucket < start) continue;
      const existing = grouped.get(bucket);
      if (existing) {
        existing.high = Math.max(existing.high, candle.high);
        existing.low = Math.min(existing.low, candle.low);
        existing.close = candle.close;
        existing.volume += candle.volume;
        existing.buyVolume += candle.buy_volume;
        existing.sellVolume += candle.sell_volume;
        existing.count += 1;
      } else {
        grouped.set(bucket, { time: bucket, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume, buyVolume: candle.buy_volume, sellVolume: candle.sell_volume, count: 1 });
      }
    }
    const expectedBars = frame / 60_000;
    const bars = [...grouped.values()].filter((bar) => bar.count >= expectedBars).sort((a, b) => a.time - b.time).slice(-100);
    const last = bars.at(-1);
    if (!last || bars.length < 15 || end - (last.time + frame) > 2 * frame) {
      return NextResponse.json({ error: "Not enough verified candles near that chart time. Try a more recent date or a longer timeframe." }, { status: 422 });
    }
    const rawBook = live.orderbook;
    const bids = rawBook?.bids ?? [];
    const asks = rawBook?.asks ?? [];
    const bidLevels = bids.map((level, index) => ({ price: level.price, size: level.quantity, orders: 1, cumulative: bids.slice(0, index + 1).reduce((sum, item) => sum + item.quantity, 0), notional: level.price * level.quantity }));
    const askLevels = asks.map((level, index) => ({ price: level.price, size: level.quantity, orders: 1, cumulative: asks.slice(0, index + 1).reduce((sum, item) => sum + item.quantity, 0), notional: level.price * level.quantity }));
    const bestBid = bidLevels[0]?.price ?? 0;
    const bestAsk = askLevels[0]?.price ?? 0;
    const totalBidVolume = bidLevels.reduce((sum, level) => sum + level.size, 0);
    const totalAskVolume = askLevels.reduce((sum, level) => sum + level.size, 0);
    const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : 0;
    const depth: OrderBookSnapshot = rawBook && midPrice > 0 ? { symbol: market.symbol, providerSymbol: live.provider_symbol, source: live.source, status: "LIVE", timestamp: rawBook.timestamp_ms, fetchedAt: new Date().toISOString(), bestBid, bestAsk, midPrice, spread: bestAsk - bestBid, spreadBps: midPrice > 0 ? ((bestAsk - bestBid) / midPrice) * 10_000 : 0, bids: bidLevels, asks: askLevels, totalBidVolume, totalAskVolume } : { symbol: market.symbol, providerSymbol: live.provider_symbol, source: "Live order book unavailable", status: "UNAVAILABLE", timestamp: end, fetchedAt: new Date().toISOString(), bestBid: 0, bestAsk: 0, midPrice: 0, spread: 0, spreadBps: 0, bids: [], asks: [], totalBidVolume: 0, totalAskVolume: 0 };
    const flow = runModFlowAnalysis({ symbol: market.symbol, timeframe: input.timeframe, candles: bars, candleStatus: "LIVE", candleSource: live.source, orderBook: depth });
    const structure = analyzeLiquidityAndStructure({ symbol: market.symbol, timeframe: input.timeframe, candles: bars });
    const hasVolume = bars.some((bar) => Number.isFinite(bar.volume) && bar.volume > 0);
    const snapshot: ChartAnalysisSnapshot = { timeframe: input.timeframe, source: live.source, asOf: new Date(end).toISOString(), candles: bars,
      bias: hasVolume || depth.status === "LIVE" ? flow.summary.bias : "UNAVAILABLE", structure: structure.trend,
      estimatedDelta: hasVolume ? flow.summary.sessionDelta : null, poc: hasVolume ? flow.volumeProfile.poc : null, vah: hasVolume ? flow.volumeProfile.vah : null, val: hasVolume ? flow.volumeProfile.val : null,
      bidDepthPct: depth.status === "LIVE" ? flow.summary.bidPressurePct : null, askDepthPct: depth.status === "LIVE" ? flow.summary.askPressurePct : null, labelReading,
    };
    const deltaDescription = flow.validationNotes.some((note) => note.includes("exchange aggressor-side")) ? "Delta and CVD use exchange aggressor-side buy/sell volume from hosted ModFlow." : "Delta and CVD are estimates from candle volume and close location, not exchange aggressor-side measurements.";
    const visionDescription = visionWarning ?? "OpenAI Vision was used only to read chart labels; it did not calculate market direction or trading levels.";
    const explanation = `Freyr’s internal ModFlow and Liquidity engines evaluated ${bars.length} completed ${input.timeframe} candles from hosted ModFlow (${live.source}). ${deltaDescription} ${visionDescription} ${depth.status === "LIVE" ? "Current live order-book depth was included." : "Order-book depth was unavailable and excluded."}`;
    const liquidity = {
      trend: structure.trend,
      structureBias: structure.structureBias,
      lastStructureEvent: structure.lastStructureEvent,
      levels: structure.levels.slice(0, 8),
      events: structure.events.slice(-8),
      zones: structure.zones.slice(0, 6),
      sessions: structure.sessions,
      pdh: structure.pdh, pdl: structure.pdl, pwh: structure.pwh, pwl: structure.pwl,
      nearestBsl: structure.nearestBsl, nearestSsl: structure.nearestSsl,
    };
    let saved = null;
    if (isAuthenticated) {
      [saved] = await db.insert(aiAnalyses).values({ userId: user.id, symbol: market.symbol, timeframes: [input.timeframe], currentPrice: last.close,
        direction: snapshot.bias === "UNAVAILABLE" ? "NEUTRAL" : snapshot.bias, setupState: "REVIEW", setupExplanation: explanation,
        engineBreakdown: [], supportingEvidence: [structure.structureBias, ...structure.events.slice(-8).map((event) => event.detail), ...flow.validationNotes.slice(0, 6)],
        keyLevels: structure.levels.slice(0, 12).map((level) => ({ label: level.label, price: level.price, kind: level.kind })),
        liquidityTargets: structure.levels.filter((level) => level.kind === "BSL" || level.kind === "SSL").slice(0, 8).map((level) => ({ label: level.label, price: level.price, side: level.side })),
        entryConditions: "This is an order-flow and liquidity review, not a published signal.",
        entryPrice: 0, stopLoss: 0, takeProfit: 0, riskReward: 0, confidenceScore: 0, confidenceThreshold: 0,
        invalidationConditions: [], scenarios: [], dataSource: snapshot.source, dataStatus: "LIVE", chartScreenshot: clean, chartSnapshot: snapshot,
      }).returning({ id: aiAnalyses.id });
    }
    return NextResponse.json({ snapshot, liquidity, market: market.symbol, explanation, saved }, { status: saved ? 201 : 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("Chart review failed:", err);
    return NextResponse.json({ error: "Couldn’t review the chart right now." }, { status: 500 });
  }
}
