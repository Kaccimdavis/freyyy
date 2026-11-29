import type { BuiltInStrategyDefinition, StrategyEvaluationContext, StrategySignal } from "./types";

export const m15FvgModflowAbsorptionPullback: BuiltInStrategyDefinition = {
  name: "M15 FVG + ModFlow Absorption Pullback",
  description: "Trades a retracement into a three-candle fair-value gap after displacement, requiring a directional rejection and elevated relative volume as an OHLCV absorption proxy.",
  instrument: "XAUUSD",
  htfTimeframe: "1h",
  ltfTimeframe: "15m",
  executionTimeframe: "3m",
  directionBias: "BOTH",
  indicators: ["Fair Value Gaps", "ModFlow Absorption", "Point of Control", "Break of Structure"],
  confirmationsRequired: 3,
  minConfidence: 70,
  minRiskReward: 1.8,
  sessionFilters: ["London", "New York"],
  rules: {
    entryConditions: [
      "A three-candle displacement creates a clean FVG after a structure break",
      "Price retraces into the FVG and rejects without violating the protected swing",
      "ModFlow confirms directional flow; historical OHLCV absorption is treated as a proxy, not proof of passive orders",
    ],
    exitConditions: ["Target the opposing liquidity pool when the available path offers at least 1.8R"],
    confirmations: ["H1 and M15 structure agree", "Relative volume is elevated and the rejection wick is present", "M3 micro-structure confirms the entry"],
    invalidationConditions: ["A candle body closes beyond the distal FVG boundary or protected swing"],
    logicType: "fvg_absorption_pullback",
    slAtrMultiple: 1.3,
    tpRiskMultiple: 2.2,
    emaFast: 10,
    emaSlow: 26,
    requireOrderFlow: true,
    requireLiquiditySweep: false,
    requireStructureShift: true,
  },
};

export function evaluateM15FvgAbsorptionPullback(context: StrategyEvaluationContext): StrategySignal | null {
  const { candles, index, previous1, current, fast, slow, volumeStrong } = context;
  if (index < 3) return null;
  const twoBack = candles[index - 3];
  const bullFvg = previous1.low > twoBack.high && current.low <= previous1.low && current.close > current.open && fast > slow;
  const bearFvg = previous1.high < twoBack.low && current.high >= previous1.high && current.close < current.open && fast < slow;
  // OHLCV cannot prove passive limit-order absorption; wick + relative volume is only a proxy.
  const bullAbsorptionProxy = fast > slow && current.close > current.open
    && Math.min(current.open, current.close) - current.low > Math.abs(current.close - current.open) * 1.1 && volumeStrong;
  const bearAbsorptionProxy = fast < slow && current.close < current.open
    && current.high - Math.max(current.open, current.close) > Math.abs(current.close - current.open) * 1.1 && volumeStrong;
  if (bullFvg && bullAbsorptionProxy) return { dir: "BUY", reason: "Bullish FVG mitigation + OHLCV absorption proxy" };
  if (bearFvg && bearAbsorptionProxy) return { dir: "SELL", reason: "Bearish FVG mitigation + OHLCV absorption proxy" };
  return null;
}
