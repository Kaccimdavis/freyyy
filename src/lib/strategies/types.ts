import type { Candle } from "@/lib/market-data";
import type { StrategyRuleSet } from "@/db/schema";

export interface BuiltInStrategyDefinition {
  name: string;
  description: string;
  instrument: "XAUUSD";
  htfTimeframe: "15m" | "1h" | "4h" | "1d";
  ltfTimeframe: "5m" | "15m" | "1h";
  executionTimeframe: "3m" | "5m" | "15m";
  directionBias: "BOTH" | "BUY_ONLY" | "SELL_ONLY";
  indicators: string[];
  confirmationsRequired: number;
  minConfidence: number;
  minRiskReward: number;
  sessionFilters: string[];
  rules: StrategyRuleSet;
}

export interface StrategyEvaluationContext {
  candles: Candle[];
  index: number;
  atr: number;
  previous1: Candle;
  previous2: Candle;
  current: Candle;
  localHigh: number;
  localLow: number;
  fast: number;
  slow: number;
  currentDelta: number;
  threeBarDelta: number;
  volumeStrong: boolean;
}

export interface StrategySignal {
  dir: "BUY" | "SELL";
  reason: string;
}
