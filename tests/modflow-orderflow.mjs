import test from "node:test";
import assert from "node:assert/strict";
import { runModFlowAnalysis } from "../src/lib/engines/modflow.ts";

const book = {
  symbol: "XAUUSD", providerSymbol: "XAUUSDT", source: "test", status: "LIVE",
  timestamp: Date.now(), fetchedAt: new Date().toISOString(), midPrice: 100,
  bestBid: 99.9, bestAsk: 100.1, spread: 0.2, spreadBps: 20,
  bids: [{ price: 99.9, size: 100, orders: 1, cumulative: 100, notional: 9990 }],
  asks: [{ price: 100.1, size: 100, orders: 1, cumulative: 100, notional: 10010 }],
  totalBidVolume: 100, totalAskVolume: 100,
};

function candle(index, overrides = {}) {
  return {
    time: 1_700_000_000_000 + index * 60_000,
    open: 100, high: 101, low: 99, close: 100.8, volume: 100,
    buyVolume: 80, sellVolume: 20,
    ...overrides,
  };
}

test("ModFlow uses supplied exchange aggressor-side volume instead of candle-close estimates", () => {
  const candles = Array.from({ length: 32 }, (_, index) => candle(index));
  candles[0] = candle(0, { open: 100.8, close: 99.1, buyVolume: 90, sellVolume: 10 });
  const result = runModFlowAnalysis({
    symbol: "XAUUSD", timeframe: "5m", candles,
    candleStatus: "LIVE", candleSource: "test", orderBook: book,
  });
  assert.equal(result.deltaBars[0].buyVolume, 90);
  assert.equal(result.deltaBars[0].sellVolume, 10);
  assert.match(result.validationNotes.join(" "), /exchange aggressor-side/);
});

test("ModFlow independently detects an aggressor delta flip and opposing absorption pattern", () => {
  const candles = Array.from({ length: 32 }, (_, index) => candle(index));
  candles[30] = candle(30, {
    open: 100, high: 101, low: 97, close: 100.5, volume: 250,
    buyVolume: 40, sellVolume: 210,
  });
  candles[31] = candle(31, {
    open: 100.5, high: 101, low: 100, close: 100.8, volume: 150,
    buyVolume: 130, sellVolume: 20,
  });
  const result = runModFlowAnalysis({
    symbol: "XAUUSD", timeframe: "5m", candles,
    candleStatus: "LIVE", candleSource: "test", orderBook: book,
  });
  assert.ok(result.events.some(event => event.type === "ABSORPTION" && event.side === "BULLISH"));
  assert.ok(result.events.some(event => event.type === "DELTA_FLIP" && event.side === "BULLISH"));
});
