import test from "node:test";
import assert from "node:assert/strict";
import { evaluateLondonSweepBos } from "../src/lib/strategies/london-sweep-bos-continuation.ts";
import { evaluateSessionRangeReversal } from "../src/lib/strategies/session-range-liquidity-reversal.ts";
import { evaluateFvgAbsorptionPullback } from "../src/lib/strategies/m15-fvg-modflow-absorption-pullback.ts";
import { FREYR_BACKTEST_STRATEGIES, evaluateDedicatedStrategy } from "../src/lib/strategies/index.ts";

test("the three named strategies are independently registered for backtesting", () => {
  assert.deepEqual(FREYR_BACKTEST_STRATEGIES.map((item) => item.name), [
    "London Sweep & BOS Continuation",
    "Session Range Liquidity Reversal",
    "M15 FVG + ModFlow Absorption Pullback",
  ]);
  assert.ok(evaluateDedicatedStrategy("liquidity_sweep_bos", { candles: [], index: 0, atr: 1, localHigh: 1, localLow: 0, fastEma: 2, slowEma: 1, deltaNow: 1, deltaThreeBars: 1, volumeStrong: true }) === null);
});

test("London Sweep & BOS Continuation recognizes a reclaimed sell-side sweep", () => {
  const candles = Array.from({ length: 12 }, (_, i) => ({ time: i, open: 105, high: 110, low: 100 + i * 0.1, close: 106, volume: 100 }));
  candles[10] = { time: 10, open: 98, high: 110, low: 90, close: 105, volume: 120 };
  candles[11] = { time: 11, open: 105, high: 112, low: 104, close: 111, volume: 130 };
  const result = evaluateLondonSweepBos({ candles, index: 11, atr: 5, localHigh: 109, localLow: 100, fastEma: 108, slowEma: 105, deltaNow: 1, deltaThreeBars: 1, volumeStrong: true });
  assert.equal(result?.dir, "BUY");
});

test("Session Range Liquidity Reversal recognizes a failed low break", () => {
  const candles = Array.from({ length: 4 }, () => ({ time: 1, open: 102, high: 110, low: 99, close: 105, volume: 100 }));
  candles[3] = { time: 4, open: 102, high: 108, low: 99, close: 105, volume: 110 };
  const result = evaluateSessionRangeReversal({ candles, index: 3, atr: 10, localHigh: 120, localLow: 100, fastEma: 110, slowEma: 105, deltaNow: 1, deltaThreeBars: 1, volumeStrong: true });
  assert.equal(result?.dir, "BUY");
});

test("M15 FVG + ModFlow Absorption Pullback requires FVG mitigation and labels the historical proxy", () => {
  const candles = [
    { time: 1, open: 95, high: 100, low: 90, close: 98, volume: 100 },
    { time: 2, open: 100, high: 110, low: 99, close: 108, volume: 120 },
    { time: 3, open: 106, high: 112, low: 105, close: 109, volume: 130 },
    { time: 4, open: 108, high: 112, low: 104, close: 110, volume: 150 },
  ];
  const result = evaluateFvgAbsorptionPullback({ candles, index: 3, atr: 4, localHigh: 112, localLow: 90, fastEma: 110, slowEma: 105, deltaNow: 1, deltaThreeBars: 1, volumeStrong: true });
  assert.equal(result?.dir, "BUY");
  assert.match(result?.reason ?? "", /OHLCV absorption proxy/);
});
