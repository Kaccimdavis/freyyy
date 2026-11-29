import test from "node:test";
import assert from "node:assert/strict";
import {
  SIGNAL_COOLDOWN_MS,
  normalizeConfidenceThreshold,
  publishingGate,
  isOpenSignal,
} from "../src/lib/signal-policy.ts";
import { isMarketWeekendClosed } from "../src/lib/market-schedule.ts";

test("confidence threshold has a strict 70 floor and no upper cap", () => {
  assert.equal(normalizeConfidenceThreshold(), 70);
  assert.equal(normalizeConfidenceThreshold(69), 70);
  assert.equal(normalizeConfidenceThreshold(70), 70);
  assert.equal(normalizeConfidenceThreshold(100), 100);
  assert.equal(normalizeConfidenceThreshold(125), 125);
});

test("signal cooldown is exactly ten minutes", () => {
  assert.equal(SIGNAL_COOLDOWN_MS, 10 * 60_000);
  const now = Date.now();
  const gate = publishingGate(false, null, new Date(now - 5 * 60_000), now);
  assert.equal(gate.remainingMs, 5 * 60_000);
  assert.equal(publishingGate(false, null, new Date(now - 10 * 60_000), now).remainingMs, 0);
});

test("open signal statuses block another publication", () => {
  for (const status of ["PENDING", "ACTIVE", "TP1_REACHED"]) assert.equal(isOpenSignal(status), true);
  for (const status of ["TP_HIT", "SL_HIT", "INVALIDATED", "EXPIRED"]) assert.equal(isOpenSignal(status), false);
  const gate = publishingGate(true, new Date(Date.now() - 30 * 60_000), null, Date.now());
  assert.equal(gate.hasOpen, true);
});

test("gold weekend closure blocks Friday evening, Saturday and Sunday before reopen", () => {
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-27T22:30:00Z")), true);
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-28T12:00:00Z")), true);
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-29T16:00:00Z")), true);
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-29T23:30:00Z")), false);
  assert.equal(isMarketWeekendClosed("XAUUSD", new Date("2026-11-30T12:00:00Z")), false);
});
