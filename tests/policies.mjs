import test from "node:test";
import assert from "node:assert/strict";
import { isOpenSignal, isTargetHit, statusLabel, shouldFailModFlowScan, shouldReapStaleScanLock } from "../src/lib/signal-policy.ts";
import { hasActualPrint, macroDirectionFor, predictionFor, REACTION_BAR_MS, REACTION_WINDOW_MS, scoreNewsReaction } from "../src/lib/news-rules.ts";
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
  assert.equal(predictionFor({ ...data, category: "Rates" }), null);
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

test("trade balance and deficit releases use the correct USD direction while ambiguous releases remain NO CALL", () => {\n  assert.equal(macroDirectionFor({ ...data, title: "Trade Balance", category: "General", forecast: "-65B", previous: "-70B" }).direction, "SELL");\n  assert.equal(macroDirectionFor({ ...data, title: "Trade Deficit", category: "General", forecast: "65B", previous: "60B" }).direction, "BUY");\n  assert.equal(macroDirectionFor({ ...data, title: "Business Inventories", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);\n  assert.equal(macroDirectionFor({ ...data, title: "Import Prices m/m", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);\n  assert.equal(macroDirectionFor({ ...data, title: "Export Prices m/m", category: "General", forecast: "0.2%", previous: "0.1%" }).direction, null);\n});\n\ntest("news outcomes use completed closes at both reaction-window boundaries", () => {
  const release = start.getTime();
  const end = release + REACTION_WINDOW_MS;
  const bars = new Map([
    [release - REACTION_BAR_MS, { close: 3700 }],
    [end - REACTION_BAR_MS, { close: 3675 }],
    [end, { close: 3900 }],
  ]);
  assert.equal(scoreNewsReaction(bars, release, "SELL", end - 1), null);
  assert.equal(scoreNewsReaction(bars, release, "SELL", end).outcome, "MATCHED");
  assert.equal(scoreNewsReaction(bars, release, "BUY", end).outcome, "OPPOSITE");
  bars.delete(end - REACTION_BAR_MS);
  assert.equal(scoreNewsReaction(bars, release, "BUY", end), null);
  bars.set(end - REACTION_BAR_MS, { close: 3701 });
  assert.equal(scoreNewsReaction(bars, release, "BUY", end).outcome, "MATCHED");
  assert.equal(scoreNewsReaction(bars, release, "SELL", end).outcome, "OPPOSITE");
  bars.set(end - REACTION_BAR_MS, { close: 3700 });
  assert.equal(scoreNewsReaction(bars, release, "BUY", end).outcome, "OPPOSITE");
  assert.equal(scoreNewsReaction(bars, release, "SELL", end).outcome, "OPPOSITE");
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
