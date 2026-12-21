import test from "node:test";
import assert from "node:assert/strict";
import { isOpenSignal, isTargetHit, statusLabel, shouldFailModFlowScan, shouldReapStaleScanLock } from "../src/lib/signal-policy.ts";
import { hasActualPrint, macroDirectionFor, predictionFor, REACTION_BAR_MS, REACTION_WINDOW_MS, sameNewsMarketSource, scoreNewsReaction } from "../src/lib/news-rules.ts";
import { getWeekendPerformanceSlot } from "../src/lib/market-schedule.ts";

const start = new Date("2026-11-24T10:00:00Z");

test("Freyr displays ModFlow-owned signal states without local lifecycle transitions", () => {
  assert.equal(isOpenSignal("PENDING"), true);
  assert.equal(isOpenSignal("ACTIVE"), true);
  assert.equal(isOpenSignal("CLOSED"), false);
  assert.equal(isOpenSignal("TP_HIT"), false);
  assert.equal(isTargetHit("TP_HIT"), true);
  assert.equal(isTargetHit("TP2_REACHED"), true);
  assert.equal(statusLabel.CLOSED, "Closed by ModFlow");
});

test("push delivery failures do not fail an already-persisted ModFlow signal scan", () => {
  assert.equal(shouldFailModFlowScan({}), false);
  assert.equal(shouldFailModFlowScan({ PUSH_DELIVERY_FAILED: 3 }), false);
  assert.equal(shouldFailModFlowScan({ USER_DELIVERY_ERROR: 1 }), true);
});

test("only scan locks older than the route timeout safety window are reaped", () => {
  assert.equal(shouldReapStaleScanLock({ state: "idle", stateAgeSeconds: 119, queryAgeSeconds: null }), false);
  assert.equal(shouldReapStaleScanLock({ state: "idle", stateAgeSeconds: 120, queryAgeSeconds: null }), true);
  assert.equal(shouldReapStaleScanLock({ state: "active", stateAgeSeconds: 1, queryAgeSeconds: 121 }), true);
  assert.equal(shouldReapStaleScanLock({ state: "active", stateAgeSeconds: 1, queryAgeSeconds: 20 }), false);
});

const data = {
  title: "Core PCE Price Index m/m",
  currency: "USD",
  impact: "High",
  category: "Inflation",
  forecast: "0.3%",
  previous: "0.2%",
  actual: "Pending",
};

test("only comparable directional inputs qualify for a news prediction", () => {
  assert.equal(predictionFor(data), "SELL");
  assert.equal(predictionFor({ ...data, category: "Rates" }), "SELL");
  assert.equal(predictionFor({ ...data, previous: "—" }), null);
  assert.equal(predictionFor({ ...data, previous: "245K" }), null);
  assert.equal(predictionFor({
    ...data,
    title: "Unemployment Claims",
    category: "Employment",
    forecast: "245K",
    previous: "225K",
  }), "BUY");
  assert.equal(hasActualPrint(data), false);
  assert.equal(hasActualPrint({ ...data, actual: "0.2%" }), true);
});

test("news timeframes aggregate complete candles from the same ModFlow Gold feed", async () => {
  const { aggregateModFlowCandles } = await import("../src/lib/news-candles.ts");
  const rows = Array.from({ length: 60 }, (_, index) => ({
    timestamp_ms: index * 60_000,
    open: 2300 + index,
    high: 2301 + index,
    low: 2299 + index,
    close: 2300.5 + index,
    volume: 2,
    buy_volume: 1.2,
    sell_volume: 0.8,
  }));
  const h1 = aggregateModFlowCandles(rows, 60);
  const m15 = aggregateModFlowCandles(rows, 15);
  const m5 = aggregateModFlowCandles(rows, 5);
  assert.equal(h1.length, 1);
  assert.equal(m15.length, 4);
  assert.equal(m5.length, 12);
  assert.equal(h1[0].open, 2300);
  assert.equal(h1[0].close, 2359.5);
  assert.equal(h1[0].volume, 120);
  assert.ok(Math.abs(h1[0].buyVolume - 72) < 1e-9);
  assert.ok(Math.abs(h1[0].sellVolume - 48) < 1e-9);
  assert.equal(aggregateModFlowCandles(rows.slice(1), 60).length, 0);
});

test("recent economic trend calculations compare acceleration and year-over-year inflation", async () => {
  const { trendDelta } = await import("../src/lib/news-trends.ts");
  assert.equal(trendDelta([100, 101, 102, 104], "level"), 4);
  assert.equal(trendDelta([100, 102, 104, 106, 110, 114, 118], "monthly-change"), 2);
  assert.equal(trendDelta([100, 101, 102], "monthly-change"), null);
  assert.equal(trendDelta([100, 101, 102, 103], "display-only"), 3);
  const inflation = Array.from({ length: 16 }, (_, index) => 100 + index * (index < 13 ? 0.5 : 1.5));
  assert.ok(trendDelta(inflation, "yoy") > 0);
});

test("trade balance and deficit releases use the correct USD direction while ambiguous releases remain NO CALL", () => {
  assert.equal(macroDirectionFor({ ...data, title: "Trade Balance", category: "General", forecast: "-65B", previous: "-70B" }).direction, "SELL");
  assert.equal(macroDirectionFor({ ...data, title: "Trade Deficit", category: "General", forecast: "65B", previous: "60B" }).direction, "BUY");
  assert.equal(macroDirectionFor({ ...data, title: "Trade Deficit", category: "General", forecast: "-65B", previous: "-70B" }).direction, "SELL");
  assert.equal(macroDirectionFor({ ...data, title: "Business Inventories", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);
  assert.equal(macroDirectionFor({ ...data, title: "Import Prices m/m", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);
  assert.equal(macroDirectionFor({ ...data, title: "Export Prices m/m", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);
});

test("news outcomes are graded only against the exact prediction Gold feed", () => {
  assert.equal(sameNewsMarketSource("Binance USDⓈ-M XAUUSDT · XAUUSDT", "Binance USDⓈ-M XAUUSDT · XAUUSDT"), true);
  assert.equal(sameNewsMarketSource("Binance USDⓈ-M XAUUSDT · XAUUSDT", "Hyperliquid xyz:GOLD · XAUUSDT"), false);
  assert.equal(sameNewsMarketSource(undefined, "Binance USDⓈ-M XAUUSDT · XAUUSDT"), false);
});

test("news outcomes confirm on the first completed five-minute candle after release", () => {
  const release = start.getTime();
  const releaseBar = Math.floor(release / REACTION_BAR_MS) * REACTION_BAR_MS;
  const confirmationAt = releaseBar + REACTION_BAR_MS;
  const bars = new Map([
    [releaseBar - REACTION_BAR_MS, { close: 3700 }],
    [releaseBar, { close: 3675 }],
  ]);
  assert.equal(scoreNewsReaction(bars, release, "SELL", confirmationAt - 1), null);
  assert.equal(scoreNewsReaction(bars, release, "SELL", confirmationAt).outcome, "MATCHED");
  assert.equal(scoreNewsReaction(bars, release, "BUY", confirmationAt).outcome, "OPPOSITE");
  bars.delete(releaseBar);
  assert.equal(scoreNewsReaction(bars, release, "BUY", confirmationAt), null);
  bars.set(releaseBar, { close: 3701 });
  assert.equal(scoreNewsReaction(bars, release, "BUY", confirmationAt).outcome, "MATCHED");
  assert.equal(scoreNewsReaction(bars, release, "SELL", confirmationAt).outcome, "OPPOSITE");
  bars.set(releaseBar, { close: 3700 });
  assert.equal(scoreNewsReaction(bars, release, "BUY", confirmationAt).outcome, "FLAT");
  assert.equal(scoreNewsReaction(bars, release, "SELL", confirmationAt).outcome, "FLAT");
});

test("weekly performance notifications are scheduled in Kampala local time", () => {
  assert.deepEqual(getWeekendPerformanceSlot(new Date("2026-11-29T06:02:00Z"), "Africa/Kampala"), {
    date: "2026-11-29",
    label: "Sun 1/3",
    slot: 1,
  });
  assert.deepEqual(getWeekendPerformanceSlot(new Date("2026-11-29T18:02:00Z"), "Africa/Kampala"), {
    date: "2026-11-29",
    label: "Sun 3/3",
    slot: 3,
  });
  assert.equal(getWeekendPerformanceSlot(new Date("2026-11-29T05:10:00Z"), "Africa/Kampala"), null);
  assert.equal(getWeekendPerformanceSlot(new Date("2026-11-30T05:02:00Z"), "Africa/Kampala"), null);
});
