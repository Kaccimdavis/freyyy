import type { StrategyContext, StrategySignal } from "./types";

export const LONDON_SWEEP_BOS = {
  name: "London Sweep & BOS Continuation",
  logicType: "liquidity_sweep_bos" as const,
  description: "Detects a prior-bar liquidity sweep and reclaim followed by a confirming break of structure, with EMA and delta alignment.",
  sessions: ["London", "New York"],
};

export function evaluateLondonSweepBos(x: StrategyContext): StrategySignal | null {
  const { candles, index: i, localHigh, localLow, fastEma: fast, slowEma: slow, deltaNow: dNow } = x;
  const prev = candles[i - 1];
  const recent = candles.slice(i - 10, i - 1);
  if (!prev || recent.length < 5) return null;
  const priorLow = Math.min(...recent.map((c) => c.low));
  const priorHigh = Math.max(...recent.map((c) => c.high));
  const bullSweep = prev.low < priorLow && prev.close > prev.low + (prev.high - prev.low) * 0.45 && candles[i].close > prev.high && dNow > 0;
  const bearSweep = prev.high > priorHigh && prev.close < prev.high - (prev.high - prev.low) * 0.45 && candles[i].close < prev.low && dNow < 0;
  if (bullSweep) return { direction: "BUY", reason: "SSL sweep reclaimed + bullish BOS close" };
  if (bearSweep) return { direction: "SELL", reason: "BSL sweep rejected + bearish BOS close" };
  if (candles[i].close > localHigh && fast > slow && dNow > 0) return { direction: "BUY", reason: "Trend-aligned bullish BOS breakout" };
  if (candles[i].close < localLow && fast < slow && dNow < 0) return { direction: "SELL", reason: "Trend-aligned bearish BOS breakdown" };
  return null;
}
