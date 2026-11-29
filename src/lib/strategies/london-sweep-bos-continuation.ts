import type { StrategyEvaluationContext, BacktestSignal } from "./types";

/** Sweep/reclaim followed by a BOS close, or a trend-aligned BOS breakout. */
export function evaluateLondonSweepBos(ctx: StrategyEvaluationContext): BacktestSignal | null {
  const { candles, index: i, localHigh, localLow, fastEma, slowEma, deltaNow } = ctx;
  const previous = candles[i - 1];
  const priorRange = candles.slice(i - 10, i - 1);
  if (!previous || priorRange.length < 5) return null;

  const bullSweep = previous.low < Math.min(...priorRange.map((bar) => bar.low))
    && previous.close > previous.low + (previous.high - previous.low) * 0.45
    && candles[i].close > previous.high && deltaNow > 0;
  const bearSweep = previous.high > Math.max(...priorRange.map((bar) => bar.high))
    && previous.close < previous.high - (previous.high - previous.low) * 0.45
    && candles[i].close < previous.low && deltaNow < 0;
  const bullBos = candles[i].close > localHigh && fastEma > slowEma && deltaNow > 0;
  const bearBos = candles[i].close < localLow && fastEma < slowEma && deltaNow < 0;

  if (bullSweep) return { dir: "BUY", reason: "SSL sweep reclaimed + bullish BOS close" };
  if (bearSweep) return { dir: "SELL", reason: "BSL sweep rejected + bearish BOS close" };
  if (bullBos) return { dir: "BUY", reason: "Trend-aligned bullish BOS breakout" };
  if (bearBos) return { dir: "SELL", reason: "Trend-aligned bearish BOS breakdown" };
  return null;
}
