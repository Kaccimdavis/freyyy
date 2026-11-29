import type { BuiltInStrategyDefinition, StrategyEvaluationContext, StrategySignal } from "./types";

export const sessionRangeLiquidityReversal: BuiltInStrategyDefinition = {
  name: "Session Range Liquidity Reversal",
  description: "Looks for failed breaks beyond the Asian or prior-session range, confirmed by rejection and opposing order-flow exhaustion before a rotation back into the range.",
  instrument: "XAUUSD",
  htfTimeframe: "4h",
  ltfTimeframe: "15m",
  executionTimeframe: "5m",
  directionBias: "BOTH",
  indicators: ["Asian Range High/Low", "Equal Highs/Lows", "ModFlow Delta Exhaustion", "Volume Profile POC"],
  confirmationsRequired: 3,
  minConfidence: 70,
  minRiskReward: 1.8,
  sessionFilters: ["Asian", "London"],
  rules: {
    entryConditions: [
      "Price raids a defined session-range high or low and fails to hold outside the range",
      "The trigger candle closes back inside the range with an opposing rejection wick",
      "M5 confirms the reversal with opposing delta or a change of character",
    ],
    exitConditions: ["Target the range midpoint or opposite range boundary only when at least 1.8R is available"],
    confirmations: ["Rejection wick is at least 40% of the trigger-bar range", "Breakout-direction delta stops expanding", "Price accepts back inside the session range"],
    invalidationConditions: ["A follow-through candle accepts beyond the raided range extreme"],
    logicType: "session_range_reversal",
    slAtrMultiple: 1.35,
    tpRiskMultiple: 2.1,
    emaFast: 12,
    emaSlow: 28,
    requireOrderFlow: true,
    requireLiquiditySweep: true,
    requireStructureShift: true,
  },
};

export function evaluateSessionRangeReversal(context: StrategyEvaluationContext): StrategySignal | null {
  const { atr, localHigh, localLow, current, currentDelta } = context;
  const rangeSpan = localHigh - localLow;
  if (rangeSpan <= atr * 0.8) return null;
  if (current.low <= localLow && current.close > localLow && current.close > current.open && currentDelta > 0) {
    return { dir: "BUY", reason: "Session range low sweep & interior reclaim" };
  }
  if (current.high >= localHigh && current.close < localHigh && current.close < current.open && currentDelta < 0) {
    return { dir: "SELL", reason: "Session range high sweep & interior fade" };
  }
  return null;
}
