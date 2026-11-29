import type { StrategyContext, StrategySignal } from "./types";

export const SESSION_RANGE_REVERSAL = {
  name: "Session Range Liquidity Reversal",
  logicType: "session_range_reversal" as const,
  description: "Trades a sweep beyond the recent session range that closes back inside with opposing candle momentum and delta confirmation.",
  sessions: ["London", "New York"],
};

export function evaluateSessionRangeReversal(x: StrategyContext, atr: number): StrategySignal | null {
  const { candles, index: i, localHigh, localLow, deltaNow } = x;
  const c = candles[i];
  if (localHigh - localLow <= atr * 0.8) return null;
  if (c.low <= localLow && c.close > localLow && c.close > c.open && deltaNow > 0) return { direction: "BUY", reason: "Session range low sweep & interior reclaim" };
  if (c.high >= localHigh && c.close < localHigh && c.close < c.open && deltaNow < 0) return { direction: "SELL", reason: "Session range high sweep & interior fade" };
  return null;
}
