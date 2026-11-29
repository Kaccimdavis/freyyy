import type { StrategyRuleSet } from "@/db/schema";
import type { StrategyEvaluationContext, BacktestSignal } from "./types";
import { evaluateLondonSweepBos } from "./london-sweep-bos-continuation";
import { evaluateSessionRangeReversal } from "./session-range-liquidity-reversal";
import { evaluateFvgAbsorptionPullback } from "./m15-fvg-modflow-absorption-pullback";

export const FREYR_BACKTEST_STRATEGIES = [
  { name: "London Sweep & BOS Continuation", logicType: "liquidity_sweep_bos" },
  { name: "Session Range Liquidity Reversal", logicType: "session_range_reversal" },
  { name: "M15 FVG + ModFlow Absorption Pullback", logicType: "fvg_absorption_pullback" },
] as const;

export function evaluateDedicatedStrategy(
  logicType: StrategyRuleSet["logicType"],
  context: StrategyEvaluationContext
): BacktestSignal | null {
  switch (logicType) {
    case "liquidity_sweep_bos": return evaluateLondonSweepBos(context);
    case "session_range_reversal": return evaluateSessionRangeReversal(context);
    case "fvg_absorption_pullback": return evaluateFvgAbsorptionPullback(context);
    default: return null;
  }
}
