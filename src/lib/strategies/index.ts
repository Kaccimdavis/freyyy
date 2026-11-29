import { londonSweepBosContinuation } from "./london-sweep-bos-continuation";
import { sessionRangeLiquidityReversal } from "./session-range-liquidity-reversal";
import { m15FvgModflowAbsorptionPullback } from "./m15-fvg-modflow-absorption-pullback";

export { londonSweepBosContinuation, sessionRangeLiquidityReversal, m15FvgModflowAbsorptionPullback };
export { evaluateLondonSweepBos } from "./london-sweep-bos-continuation";
export { evaluateSessionRangeReversal } from "./session-range-liquidity-reversal";
export { evaluateM15FvgAbsorptionPullback } from "./m15-fvg-modflow-absorption-pullback";
export type { BuiltInStrategyDefinition, StrategyEvaluationContext, StrategySignal } from "./types";

export const BUILT_IN_STRATEGIES = [
  londonSweepBosContinuation,
  sessionRangeLiquidityReversal,
  m15FvgModflowAbsorptionPullback,
] as const;
