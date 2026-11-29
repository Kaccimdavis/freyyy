import type { StrategyRuleSet } from "@/db/schema";

export interface BuiltInStrategy {
  name: string;
  description: string;
  instrument: string;
  htfTimeframe: string;
  ltfTimeframe: string;
  executionTimeframe: string;
  directionBias: "BOTH";
  indicators: string[];
  rules: StrategyRuleSet;
  confirmationsRequired: number;
  minConfidence: number;
  minRiskReward: number;
  sessionFilters: string[];
  isActive: boolean;
  isTested: boolean;
}

/** Canonical definitions installed into each workspace and exposed to the backtester. */
export const FREYR_BUILT_IN_STRATEGIES: BuiltInStrategy[] = [
  {
    name: "London Sweep & BOS Continuation",
    description: "Trades a raid of Asian/session liquidity followed by a confirmed M15/M5 structure break and a retracement entry.",
    instrument: "XAUUSD", htfTimeframe: "1h", ltfTimeframe: "15m", executionTimeframe: "5m", directionBias: "BOTH",
    indicators: ["Market Structure (BOS/CHoCH)", "Session Liquidity Sweep", "ModFlow Volume Delta", "ATR Stop Buffer"],
    rules: {
      entryConditions: ["London or New York session sweeps the opposing Asian/session high or low", "M15 confirms rejection and decisive BOS/CHoCH close", "Enter the retracement into the originating order block or FVG"],
      exitConditions: ["Use the opposing session liquidity pool as the target", "Reject targets that do not offer the configured minimum R:R"],
      confirmations: ["H1 bias aligns or a clear post-sweep reversal forms", "ModFlow delta confirms the displacement leg", "No blocking high-impact USD release in the protected window"],
      invalidationConditions: ["M15 closes beyond the swept extreme", "Confirmed opposing order-flow shift invalidates the entry premise"],
      logicType: "liquidity_sweep_bos", slAtrMultiple: 1.4, tpRiskMultiple: 2.4, emaFast: 12, emaSlow: 30,
      requireOrderFlow: true, requireLiquiditySweep: true, requireStructureShift: true,
    },
    confirmationsRequired: 3, minConfidence: 70, minRiskReward: 1.8, sessionFilters: ["London", "New York"], isActive: false, isTested: false,
  },
  {
    name: "Session Range Liquidity Reversal",
    description: "Looks for a failed break beyond the Asian or prior-session range, a reclaim back inside, and opposing order-flow confirmation.",
    instrument: "XAUUSD", htfTimeframe: "4h", ltfTimeframe: "15m", executionTimeframe: "5m", directionBias: "BOTH",
    indicators: ["Asian Range High/Low", "Equal Highs/Lows", "ModFlow Delta", "Volume Profile POC"],
    rules: {
      entryConditions: ["Price raids a defined session high or low and fails to accept beyond it", "M5/M15 closes back inside the range with opposing structure shift"],
      exitConditions: ["Target the selected opposing session liquidity pool", "Reject targets that do not offer the configured minimum R:R"],
      confirmations: ["Rejection wick is material relative to the trigger candle", "Delta ceases expanding in the breakout direction", "H1 context does not invalidate the reversal"],
      invalidationConditions: ["Follow-through candle accepts and closes beyond the raided extreme"],
      logicType: "session_range_reversal", slAtrMultiple: 1.35, tpRiskMultiple: 2.1, emaFast: 12, emaSlow: 28,
      requireOrderFlow: true, requireLiquiditySweep: true, requireStructureShift: true,
    },
    confirmationsRequired: 3, minConfidence: 70, minRiskReward: 1.8, sessionFilters: ["Asian", "London"], isActive: false, isTested: false,
  },
  {
    name: "M15 FVG + ModFlow Absorption Pullback",
    description: "Trades a retracement into an M15 fair value gap after displacement, provided ModFlow confirms absorption and the higher-timeframe bias remains aligned.",
    instrument: "XAUUSD", htfTimeframe: "1h", ltfTimeframe: "15m", executionTimeframe: "3m", directionBias: "BOTH",
    indicators: ["M15 Fair Value Gap", "ModFlow Delta Flip", "ModFlow Delta Absorption", "Point of Control", "Break of Structure"],
    rules: {
      entryConditions: ["Strong three-candle displacement creates an FVG after BOS", "Price retraces toward the FVG midpoint without breaking protected structure", "ModFlow absorption confirms rejection inside the imbalance"],
      exitConditions: ["Target the next opposing liquidity pool", "Reject targets that do not offer the configured minimum R:R"],
      confirmations: ["H1 and M15 directional alignment", "Live ModFlow absorption evidence supports the rejection", "M3 micro-CHoCH confirms execution"],
      invalidationConditions: ["Candle body closes beyond the distal FVG boundary", "ModFlow evidence no longer supports the trade premise"],
      logicType: "fvg_absorption_pullback", slAtrMultiple: 1.3, tpRiskMultiple: 2.2, emaFast: 10, emaSlow: 26,
      requireOrderFlow: true, requireLiquiditySweep: false, requireStructureShift: true,
    },
    confirmationsRequired: 3, minConfidence: 70, minRiskReward: 1.8, sessionFilters: ["London", "New York"], isActive: false, isTested: false,
  },
];
