import type { StrategyEvaluationContext, BacktestSignal } from "./types";

/** Failed break beyond the recent session range followed by an interior reclaim/fade. */
export function evaluateSessionRangeReversal(ctx: StrategyEvaluationContext): BacktestSignal | null {
  const { candles, index: i, atr, localHigh, localLow, deltaNow } = ctx;
  const current = candles[i];
  const rangeSpan = localHigh - localLow;
  if (rangeSpan <= atr * 0.8) return null;

  if (current.low <= localLow && current.close > localLow && current.close > current.open && deltaNow > 0) {
    return { dir: "BUY", reason: "Session range low sweep & interior reclaim" };
  }
  if (current.high >= localHigh && current.close < localHigh && current.close < current.open && deltaNow < 0) {
    return { dir: "SELL", reason: "Session range high sweep & interior fade" };
  }
  return null;
}
