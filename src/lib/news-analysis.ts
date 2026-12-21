import type { Candle, EconomicEvent } from "@/lib/market-data";
import { fetchModFlowAnalysisMarketData, fetchModFlowSignals } from "@/lib/modflow-client";
import { macroDirectionFor } from "@/lib/news-rules";

export type NewsDirection = "BUY" | "SELL" | "NO_CALL";
export type NewsCheckpoint = "3H" | "2H" | "1H";

export interface NewsAnalysisEvidence {
  direction: NewsDirection;
  score: number;
  checkpoint: NewsCheckpoint;
  releaseAt: number;
  evaluatedAt: number;
  macro: { direction: "BUY" | "SELL" | null; explanation: string; consensus: string; previous: string };
  fed: { direction: "BUY" | "SELL" | null; explanation: string; source: string };
  market: {
    source: string;
    h1: string;
    m15: string;
    m5: string;
    liquidity: string;
    orderBlocks: string;
    fairValueGaps: string;
    positioning: string;
    volatility: string;
  };
  modflow: { confirmed: boolean; direction: "BUY" | "SELL" | null; score: number | null; explanation: string };
  reasons: string[];
  dataStatus: "LIVE" | "DEGRADED" | "UNAVAILABLE";
}

async function fetchFedProxy(): Promise<{ direction: "BUY" | "SELL" | null; explanation: string; source: string }> {
  try {
    // FRED's public 2-year Treasury yield is used only as a transparent policy-expectations proxy.
    // It is not a substitute for CME FedWatch probabilities or Fed funds futures.
    const response = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2", {
      cache: "no-store",
      signal: AbortSignal.timeout(6500),
      headers: { accept: "text/csv" },
    });
    if (!response.ok) throw new Error(`FRED HTTP ${response.status}`);
    const rows = (await response.text()).trim().split(/\r?\n/).slice(1)
      .map((line) => line.split(",").at(-1)?.trim() ?? "")
      .filter((value) => value && value !== "." && Number.isFinite(Number(value)))
      .map(Number);
    if (rows.length < 6) throw new Error("Insufficient 2-year yield observations");
    const change = rows.at(-1)! - rows.at(-6)!;
    if (Math.abs(change) < 0.025) {
      return { direction: null, explanation: "The 2-year Treasury yield proxy is broadly unchanged over the latest five observations.", source: "FRED DGS2 · proxy only" };
    }
    return {
      direction: change > 0 ? "SELL" : "BUY",
      explanation: `The 2-year Treasury yield proxy has ${change > 0 ? "risen" : "fallen"} ${Math.abs(change).toFixed(3)} percentage points over the latest five observations; this suggests firmer/softer rate expectations, but is not a direct FedWatch probability.`,
      source: "FRED DGS2 · proxy only",
    };
  } catch (error) {
    return { direction: null, explanation: error instanceof Error ? error.message : "Fed expectations proxy unavailable.", source: "UNAVAILABLE" };
  }
}

type SharedInputs = {
  fed: Awaited<ReturnType<typeof fetchFedProxy>>;
  modflow: Awaited<ReturnType<typeof fetchModFlowSignals>> | null;
  flowMarket: Awaited<ReturnType<typeof fetchModFlowAnalysisMarketData>> | null;
};

const MINUTE_MS = 60_000;

/** Build only complete UTC-aligned bars from ModFlow's closed one-minute candles. */
export function aggregateModFlowCandles(
  source: Awaited<ReturnType<typeof fetchModFlowAnalysisMarketData>>["candles"],
  minutes: number,
): Candle[] {
  const width = minutes * MINUTE_MS;
  const buckets = new Map<number, typeof source>();
  for (const candle of source) {
    const start = Math.floor(candle.timestamp_ms / width) * width;
    const rows = buckets.get(start) ?? [];
    rows.push(candle);
    buckets.set(start, rows);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([time, rows]) => {
      const ordered = [...rows].sort((a, b) => a.timestamp_ms - b.timestamp_ms);
      if (ordered.length !== minutes) return [];
      if (ordered.some((row, index) => row.timestamp_ms !== time + index * MINUTE_MS)) return [];
      const first = ordered[0];
      const last = ordered.at(-1)!;
      return [{
        time,
        open: first.open,
        high: Math.max(...ordered.map((row) => row.high)),
        low: Math.min(...ordered.map((row) => row.low)),
        close: last.close,
        volume: ordered.reduce((sum, row) => sum + row.volume, 0),
        buyVolume: ordered.reduce((sum, row) => sum + row.buy_volume, 0),
        sellVolume: ordered.reduce((sum, row) => sum + row.sell_volume, 0),
      }];
    });
}
let sharedInputsAt = 0;
let sharedInputsPromise: Promise<SharedInputs> | null = null;

function loadSharedInputs(): Promise<SharedInputs> {
  if (sharedInputsPromise && Date.now() - sharedInputsAt < 45_000) return sharedInputsPromise;
  sharedInputsAt = Date.now();
  sharedInputsPromise = Promise.all([
    fetchFedProxy(),
    fetchModFlowSignals().catch((error) => { console.error("ModFlow signal confirmation unavailable:", error); return null; }),
    fetchModFlowAnalysisMarketData().catch((error) => { console.error("ModFlow market-data confirmation unavailable:", error); return null; }),
  ]).then(([fed, modflow, flowMarket]) => ({ fed, modflow, flowMarket }));
  return sharedInputsPromise;
}

function bias(candles: Candle[]): "BUY" | "SELL" | null {
  if (candles.length < 6) return null;
  const recent = candles.slice(-3);
  const prior = candles.slice(-6, -3);
  const recentClose = recent.reduce((sum, c) => sum + c.close, 0) / 3;
  const priorClose = prior.reduce((sum, c) => sum + c.close, 0) / 3;
  const recentHigh = Math.max(...recent.map((c) => c.high));
  const priorHigh = Math.max(...prior.map((c) => c.high));
  const recentLow = Math.min(...recent.map((c) => c.low));
  const priorLow = Math.min(...prior.map((c) => c.low));
  if (recentClose > priorClose && recentHigh > priorHigh && recentLow > priorLow) return "BUY";
  if (recentClose < priorClose && recentHigh < priorHigh && recentLow < priorLow) return "SELL";
  return null;
}

function momentum(candles: Candle[]): "BUY" | "SELL" | null {
  if (candles.length < 15) return null;
  const last = candles.at(-1)!;
  const ranges = candles.slice(-15, -1).map((c) => c.high - c.low);
  const atr = ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
  const body = Math.abs(last.close - last.open);
  if (atr <= 0 || body < atr * 0.8) return null;
  return last.close > last.open ? "BUY" : last.close < last.open ? "SELL" : null;
}

function liquiditySweep(candles: Candle[]): "BUY" | "SELL" | null {
  if (candles.length < 10) return null;
  const last = candles.at(-1)!;
  const prior = candles.slice(-9, -1);
  const high = Math.max(...prior.map((c) => c.high));
  const low = Math.min(...prior.map((c) => c.low));
  if (last.low < low && last.close > low) return "BUY";
  if (last.high > high && last.close < high) return "SELL";
  return null;
}

function orderBlock(candles: Candle[]): "BUY" | "SELL" | null {
  if (candles.length < 4) return null;
  const impulse = candles.at(-1)!;
  const prior = candles.at(-2)!;
  const avgRange = candles.slice(-12, -1).reduce((sum, c) => sum + c.high - c.low, 0) / Math.min(11, candles.length - 1);
  if (impulse.close > impulse.open && impulse.close - impulse.open > avgRange * 0.8 && prior.close < prior.open) return "BUY";
  if (impulse.close < impulse.open && impulse.open - impulse.close > avgRange * 0.8 && prior.close > prior.open) return "SELL";
  return null;
}

function fairValueGap(candles: Candle[]): "BUY" | "SELL" | null {
  if (candles.length < 3) return null;
  const a = candles.at(-3)!;
  const c = candles.at(-1)!;
  if (c.low > a.high) return "BUY";
  if (c.high < a.low) return "SELL";
  return null;
}

function sumBook(levels: Array<{ price: number; quantity: number }>) {
  return levels.reduce((sum, level) => sum + Math.max(0, level.quantity), 0);
}

export async function analyseNewsCheckpoint(event: EconomicEvent, checkpoint: NewsCheckpoint): Promise<NewsAnalysisEvidence> {
  const evaluatedAt = Date.now();
  const macro = macroDirectionFor(event);
  const { fed, modflow, flowMarket } = await loadSharedInputs();
  // All chart timeframes now come from the same live Gold feed as ModFlow, not a
  // separate PAXG proxy. Incomplete minute buckets are discarded before analysis.
  const minuteCandles = flowMarket?.candles ?? [];
  const h1Candles = aggregateModFlowCandles(minuteCandles, 60);
  const m15Candles = aggregateModFlowCandles(minuteCandles, 15);
  const m5Candles = aggregateModFlowCandles(minuteCandles, 5);

  const h1Bias = bias(h1Candles);
  const m15Bias = bias(m15Candles);
  const m5Momentum = momentum(m5Candles);
  const sweep = liquiditySweep(m5Candles);
  const ob = orderBlock(m5Candles);
  const fvg = fairValueGap(m5Candles);

  const modflowEvents = modflow ? [...modflow.signals, ...modflow.pending_events]
    .filter((item) => item.symbol === "XAUUSDT" && Date.now() - item.timestamp_ms >= 0 && Date.now() - item.timestamp_ms <= 180_000)
    .sort((a, b) => b.timestamp_ms - a.timestamp_ms) : [];
  const matchingFlow = modflowEvents.find((item) => item.direction === (macro.direction === "BUY" ? "buy" : "sell") && item.composite_score >= 80);
  const flowDirection = matchingFlow ? (matchingFlow.direction === "buy" ? "BUY" : "SELL") : null;

  const recentFlow = flowMarket?.candles.slice(-20) ?? [];
  const buyVolume = recentFlow.reduce((sum, c) => sum + c.buy_volume, 0);
  const sellVolume = recentFlow.reduce((sum, c) => sum + c.sell_volume, 0);
  const deltaDirection = buyVolume > sellVolume ? "BUY" : buyVolume < sellVolume ? "SELL" : null;
  const book = flowMarket?.orderbook ?? null;
  const bidSize = book ? sumBook(book.bids) : 0;
  const askSize = book ? sumBook(book.asks) : 0;
  const bookDirection = book && bidSize + askSize > 0 ? (bidSize > askSize ? "BUY" : bidSize < askSize ? "SELL" : null) : null;
  const modflowConfirmed = Boolean(matchingFlow && deltaDirection === flowDirection && book && bookDirection === flowDirection);

  const scoreParts = [
    [macro.direction, 20],
    [fed.direction, 10],
    [h1Bias, 15],
    [m15Bias, 15],
    [m5Momentum, 10],
    [sweep, 10],
    [ob, 5],
    [fvg, 5],
    [modflowConfirmed ? flowDirection : null, 10],
  ] as const;
  const score = macro.direction
    ? Math.min(100, scoreParts.reduce((sum, [direction, points]) => sum + (direction === macro.direction ? points : 0), 0))
    : 0;

  const requiredData = Boolean(flowMarket && flowMarket.data_age_ms >= 0 && flowMarket.data_age_ms <= 180_000 && h1Candles.length >= 15 && m15Candles.length >= 15 && m5Candles.length >= 15);
  const fedAligned = fed.direction === macro.direction;
  const marketAligned = h1Bias === macro.direction && m15Bias === macro.direction && m5Momentum === macro.direction;
  const modflowAligned = modflowConfirmed && flowDirection === macro.direction;
  const qualified = Boolean(macro.direction && requiredData && fedAligned && marketAligned && modflowAligned && score >= 80);
  const reasons = [
    macro.explanation,
    fed.explanation,
    `H1 structure: ${h1Bias ?? "NEUTRAL"}.`,
    `M15 structure: ${m15Bias ?? "NEUTRAL"}.`,
    `M5 displacement: ${m5Momentum ?? "NOT CONFIRMED"}.`,
    `Liquidity sweep: ${sweep ?? "NOT DETECTED"}.`,
    `Order block: ${ob ?? "NOT CONFIRMED"}; FVG: ${fvg ?? "NOT CONFIRMED"}.`,
    `ModFlow: ${modflowConfirmed ? `confirmed ${flowDirection} (score ${matchingFlow?.composite_score})` : "no independent directional confirmation"}.`,
  ];

  const dataStatus = !requiredData || !modflow || !flowMarket ? "UNAVAILABLE" : !modflowConfirmed || !flowMarket.orderbook ? "DEGRADED" : "LIVE";
  const recentRanges = m5Candles.slice(-14).map((candle) => candle.high - candle.low);
  const averageRange = recentRanges.length ? recentRanges.reduce((sum, range) => sum + range, 0) / recentRanges.length : 0;
  const latestRangeRatio = averageRange > 0 ? (recentRanges.at(-1) ?? 0) / averageRange : null;
  const volatilityText = latestRangeRatio === null ? "UNAVAILABLE" : latestRangeRatio >= 1.8 ? `EXPANDED · ${latestRangeRatio.toFixed(2)}× recent average` : latestRangeRatio <= 0.6 ? `COMPRESSED · ${latestRangeRatio.toFixed(2)}× recent average` : `NORMAL · ${latestRangeRatio.toFixed(2)}× recent average`;
  const positioningText = !book ? "L2 depth unavailable; open interest/COT positioning not supplied." : bidSize > 0 && askSize > 0 ? `L2 bid/ask depth ratio ${(bidSize / askSize).toFixed(2)}; this is venue positioning, not global open interest or COT.` : "L2 depth unavailable; open interest/COT positioning not supplied.";
  return {
    direction: qualified ? macro.direction! : "NO_CALL",
    score,
    checkpoint,
    releaseAt: event.timestamp,
    evaluatedAt,
    macro: { direction: macro.direction, explanation: macro.explanation, consensus: event.forecast, previous: event.previous },
    fed,
    market: {
      source: flowMarket ? `${flowMarket.source} · ${flowMarket.provider_symbol}` : "UNAVAILABLE",
      h1: h1Bias ?? "NEUTRAL",
      m15: m15Bias ?? "NEUTRAL",
      m5: m5Momentum ?? "NO DISPLACEMENT",
      liquidity: sweep ?? "NO SWEEP",
      orderBlocks: ob ?? "NO CONFIRMATION",
      fairValueGaps: fvg ?? "NO CONFIRMATION",
      positioning: positioningText,
      volatility: volatilityText,
    },
    modflow: {
      confirmed: modflowConfirmed,
      direction: flowDirection,
      score: matchingFlow?.composite_score ?? null,
      explanation: modflowConfirmed ? "Fresh ModFlow signal, aggressor delta and available order-book pressure agree." : !modflow || !flowMarket ? "ModFlow service or its fresh market-data snapshot is unavailable; the prediction is blocked." : "Independent ModFlow evidence did not confirm the macro direction.",
    },
    reasons,
    dataStatus,
  };
}
