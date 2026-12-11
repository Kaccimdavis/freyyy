import test from "node:test";
import assert from "node:assert/strict";
import { calculateSessionVwap, detectVwapSetup } from "../src/lib/engines/vwap.ts";

const now = Date.now();
const bands = { value: 100, upper1: 101, lower1: 99, upper2: 102, lower2: 98, sessionStart: Math.floor(now / 86_400_000) * 86_400_000, samples: 20 };

test("session VWAP uses volume-weighted typical price and standard-deviation bands", () => {
  const candles = Array.from({ length: 12 }, (_, i) => ({
    time: now - (11 - i) * 60_000, open: 99, high: 100.5 + (i % 3) * 0.5, low: 98, close: 99.5 + (i % 4) * 0.25,
    volume: 10, buyVolume: 6, sellVolume: 4,
  }));
  const result = calculateSessionVwap(candles, now);
  assert.ok(result);
  assert.equal(result.samples, 12);
  assert.ok(result.value > 99 && result.value < 100);
  assert.ok(result.upper1 > result.value);
  assert.ok(result.lower1 < result.value);
});

test("VWAP lower-band rejection is confirmed only after bullish rejection candle closes", () => {
  const candles = [
    { time: 1, open: 100, high: 100.5, low: 99.5, close: 100, volume: 10 },
    { time: 2, open: 100, high: 100.2, low: 99.2, close: 99.4, volume: 10 },
    { time: 3, open: 99.4, high: 99.7, low: 98.8, close: 99.2, volume: 10 },
    { time: 4, open: 99.1, high: 99.8, low: 98.7, close: 99.6, volume: 10 },
  ];
  const result = detectVwapSetup(candles, bands);
  assert.equal(result.signal, "LOWER_BAND_REJECTION_BUY");
  assert.equal(result.direction, "BUY");
  assert.equal(result.confirmed, true);
});

test("VWAP setup fails closed without enough completed candles", () => {
  const result = detectVwapSetup([], bands);
  assert.equal(result.signal, "NO_SETUP");
  assert.equal(result.confirmed, false);
});
