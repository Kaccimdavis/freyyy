import type { Candle } from "../market-data";

export type VwapSignal =
  | "UPPER_BAND_REJECTION_SELL"
  | "VWAP_RECLAIM_BUY"
  | "VWAP_BREAKDOWN_SELL"
  | "LOWER_BAND_REJECTION_BUY"
  | "UPPER_BAND_BREAKOUT_BUY"
  | "LOWER_BAND_BREAKDOWN_SELL"
  | "NO_SETUP";

export interface VwapReading {
  value: number;
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
  sessionStart: number;
  samples: number;
}

export interface VwapSetup {
  signal: VwapSignal;
  direction: "BUY" | "SELL" | "NONE";
  confirmed: boolean;
  triggerPrice: number | null;
  reason: string;
}

export function calculateSessionVwap(candles: Candle[], now = Date.now()): VwapReading | null {
  const sessionStart = Math.floor(now / 86_400_000) * 86_400_000;
  const session = candles.filter((c) =>
    Number.isFinite(c.time) && c.time >= sessionStart && c.time <= now &&
    Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) &&
    Number.isFinite(c.volume) && c.volume > 0
  );
  if (session.length < 10) return null;

  let volumeSum = 0;
  let priceVolume = 0;
  const points: Array<{ price: number; volume: number }> = [];
  for (const candle of session) {
    const typical = (candle.high + candle.low + candle.close) / 3;
    volumeSum += candle.volume;
    priceVolume += typical * candle.volume;
    points.push({ price: typical, volume: candle.volume });
  }
  if (volumeSum <= 0) return null;
  const value = priceVolume / volumeSum;
  const variance = points.reduce((sum, point) => sum + point.volume * (point.price - value) ** 2, 0) / volumeSum;
  const deviation = Math.sqrt(Math.max(variance, 0));
  return {
    value,
    upper1: value + deviation,
    lower1: value - deviation,
    upper2: value + deviation * 2,
    lower2: value - deviation * 2,
    sessionStart,
    samples: session.length,
  };
}

function bullishRejection(c: Candle, level: number) {
  const range = Math.max(c.high - c.low, 1e-9);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  return c.low <= level && c.close > level && c.close > c.open && lowerWick / range >= 0.25;
}
function bearishRejection(c: Candle, level: number) {
  const range = Math.max(c.high - c.low, 1e-9);
  const upperWick = c.high - Math.max(c.open, c.close);
  return c.high >= level && c.close < level && c.close < c.open && upperWick / range >= 0.25;
}

export function detectVwapSetup(candles: Candle[], vwap: VwapReading): VwapSetup {
  if (candles.length < 4) return { signal: "NO_SETUP", direction: "NONE", confirmed: false, triggerPrice: null, reason: "Need at least four completed 15M candles to validate a break, retest and rejection." };
  const [a, b, c, d] = candles.slice(-4);
  const setups: VwapSetup[] = [
    { signal: "UPPER_BAND_REJECTION_SELL", direction: "SELL", confirmed: a.close >= vwap.upper1 && b.close < vwap.upper1 && c.high >= vwap.upper1 && c.close < vwap.upper1 && bearishRejection(d, vwap.upper1), triggerPrice: d.close, reason: "Price broke below the upper VWAP band, retested it from underneath and closed with bearish rejection." },
    { signal: "VWAP_RECLAIM_BUY", direction: "BUY", confirmed: a.close < vwap.value && b.close > vwap.value && c.low <= vwap.value && c.close > vwap.value && bullishRejection(d, vwap.value), triggerPrice: d.close, reason: "Price reclaimed VWAP, held the retest from above and closed with bullish rejection." },
    { signal: "VWAP_BREAKDOWN_SELL", direction: "SELL", confirmed: a.close > vwap.value && b.close < vwap.value && c.high >= vwap.value && c.close < vwap.value && bearishRejection(d, vwap.value), triggerPrice: d.close, reason: "Price broke below VWAP, retested it from underneath and closed with bearish rejection." },
    { signal: "LOWER_BAND_REJECTION_BUY", direction: "BUY", confirmed: c.low <= vwap.lower1 && bullishRejection(d, vwap.lower1), triggerPrice: d.close, reason: "Price rejected the lower VWAP band and closed with a bullish rejection candle." },
    { signal: "UPPER_BAND_BREAKOUT_BUY", direction: "BUY", confirmed: a.close <= vwap.upper1 && b.close > vwap.upper1 && c.low <= vwap.upper1 && c.close > vwap.upper1 && bullishRejection(d, vwap.upper1), triggerPrice: d.close, reason: "Price broke above the upper VWAP band, retested it from above and confirmed bullish continuation." },
    { signal: "LOWER_BAND_BREAKDOWN_SELL", direction: "SELL", confirmed: a.close >= vwap.lower1 && b.close < vwap.lower1 && c.high >= vwap.lower1 && c.close < vwap.lower1 && bearishRejection(d, vwap.lower1), triggerPrice: d.close, reason: "Price broke below the lower VWAP band, retested it from underneath and confirmed bearish continuation." },
  ];
  const confirmed = setups.find((setup) => setup.confirmed);
  return confirmed ?? { signal: "NO_SETUP", direction: "NONE", confirmed: false, triggerPrice: null, reason: "No completed VWAP break/retest/rejection pattern is present on the latest candles." };
}
