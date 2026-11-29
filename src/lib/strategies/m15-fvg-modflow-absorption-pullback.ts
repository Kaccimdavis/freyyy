import type { StrategyEvaluationContext, BacktestSignal } from "./types";

/**
 * FVG mitigation with an OHLCV absorption proxy. Historical candles cannot prove
 * passive limit-order absorption; live ModFlow order-flow validation remains separate.
 */
export function evaluateFvgAbsorptionPullback(ctx: StrategyEvaluationContext): BacktestSignal | null {
  const { candles, index: i, fastEma, slowEma, volumeStrong } = ctx;
  const current = candles[i];
  const twoBack = candles[i - 3];
  const previous = candles[i - 1];
  if (!twoBack || !previous) return null;

  const bullFvg = previous.low > twoBack.high && current.low <= previous.low
    && current.close > current.open && fastEma > slowEma;
  const bearFvg = previous.high < twoBack.low && current.high >= previous.high
    && current.close < current.open && fastEma < slowEma;
  const bullAbsorptionProxy = fastEma > slowEma && current.close > current.open
    && Math.min(current.open, current.close) - current.low > Math.abs(current.close - current.open) * 1.1
    && volumeStrong;
  const bearAbsorptionProxy = fastEma < slowEma && current.close < current.open
    && current.high - Math.max(current.open, current.close) > Math.abs(current.close - current.open) * 1.1
    && volumeStrong;

  if (bullFvg && bullAbsorptionProxy) return { dir: "BUY", reason: "Bullish FVG mitigation + OHLCV absorption proxy" };
  if (bearFvg && bearAbsorptionProxy) return { dir: "SELL", reason: "Bearish FVG mitigation + OHLCV absorption proxy" };
  return null;
}
