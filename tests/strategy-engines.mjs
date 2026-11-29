import test from "node:test";
import assert from "node:assert/strict";
import { evaluateLondonSweepBos } from "../src/lib/engines/strategies/london-sweep-bos.ts";
import { evaluateSessionRangeReversal } from "../src/lib/engines/strategies/session-range-reversal.ts";
import { evaluateFvgModflowAbsorption } from "../src/lib/engines/strategies/fvg-modflow-absorption.ts";

const bar = (open, high, low, close, volume = 100) => ({ time: 1, open, high, low, close, volume });

test("London sweep and BOS detects reclaimed sell-side liquidity with bullish confirmation", () => {
  const candles = Array.from({ length: 11 }, () => bar(105, 110, 100, 105));
  candles[10] = bar(100, 110, 99, 105);
  candles.push(bar(106, 112, 105, 111));
  const result = evaluateLondonSweepBos({
    candles, index: 11, localHigh: 110, localLow: 100,
    fastEma: 106, slowEma: 105, deltaNow: 10, delta3: 20, volumeStrong: true,
  });
  assert.equal(result?.direction, "BUY");
});

test("session range reversal detects a low sweep and reclaim", () => {
  const candles = [bar(104, 108, 102, 105), bar(103, 110, 100, 104), bar(101, 106, 99, 103)];
  const result = evaluateSessionRangeReversal({
    candles, index: 2, localHigh: 110, localLow: 100,
    fastEma: 105, slowEma: 104, deltaNow: 20, delta3: 30, volumeStrong: true,
  }, 5);
  assert.equal(result?.direction, "BUY");
});

test("FVG absorption strategy requires both a gap mitigation and volume/wick proxy", () => {
  const candles = [
    bar(99, 100, 98, 99),
    bar(100, 103, 99, 102),
    bar(102, 104, 102, 103),
    bar(101.5, 103, 100, 102.5, 200),
  ];
  const context = {
    candles, index: 3, localHigh: 104, localLow: 98,
    fastEma: 102, slowEma: 101, deltaNow: 10, delta3: 20, volumeStrong: true,
  };
  assert.equal(evaluateFvgModflowAbsorption(context)?.direction, "BUY");
  assert.equal(evaluateFvgModflowAbsorption({ ...context, volumeStrong: false }), null);
});
