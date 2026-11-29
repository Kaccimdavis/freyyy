import type { Candle } from "@/lib/market-data";
import type { StrategyRuleSet } from "@/db/schema";

export type BacktestSignal = { dir: "BUY" | "SELL"; reason: string };

export interface StrategyEvaluationContext {
  candles: Candle[];
  index: number;
  atr: number;
  localHigh: number;
  localLow: number;
  fastEma: number;
  slowEma: number;
  deltaNow: number;
  deltaThreeBars: number;
  volumeStrong: boolean;
}

export type BacktestableStrategy = StrategyRuleSet["logicType"];
