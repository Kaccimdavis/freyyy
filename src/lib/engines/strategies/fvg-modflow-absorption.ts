import type { StrategyContext, StrategySignal } from "./types";

export const FVG_MODFLOW_ABSORPTION = {
  name: "M15 FVG + ModFlow Absorption Pullback",
  logicType: "fvg_absorption_pullback" as const,
  description: "Requires a three-candle fair-value-gap mitigation plus an aligned wick/relative-volume absorption proxy. OHLCV cannot prove passive limit-order absorption.",
  sessions: ["London", "New York"],
};

export function evaluateFvgModflowAbsorption(x: StrategyContext): StrategySignal | null {
  const { candles, index: i, fastEma: fast, slowEma: slow, volumeStrong } = x;
  const c = candles[i], prev = candles[i - 1], third = candles[i - 3];
  if (!prev || !third) return null;
  const bullFvg = prev.low > third.high && c.low <= prev.low && c.close > c.open && fast > slow;
  const bearFvg = prev.high < third.low && c.high >= prev.high && c.close < c.open && fast < slow;
  const bullAbsorbProxy = fast > slow && c.close > c.open && Math.min(c.open, c.close) - c.low > Math.abs(c.close - c.open) * 1.1 && volumeStrong;
  const bearAbsorbProxy = fast < slow && c.close < c.open && c.high - Math.max(c.open, c.close) > Math.abs(c.close - c.open) * 1.1 && volumeStrong;
  if (bullFvg && bullAbsorbProxy) return { direction: "BUY", reason: "Bullish FVG mitigation + OHLCV absorption proxy" };
  if (bearFvg && bearAbsorbProxy) return { direction: "SELL", reason: "Bearish FVG mitigation + OHLCV absorption proxy" };
  return null;
}
