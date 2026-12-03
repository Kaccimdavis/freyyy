import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { getActiveUser } from "@/lib/auth";
import { db } from "@/db";
import { aiAnalyses } from "@/db/schema";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";
import { readFourTimeframeCharts } from "@/lib/chart-vision";
import { runModFlowAnalysis } from "@/lib/engines/modflow";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import type { Candle, OrderBookSnapshot } from "@/lib/market-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const frames = ["4h", "1h", "15m", "5m"] as const;
const ms: Record<(typeof frames)[number], number> = { "4h": 14_400_000, "1h": 3_600_000, "15m": 900_000, "5m": 300_000 };
const Input = z.object({
  symbol: z.literal("XAUUSD"),
  charts: z.array(z.object({
    timeframe: z.enum(frames),
    imageDataUrl: z.string().min(100).max(4_400_035),
  })).length(4),
});

async function sanitizeImage(dataUrl: string) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new Error("Each timeframe needs a valid PNG, JPEG or WebP screenshot.");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 3_300_000) throw new Error("Each screenshot must be under 3.3 MB.");
  const isPng = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const isWebp = bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!(match[1] === "png" ? isPng : match[1] === "jpeg" ? isJpeg : isWebp)) throw new Error("A screenshot's file type does not match its image data.");
  const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: "error" });
  const meta = await image.metadata();
  if (!meta.width || !meta.height || meta.width < 300 || meta.height < 180 || (meta.pages ?? 1) > 1) {
    throw new Error("A screenshot is too small or is not a single readable chart image.");
  }
  const clean = await image.autoOrient().resize({ width: 1920, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
  return `data:image/webp;base64,${clean.toString("base64")}`;
}

function aggregate(candles: Awaited<ReturnType<typeof fetchModFlowAnalysisMarketData>>["candles"], timeframe: (typeof frames)[number], now: number): Candle[] {
  const frame = ms[timeframe];
  const buckets = new Map<number, Candle & { count: number }>();
  for (const c of candles) {
    const t = Math.floor(c.timestamp_ms / frame) * frame;
    if (t + frame > now) continue;
    const old = buckets.get(t);
    if (old) {
      old.high = Math.max(old.high, c.high); old.low = Math.min(old.low, c.low);
      old.close = c.close; old.volume += c.volume;
      old.buyVolume = (old.buyVolume ?? 0) + c.buy_volume;
      old.sellVolume = (old.sellVolume ?? 0) + c.sell_volume; old.count++;
    } else {
      buckets.set(t, { time: t, open: c.open, high: c.high, low: c.low, close: c.close,
        volume: c.volume, buyVolume: c.buy_volume, sellVolume: c.sell_volume, count: 1 });
    }
  }
  const expected = frame / 60_000;
  return [...buckets.values()].filter((x) => x.count >= expected).sort((a, b) => a.time - b.time).slice(-120);
}

export async function POST(req: NextRequest) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to run combined chart analysis." }, { status: 401 });
    if (Number(req.headers.get("content-length")) > 14_000_000) return NextResponse.json({ error: "Combined upload is too large. Keep each screenshot under 3.3 MB." }, { status: 413 });
    const parsed = Input.safeParse(await req.json().catch(() => null));
    if (!parsed.success || new Set(parsed.data?.charts.map((x) => x.timeframe)).size !== 4) {
      return NextResponse.json({ error: "Upload exactly four screenshots: 4H, 1H, 15M and 5M." }, { status: 400 });
    }

    const images = await Promise.all(frames.map(async (timeframe) => {
      const chart = parsed.data.charts.find((item) => item.timeframe === timeframe);
      if (!chart) throw new Error(`Missing the ${timeframe.toUpperCase()} screenshot.`);
      return { timeframe, imageDataUrl: await sanitizeImage(chart.imageDataUrl) };
    }));

    // The images are genuinely interpreted by Vision. Their conclusions remain independent from
    // ModFlow's candle/order-flow calculations and must agree before any directional setup is shown.
    const [vision, live] = await Promise.all([
      readFourTimeframeCharts(images),
      fetchModFlowAnalysisMarketData(),
    ]);
    if (live.data_age_ms > 180_000) return NextResponse.json({ error: "ModFlow candles are stale. No analysis was produced." }, { status: 503 });

    const now = Date.now();
    const book = live.orderbook;
    const bids = book?.bids ?? [], asks = book?.asks ?? [];
    const bid = bids[0]?.price ?? 0, ask = asks[0]?.price ?? 0;
    const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : 0;
    const depth: OrderBookSnapshot = book && mid > 0 && !book.stale
      ? { symbol: "XAUUSD", providerSymbol: live.provider_symbol, source: live.source, status: "LIVE",
          timestamp: book.timestamp_ms, fetchedAt: new Date().toISOString(), bestBid: bid, bestAsk: ask,
          midPrice: mid, spread: ask - bid, spreadBps: (ask - bid) / mid * 10_000,
          bids: bids.map((x, i) => ({ price: x.price, size: x.quantity, orders: 1,
            cumulative: bids.slice(0, i + 1).reduce((s, y) => s + y.quantity, 0), notional: x.price * x.quantity })),
          asks: asks.map((x, i) => ({ price: x.price, size: x.quantity, orders: 1,
            cumulative: asks.slice(0, i + 1).reduce((s, y) => s + y.quantity, 0), notional: x.price * x.quantity })),
          totalBidVolume: bids.reduce((s, x) => s + x.quantity, 0), totalAskVolume: asks.reduce((s, x) => s + x.quantity, 0) }
      : { symbol: "XAUUSD", providerSymbol: live.provider_symbol, source: "Unavailable", status: "UNAVAILABLE",
          timestamp: now, fetchedAt: new Date().toISOString(), bestBid: 0, bestAsk: 0, midPrice: 0,
          spread: 0, spreadBps: 0, bids: [], asks: [], totalBidVolume: 0, totalAskVolume: 0 };

    const readings = frames.map((timeframe) => {
      const candles = aggregate(live.candles, timeframe, now);
      if (candles.length < 30) throw new Error(`ModFlow has insufficient verified ${timeframe.toUpperCase()} candle history (need 30 completed bars).`);
      const flow = runModFlowAnalysis({ symbol: "XAUUSD", timeframe, candles, candleStatus: "LIVE", candleSource: live.source, orderBook: depth });
      const structure = analyzeLiquidityAndStructure({ symbol: "XAUUSD", timeframe, candles });
      const visionReading = vision.charts.find((x) => x.timeframe === timeframe)!;
      return {
        timeframe, bars: candles.length, currentPrice: candles.at(-1)!.close,
        engineBias: flow.summary.bias, engineStructure: structure.trend, structureBias: structure.structureBias,
        vision: visionReading, delta: flow.summary.sessionDelta, cvdSlope: flow.summary.cvdSlope,
        poc: flow.volumeProfile.poc, vah: flow.volumeProfile.vah, val: flow.volumeProfile.val,
        bidPressurePct: depth.status === "LIVE" ? flow.summary.bidPressurePct : null,
        askPressurePct: depth.status === "LIVE" ? flow.summary.askPressurePct : null,
        validationNotes: flow.validationNotes,
        levels: structure.levels.slice(0, 12).map((x) => ({ label: x.label, kind: x.kind, price: x.price, side: x.side, swept: x.swept })),
        events: structure.events.slice(-12).map((x) => ({ type: x.type, direction: x.direction, price: x.price, detail: x.detail })),
        zones: structure.zones.slice(0, 8).map((x) => ({ label: x.label, direction: x.direction, high: x.high, low: x.low, mitigated: x.mitigated })),
        flowEvents: flow.events.slice(-8).map((x) => ({ type: x.type, side: x.side, price: x.price, detail: x.detail })),
      };
    });

    const higher = readings.slice(0, 2);
    const lower = readings.slice(2);
    const engineBull = readings.filter((x) => x.engineBias === "BULLISH").length;
    const engineBear = readings.filter((x) => x.engineBias === "BEARISH").length;
    const visionBull = readings.filter((x) => x.vision.direction === "BULLISH" && x.vision.readable && x.vision.confidence >= 55).length;
    const visionBear = readings.filter((x) => x.vision.direction === "BEARISH" && x.vision.readable && x.vision.confidence >= 55).length;
    const higherVisionAgree = higher.every((x) => x.vision.readable && x.vision.confidence >= 55 &&
      x.vision.direction !== "NEUTRAL" && x.vision.direction === higher[0].vision.direction);
    const higherEngineAgree = higher.every((x) => x.engineBias !== "NEUTRAL" && x.engineBias === higher[0].engineBias);
    const candidate = engineBull >= 3 && visionBull >= 3 ? "BULLISH"
      : engineBear >= 3 && visionBear >= 3 ? "BEARISH" : "NO TRADE";
    const direction = candidate !== "NO TRADE" && higherVisionAgree && higherEngineAgree &&
      higher[0].vision.direction === candidate && higher[0].engineBias === candidate &&
      lower.every((x) => x.engineBias === candidate && x.vision.readable &&
        x.vision.confidence >= 45 && x.vision.direction === candidate)
      ? candidate : "NO TRADE";
    const aligned = direction === "BULLISH" ? engineBull : direction === "BEARISH" ? engineBear : 0;
    const last = readings[3];
    const structureEvents = readings.flatMap((x) => x.events);
    const sweeps = structureEvents.filter((x) => x.type === "SWEEP" || x.type === "STOP_HUNT");
    const bos = structureEvents.filter((x) => x.type === "BOS" || x.type === "CHOCH");
    const zones = direction === "NO TRADE" ? [] : readings.flatMap((x) => x.zones)
      .filter((x) => !x.mitigated && x.direction === direction);
    const orderFlowSupport = direction === "BULLISH" ? last.delta > 0 && (last.bidPressurePct == null || last.bidPressurePct > 50)
      : direction === "BEARISH" ? last.delta < 0 && (last.askPressurePct == null || last.askPressurePct > 50) : false;
    const evidence = [
      { label: "Higher-timeframe agreement", points: direction !== "NO TRADE" && higherEngineAgree && higherVisionAgree ? 20 : 0,
        detail: `4H Vision: ${readings[0].vision.direction}; 4H engine: ${readings[0].engineBias}; 1H Vision: ${readings[1].vision.direction}; 1H engine: ${readings[1].engineBias}.` },
      { label: "All four timeframe agreement", points: direction !== "NO TRADE" ? 20 : 0,
        detail: `Vision bullish/bearish: ${visionBull}/${visionBear}; engine bullish/bearish: ${engineBull}/${engineBear}.` },
      { label: "Break of structure / change of character", points: direction !== "NO TRADE" && bos.some((x) => x.direction === direction) ? 15 : 0,
        detail: `${bos.filter((x) => x.direction === direction).length} matching BOS/CHOCH events.` },
      { label: "Liquidity sweep", points: direction !== "NO TRADE" && sweeps.some((x) => x.direction === direction) ? 10 : 0,
        detail: `${sweeps.filter((x) => x.direction === direction).length} matching sweeps.` },
      { label: "Unmitigated supply/demand zone", points: zones.length ? 10 : 0, detail: `${zones.length} matching zones.` },
      { label: "Order-flow confirmation", points: orderFlowSupport ? 15 : 0,
        detail: orderFlowSupport ? "Live ModFlow delta and available book pressure support direction." : "No confirmed execution-timeframe order-flow support." },
      { label: "Volume-profile location", points: direction === "BULLISH" ? (last.currentPrice >= last.poc ? 5 : 0)
        : direction === "BEARISH" ? (last.currentPrice <= last.poc ? 5 : 0) : 0, detail: "5M price relative to point of control." },
    ];
    const rawScore = evidence.reduce((sum, item) => sum + item.points, 0);
    const confidence = direction === "NO TRADE" ? Math.min(49, rawScore) : Math.min(95, rawScore);
    const currentPrice = last.currentPrice;
    const ranges = live.candles.slice(-20).map((x) => x.high - x.low).filter((x) => x > 0).sort((a, b) => a - b);
    const atrProxy = ranges.length ? ranges[Math.floor(ranges.length * 0.7)] : currentPrice * 0.001;
    const matchingZone = zones.sort((a, b) => Math.abs((a.high + a.low) / 2 - currentPrice) - Math.abs((b.high + b.low) / 2 - currentPrice))[0];
    const entryMid = matchingZone ? (matchingZone.high + matchingZone.low) / 2 : last.poc > 0 ? last.poc : currentPrice;
    const entryHalf = Math.max(atrProxy * 0.08, currentPrice * 0.0001);
    const entryLow = entryMid - entryHalf, entryHigh = entryMid + entryHalf;
    const stop = direction === "BULLISH" ? Math.min(matchingZone?.low ?? currentPrice - atrProxy, currentPrice - atrProxy * 1.2)
      : direction === "BEARISH" ? Math.max(matchingZone?.high ?? currentPrice + atrProxy, currentPrice + atrProxy * 1.2) : 0;
    const riskDistance = direction === "BULLISH" ? Math.max(entryHigh - stop, atrProxy)
      : direction === "BEARISH" ? Math.max(stop - entryLow, atrProxy) : 0;
    const targetPrice = direction === "BULLISH" ? entryHigh + riskDistance * 1.8
      : direction === "BEARISH" ? entryLow - riskDistance * 1.8 : 0;
    const validSetup = direction !== "NO TRADE" && confidence >= 65 && Number.isFinite(targetPrice) && targetPrice > 0 &&
      (direction === "BULLISH" ? stop < entryLow && targetPrice > entryHigh : stop > entryHigh && targetPrice < entryLow);
    const verdict = validSetup ? direction : "NO TRADE";
    const timeframeAnalysis = readings.map((x) => ({
      timeframe: x.timeframe, bias: x.engineBias, visionBias: x.vision.direction,
      visionConfidence: x.vision.confidence, readable: x.vision.readable,
      reading: `Chart: ${x.vision.direction} / ${x.vision.structure}. ${x.vision.evidence.join(" ")} Engine: ${x.engineBias}; structure: ${x.engineStructure}; ${x.structureBias}. Delta: ${x.delta.toFixed(2)}; POC: ${x.poc.toFixed(2)}.`,
      contradictions: [...x.vision.contradiction, ...x.validationNotes],
    }));
    const analysis = {
      verdict, confidence: validSetup ? confidence : Math.min(confidence, 49),
      thesis: validSetup
        ? `${verdict} bias: chart Vision and independent ModFlow analysis agree across all four timeframes, with ${aligned}/4 engine readings aligned and ${evidence.filter((x) => x.points > 0).length} supporting evidence groups. Score is confluence, not win probability.`
        : "NO TRADE: the screenshot reading and independent market-data analysis did not fully agree across the required timeframes, or the evidence did not support defensible levels.",
      timeframeAnalysis,
      orderFlow: `ModFlow 5M delta ${last.delta.toFixed(2)}, CVD slope ${last.cvdSlope}, POC ${last.poc.toFixed(2)}, VAH ${last.vah.toFixed(2)}, VAL ${last.val.toFixed(2)}. Order book: ${depth.status}. ${last.validationNotes.join(" ")} Candle-volume delta must not be treated as verified aggressor-side order flow unless ModFlow confirms it.`,
      entryZone: validSetup ? { low: entryLow, high: entryHigh, reason: matchingZone ? `Midpoint of nearest unmitigated ${matchingZone.label} zone.` : "5M volume-profile POC reference with ATR-based tolerance." }
        : { low: 0, high: 0, reason: "No trade. Directional disagreement or insufficient evidence." },
      stopLoss: validSetup ? stop : 0,
      targets: validSetup ? [{ label: "TP1 · 1.8R", price: targetPrice, reason: "1.8R target calculated from the proposed entry risk." }] : [],
      invalidation: validSetup ? `Setup invalidated by a completed candle beyond stop loss ${stop.toFixed(2)} or if 4H/1H structure changes against ${verdict}.`
        : "Wait for screenshot interpretation and ModFlow to agree on 4H, 1H, 15M and 5M.",
      risk: validSetup ? "Risk is defined by stop distance. Calculate position size from account risk; this analysis does not prescribe lot size."
        : "No entry is proposed. Do not trade this assessment.",
      executionPlan: validSetup ? `Wait for price to revisit ${entryLow.toFixed(2)}–${entryHigh.toFixed(2)} and confirm the 5M direction remains ${verdict}.`
        : "Stand aside. Do not force a direction when chart evidence and market data disagree.",
      noTradeReason: validSetup ? "" : "Screenshot/engine disagreement, unreadable chart, insufficient confluence, or invalid risk geometry.",
      evidence,
    };
    const entryPrice = validSetup ? (entryLow + entryHigh) / 2 : currentPrice;
    const riskReward = validSetup
      ? Math.abs(targetPrice - entryPrice) / Math.max(Math.abs(entryPrice - stop), Number.EPSILON)
      : 0;
    const saved = await db.insert(aiAnalyses).values({
      userId: user.id,
      symbol: "XAUUSD",
      timeframes: [...frames],
      currentPrice,
      direction: verdict === "NO TRADE" ? "NEUTRAL" : verdict,
      setupState: validSetup ? "VALID" : "INVALID",
      setupExplanation: analysis.thesis,
      engineBreakdown: readings.map((reading) => ({
        engine: `${reading.timeframe.toUpperCase()} ModFlow + Chart Vision`,
        weight: 25,
        bias: reading.engineBias,
        score: reading.vision.confidence,
        summary: `Engine: ${reading.engineBias}; Vision: ${reading.vision.direction}; structure: ${reading.engineStructure}.`,
        evidence: [...reading.vision.evidence, ...reading.validationNotes],
        dataStatus: depth.status === "LIVE" ? "LIVE" : "UNAVAILABLE",
      })),
      supportingEvidence: evidence.map((item) => `${item.label}: ${item.detail}`),
      keyLevels: readings.flatMap((reading) => reading.levels.map((level) => ({
        label: `${reading.timeframe.toUpperCase()} ${level.label}`,
        price: level.price,
        kind: level.kind,
      }))),
      liquidityTargets: analysis.targets.map((target) => ({
        label: target.label, price: target.price, side: verdict === "BULLISH" ? "ABOVE" : "BELOW",
      })),
      entryConditions: analysis.executionPlan,
      entryPrice,
      stopLoss: validSetup ? stop : currentPrice,
      legacyPartialTarget: null,
      takeProfit: validSetup ? targetPrice : currentPrice,
      riskReward,
      confidenceScore: analysis.confidence,
      confidenceThreshold: 65,
      invalidationConditions: [analysis.invalidation, analysis.noTradeReason].filter(Boolean),
      scenarios: [{
        title: validSetup ? `${verdict} setup` : "No-trade assessment",
        bias: verdict === "NO TRADE" ? "NEUTRAL" : verdict,
        probability: analysis.confidence,
        trigger: analysis.executionPlan,
        target: validSetup ? targetPrice.toFixed(2) : "No target",
        invalidation: analysis.invalidation,
      }],
      chartScreenshot: parsed.data.charts.find((chart) => chart.timeframe === "4h")?.imageDataUrl ?? null,
      chartSnapshot: null,
      dataSource: live.source,
      dataStatus: depth.status,
    }).returning({ id: aiAnalyses.id, createdAt: aiAnalyses.createdAt });

    return NextResponse.json({
      analysis, readings, market: "XAUUSD", source: live.source, dataAgeMs: live.data_age_ms,
      orderBookStatus: depth.status, visionUsed: true, generatedAt: new Date().toISOString(),
      savedAnalysisId: saved[0]?.id,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Combined screenshot analysis failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Combined chart analysis failed." }, { status: 500 });
  }
}
