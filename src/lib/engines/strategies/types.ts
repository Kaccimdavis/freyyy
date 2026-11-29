import type { Candle } from "@/lib/market-data";

export interface StrategyContext {
  candles: Candle[];
  index: number;
  localHigh: number;
  localLow: number;
  fastEma: number;
  slowEma: number;
  deltaNow: number;
  delta3: number;
  volumeStrong: boolean;
}
export interface StrategySignal { direction: "BUY" | "SELL"; reason: string; }
