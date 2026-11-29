import type { BuiltInStrategyDefinition, StrategyEvaluationContext, StrategySignal } from "./types";

export const londonSweepBosContinuation: BuiltInStrategyDefinition = {
  name: "London Sweep & BOS Continuation",
  description: "Trades London or New York raids of Asian-session liquidity, confirmed by M15 structure and an M5 continuation break with aligned order-flow delta.",
  instrument: "XAUUSD",
  htfTimeframe: "1h",
  ltfTimeframe: "15m",
  executionTimeframe: "5m",
  directionBias: "BOTH",
  indicators: ["Market Structure (BOS/CHoCH)", "Session Liquidity Sweep", "ModFlow Volume Delta", "ATR Stop Buffer"],
  confirmationsRequired: 3,
  minConfidence: 70,
  minRiskReward: 1.8,
  sessionFilters: ["London", "New York"],
  rules: {
    entryConditions: [
      "London or New York expansion raids the opposing Asian-session high or low and rejects beyond the level",
      "M15 confirms rejection and a decisive BOS or CHoCH close",
      "M5 enters on a pullback into the originating order block or fair value gap with aligned delta",
    ],
    exitConditions: ["Use the opposing session liquidity pool as the target, provided the path offers at least 1.8R"],
    confirmations: ["H1 directional bias or a clear post-sweep reversal", "ModFlow delta agrees with the displacement leg", "No blocking high-impact USD release in the protected window"],
    invalidationConditions: ["M15 closes beyond the swept extreme", "Opposing order-flow shift invalidates the continuation premise"],
    logicType: "liquidity_sweep_bos",
    slAtrMultiple: 1.4,
    tpRiskMultiple: 2.4,
    emaFast: 12,
    emaSlow: 30,
    requireOrderFlow: true,
    requireLiquiditySweep: true,
    requireStructureShift: true,
  },
};

export function evaluateLondonSweepBos(context: StrategyEvaluationContext): StrategySignal | null {
  const { candles, index, previous1, current, localHigh, localLow, fast, slow, currentDelta } = context;
  const priorLows = candles.slice(index - 10, index - 1).map((bar) => bar.low);
  const priorHighs = candles.slice(index - 10, index - 1).map((bar) => bar.high);
  const bullSweep = previous1.low < Math.min(...priorLows)
    && previous1.close > previous1.low + (previous1.high - previous1.low) * 0.45
    && current.close > previous1.high && currentDelta > 0;
  const bearSweep = previous1.high > Math.max(...priorHighs)
    && previous1.close < previous1.high - (previous1.high - previous1.low) * 0.45
    && current.close < previous1.low && currentDelta < 0;
  const bullBos = current.close > localHigh && fast > slow && currentDelta > 0;
  const bearBos = current.close < localLow && fast < slow && currentDelta < 0;

  if (bullSweep) return { dir: "BUY", reason: "SSL sweep reclaimed + bullish BOS close" };
  if (bearSweep) return { dir: "SELL", reason: "BSL sweep rejected + bearish BOS close" };
  if (bullBos) return { dir: "BUY", reason: "Trend-aligned bullish BOS breakout" };
  if (bearBos) return { dir: "SELL", reason: "Trend-aligned bearish BOS breakdown" };
  return null;
}
