import test from "node:test";
import assert from "node:assert/strict";
import { isOpenSignal, isTargetHit, signalPriceOutcome, nextSignalStatuses, publishingGate, SIGNAL_COOLDOWN_MS, SIGNAL_MIN_CONFIDENCE, SIGNAL_MAX_AGE_MS, meetsMinimumRiskReward, signalDeadline, validSignalLevels } from "../src/lib/signal-policy.ts";
import { hasActualPrint, predictionFor, REACTION_BAR_MS, REACTION_WINDOW_MS, scoreNewsReaction } from "../src/lib/news-rules.ts";

const start = new Date("2026-11-24T10:00:00Z");

test("the deadline is three hours from publication, including after a first target", () => {
  assert.equal(SIGNAL_MAX_AGE_MS, 180 * 60_000);
  assert.equal(signalDeadline(start).toISOString(), "2026-11-24T13:00:00.000Z");
  assert.equal(isOpenSignal("TP1_REACHED"), true);
  assert.deepEqual(nextSignalStatuses("EXPIRED"), []);
  assert.equal(nextSignalStatuses("TP1_REACHED").includes("ACTIVE"), false);
});

test("the cooldown runs from resolution and is exact to the boundary", () => {
  const closed = signalDeadline(start);
  assert.equal(publishingGate(true, start, null, start.getTime() + SIGNAL_COOLDOWN_MS).hasOpen, true);
  assert.equal(publishingGate(false, start, closed, closed.getTime() + SIGNAL_COOLDOWN_MS - 1).remainingMs, 1);
  assert.equal(publishingGate(false, start, closed, closed.getTime() + SIGNAL_COOLDOWN_MS).remainingMs, 0);
  assert.equal(publishingGate(false, null, null).nextAvailableAt, null);
  assert.equal(validSignalLevels("SELL", 3700, 3720, 3660), true);
  assert.equal(validSignalLevels("BUY", 3700, 3720, 3660), false);
});

test("new signals have a single terminal take profit while old checkpoints remain archival", () => {
  const buy = { direction: "BUY", stopLoss: 3680, takeProfit: 3725, status: "ACTIVE" };
  assert.equal(signalPriceOutcome(buy, 3724), null);
  assert.equal(signalPriceOutcome(buy, 3725), "TP_HIT");
  assert.equal(signalPriceOutcome(buy, 3680), "SL_HIT");
  assert.equal(signalPriceOutcome({ ...buy, status: "PENDING" }, 3725), null);
  assert.equal(signalPriceOutcome({ ...buy, legacyPartialTarget: 3710 }, 3710), "TP1_REACHED");
  assert.equal(signalPriceOutcome({ ...buy, legacyPartialTarget: 3710 }, 3750), "TP_HIT");
  assert.equal(signalPriceOutcome({ ...buy, legacyPartialTarget: 3725 }, 3725), "TP_HIT");
  assert.equal(signalPriceOutcome({ direction: "SELL", stopLoss: 3710, takeProfit: 3670, status: "ACTIVE" }, 3670), "TP_HIT");
  assert.ok(nextSignalStatuses("ACTIVE").includes("TP_HIT"));
  assert.ok(!nextSignalStatuses("ACTIVE").includes("TP1_REACHED"));
  assert.ok(isTargetHit("TP2_REACHED"));
  assert.ok(!isOpenSignal("TP_HIT"));
});

const data = { title: "Core PCE Price Index m/m", currency: "USD", impact: "High", category: "Inflation", forecast: "0.3%", previous: "0.2%", actual: "Pending" };
test("only comparable directional inputs qualify for a call", () => {
  assert.equal(predictionFor(data), "SELL");
  assert.equal(predictionFor({ ...data, category: "Rates" }), null);
  assert.equal(predictionFor({ ...data, previous: "—" }), null);
  assert.equal(predictionFor({ ...data, previous: "245K" }), null);
  assert.equal(predictionFor({ ...data, title: "Unemployment Claims", category: "Employment", forecast: "245K", previous: "225K" }), "BUY");
  assert.equal(hasActualPrint(data), false);
  assert.equal(hasActualPrint({ ...data, actual: "0.2%" }), true);
});

test("news outcomes use the completed closes at both boundaries", () => {
  const release = start.getTime();
  const end = release + REACTION_WINDOW_MS;
  const bars = new Map([[release - REACTION_BAR_MS, { close: 3700 }], [end - REACTION_BAR_MS, { close: 3675 }], [end, { close: 3900 }]]);
  assert.equal(scoreNewsReaction(bars, release, "SELL", end - 1), null);
  assert.equal(scoreNewsReaction(bars, release, "SELL", end).outcome, "MATCHED");
  assert.equal(scoreNewsReaction(bars, release, "BUY", end).outcome, "OPPOSITE");
  bars.delete(end - REACTION_BAR_MS);
  assert.equal(scoreNewsReaction(bars, release, "BUY", end), null);
  bars.set(end - REACTION_BAR_MS, { close: 3701 });
  assert.equal(scoreNewsReaction(bars, release, "BUY", end).outcome, "FLAT");
});

import { calculateAdaptiveTakeProfit } from "../src/lib/engines/adaptive-tp.ts";

test("adaptive TP expands with momentum while respecting minimum R and liquidity", () => {
  const weak = calculateAdaptiveTakeProfit({ side: "BUY", entry: 4000, stopLoss: 3990, atr: 10, momentumScore: 30, volatilityPct: 0.25, minRiskReward: 1.5 });
  const strong = calculateAdaptiveTakeProfit({ side: "BUY", entry: 4000, stopLoss: 3990, atr: 10, momentumScore: 90, volatilityPct: 0.25, minRiskReward: 1.5 });
  assert.ok(weak && strong);
  assert.ok(strong.takeProfit > weak.takeProfit);
  assert.ok(weak.riskReward >= 1.5);
  const capped = calculateAdaptiveTakeProfit({ side: "BUY", entry: 4000, stopLoss: 3990, atr: 10, momentumScore: 90, volatilityPct: 0.25, opposingLiquidity: 4020, minRiskReward: 1.5 });
  assert.equal(capped?.takeProfit, 4020);
  assert.equal(capped?.constrainedByLiquidity, true);
});
test("adaptive TP validates direction and supports sell targets", () => {
  const sell = calculateAdaptiveTakeProfit({ side: "SELL", entry: 4000, stopLoss: 4010, atr: 10, momentumScore: 80, volatilityPct: 0.3, minRiskReward: 1.5 });
  assert.ok(sell && sell.takeProfit < 4000);
  assert.equal(calculateAdaptiveTakeProfit({ side: "BUY", entry: 4000, stopLoss: 4010, atr: 10, momentumScore: 80, volatilityPct: 0.3 }), null);
});

import { getWeekendPerformanceSlot, isMarketWeekendClosed } from "../src/lib/market-schedule.ts";
import {
  BUILT_IN_STRATEGIES,
  evaluateLondonSweepBos,
  evaluateSessionRangeReversal,
  evaluateM15FvgAbsorptionPullback,
} from "../src/lib/strategies/index.ts";

test("signal publication uses a 70 percent floor and a ten-minute post-close cooldown", () => {
  assert.equal(SIGNAL_MIN_CONFIDENCE, 70);
  assert.equal(SIGNAL_COOLDOWN_MS, 10 * 60_000);
  const closedAt = new Date("2026-11-24T10:00:00Z");
  assert.equal(publishingGate(false, closedAt, closedAt, closedAt.getTime() + 10 * 60_000 - 1).remainingMs, 1);
  assert.equal(publishingGate(false, closedAt, closedAt, closedAt.getTime() + 10 * 60_000).remainingMs, 0);
});

test("weekend gold market alerts are gated and weekend performance slots are Kampala morning/evening", () => {
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-29T05:02:00Z")), true);
  assert.deepEqual(getWeekendPerformanceSlot(new Date("2026-11-29T05:02:00Z"), "Africa/Kampala"), {
    date: "2026-11-29", label: "Morning",
  });
  assert.deepEqual(getWeekendPerformanceSlot(new Date("2026-11-29T17:02:00Z"), "Africa/Kampala"), {
    date: "2026-11-29", label: "Evening",
  });
  assert.equal(getWeekendPerformanceSlot(new Date("2026-11-29T05:10:00Z"), "Africa/Kampala"), null);
  assert.equal(getWeekendPerformanceSlot(new Date("2026-11-30T05:02:00Z"), "Africa/Kampala"), null);
});

test("the three requested institutional strategies are registered as independent backtest strategies", () => {
  assert.deepEqual(BUILT_IN_STRATEGIES.map((strategy) => strategy.name), [
    "London Sweep & BOS Continuation",
    "Session Range Liquidity Reversal",
    "M15 FVG + ModFlow Absorption Pullback",
  ]);
  assert.deepEqual(BUILT_IN_STRATEGIES.map((strategy) => strategy.rules.logicType), [
    "liquidity_sweep_bos", "session_range_reversal", "fvg_absorption_pullback",
  ]);
});

test("London sweep and BOS strategy detects a reclaimed sell-side sweep", () => {
  const candles = Array.from({ length: 12 }, (_, i) => ({
    time: i * 60_000, open: 92, high: 96, low: 90 + (i % 2), close: 93, volume: 100,
  }));
  candles[10] = { time: 600_000, open: 94, high: 95, low: 89, close: 93, volume: 150 };
  candles[11] = { time: 660_000, open: 93, high: 97, low: 92, close: 96, volume: 140 };
  assert.equal(evaluateLondonSweepBos({
    candles, index: 11, atr: 2, previous1: candles[10], previous2: candles[9], current: candles[11],
    localHigh: 95, localLow: 88, fast: 94, slow: 92, currentDelta: 1, threeBarDelta: 2, volumeStrong: true,
  })?.dir, "BUY");
});

test("session range reversal detects a failed low break back into the range", () => {
  const bar = { time: 1, open: 93, high: 98, low: 89, close: 96, volume: 200 };
  assert.equal(evaluateSessionRangeReversal({
    candles: [bar], index: 0, atr: 5, previous1: bar, previous2: bar, current: bar,
    localHigh: 120, localLow: 90, fast: 95, slow: 94, currentDelta: 1, threeBarDelta: 1, volumeStrong: true,
  })?.dir, "BUY");
});

test("FVG absorption strategy labels historical wick/volume confirmation as a proxy", () => {
  const candles = Array.from({ length: 20 }, (_, i) => ({
    time: i * 60_000, open: 101, high: 103, low: 99, close: 102, volume: 100,
  }));
  candles[16] = { time: 960_000, open: 101, high: 106, low: 100, close: 105, volume: 110 };
  candles[17] = { time: 1_020_000, open: 105, high: 110, low: 104, close: 109, volume: 120 };
  candles[18] = { time: 1_080_000, open: 106, high: 109, low: 102, close: 108, volume: 180 };
  assert.equal(evaluateM15FvgAbsorptionPullback({
    candles, index: 18, atr: 3, previous1: candles[17], previous2: candles[16], current: candles[18],
    localHigh: 110, localLow: 100, fast: 108, slow: 105, currentDelta: 1, threeBarDelta: 3, volumeStrong: true,
  })?.dir, "BUY");
});

test("the 1.8R default is inclusive and rejects lower or invalid reward ratios", () => {
  assert.equal(meetsMinimumRiskReward(1.8, 1.8), true);
  assert.equal(meetsMinimumRiskReward(1.79, 1.8), false);
  assert.equal(meetsMinimumRiskReward(Number.NaN, 1.8), false);
});
