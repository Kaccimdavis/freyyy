import type { Candle, EconomicEvent } from "@/lib/market-data";

export const REACTION_WINDOW_MS = 5 * 60_000;
export const REACTION_BAR_MS = 5 * 60_000;
export const FLAT_MOVE_THRESHOLD_PCT = 0.02;

function comparable(raw: string) {
  const match = raw.trim().replace(/[−–]/g, "-").replaceAll(",", "").replace(/[$€£]/g, "").match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*([%KMBT])?$/i);
  if (!match) return null;
  const unit = match[2]?.toUpperCase() ?? "";
  const multiplier: Record<string, number> = { K: 1000, M: 1e6, B: 1e9, T: 1e12 };
  const value = Number(match[1]) * (multiplier[unit] ?? 1);
  return Number.isFinite(value) ? { value, percent: unit === "%" } : null;
}

export function macroDirectionFor(event: EconomicEvent): { direction: "BUY" | "SELL" | null; explanation: string } {
  const title = event.title.toLowerCase();
  const forecast = comparable(event.forecast);
  const previous = comparable(event.previous);
  if (!forecast || !previous || forecast.percent !== previous.percent) {
    return { direction: null, explanation: "Forecast and previous values are missing or use incompatible units." };
  }
  const delta = forecast.value - previous.value;
  if (Math.abs(delta) < 1e-9) return { direction: null, explanation: "Forecast is unchanged from the previous reading." };
  if (/inventor/.test(title)) {
    return { direction: null, explanation: "Inventory releases are not assigned a direct USD/gold direction: builds and draws can reflect supply, demand, or seasonal effects." };
  }
  if (/import prices|export prices|import price index|export price index/.test(title)) {
    return { direction: null, explanation: "Import/export price changes have competing inflation, growth, and terms-of-trade effects. A directional call needs a verified market-implied Fed repricing signal." };
  }
  const explicitDeficit = /deficit/.test(title);
  const tradeBalance = /trade balance/.test(title);
  const inverse = /unemployment|jobless|claims/.test(title);
  const usdSupportive = explicitDeficit ? Math.abs(forecast.value) < Math.abs(previous.value) : tradeBalance ? delta > 0 : inverse ? delta < 0 : delta > 0;
  const direction = usdSupportive ? "SELL" : "BUY";
  const comparison = delta > 0 ? "above" : "below";
  const driver = explicitDeficit
    ? "A smaller deficit is treated as USD-supportive."
    : tradeBalance
      ? "A higher trade balance is treated as USD-supportive."
      : inverse
        ? "A lower unemployment/claims reading is treated as USD-supportive."
        : "A higher reading is treated as USD-supportive for this indicator.";
  return {
    direction,
    explanation: `Calendar consensus/forecast (${event.forecast}) is ${comparison} the previous reading (${event.previous}). ${driver} This is a directional macro hypothesis, not the actual release surprise.`,
  };
}

/** Make a conditional directional call only for comparable, supported USD data. */
export function predictionFor(event: EconomicEvent): "BUY" | "SELL" | null {
  if (event.currency !== "USD" || (event.impact !== "High" && event.impact !== "Medium")) return null;
  const title = event.title.toLowerCase();
  const family = event.category;
  if (!(family === "Central Bank" || family === "Rates" || family === "Inflation" || family === "Employment" || family === "Growth" || /consumer confidence|trade balance|trade deficit/.test(title))) return null;
  // Inventory and cross-border price releases have mixed effects; trade balance/deficit
  // releases are tradable and use their dedicated sign-aware rules in macroDirectionFor.
  if (/(inventor|import prices|export prices)/.test(title)) return null;
  const forecast = comparable(event.forecast);
  const prior = comparable(event.previous);
  if (!forecast || !prior || forecast.percent !== prior.percent) return null;
  const diff = forecast.value - prior.value;
  if (Math.abs(diff) < 1e-9) return null;
  const inverse = /(unemployment|jobless|claims)/.test(title);
  const usdSupportive = inverse ? diff < 0 : diff > 0;
  return usdSupportive ? "SELL" : "BUY";
}

/** Explain the pre-release gold direction using the same forecast-vs-previous rule as predictionFor. */
export function predictionRationale(input: {
  title: string;
  currency: string;
  impact: string;
  forecast: string;
  previous: string;
  direction: "BUY" | "SELL";
}): string {
  const forecast = comparable(input.forecast);
  const previous = comparable(input.previous);
  if (!forecast || !previous || forecast.percent !== previous.percent) {
    return `Gold ${input.direction}: the supported pre-release model selected this side, but the forecast and previous figures are not directly comparable. This is a conditional forecast, not a confirmed market outcome.`;
  }

  const higher = forecast.value > previous.value;
  const lower = forecast.value < previous.value;
  const inverse = /(unemployment|jobless|claims)/i.test(input.title);
  const usdSupportive = inverse ? lower : higher;
  const usdRead = usdSupportive ? "USD-supportive" : "USD-negative";
  const goldRead = input.direction === "BUY"
    ? "The model therefore expects a softer USD to support gold."
    : "The model therefore expects a firmer USD to pressure gold.";
  const comparison = higher ? "higher" : lower ? "lower" : "unchanged";
  const driver = inverse
    ? "For this labour-market measure, a lower reading is treated as stronger for the USD."
    : "For this indicator, a higher reading is treated as stronger for the USD.";

  return `Gold ${input.direction}: the forecast (${input.forecast}) is ${comparison} than the previous reading (${input.previous}). ${driver} The model classifies this comparison as ${usdRead}. ${goldRead} This is a pre-release, conditional inference; the actual figure and market reaction can differ.`;
}

export function hasActualPrint(event: EconomicEvent) {
  const value = event.actual.trim();
  return value !== "" && !/^(?:—|–|-|pending|n\/a|na)$/i.test(value);
}

export function sameNewsMarketSource(expected: string | undefined, current: string | undefined): boolean {
  return Boolean(expected && current && expected.trim() === current.trim());
}

/** Confirm against the first completed five-minute Gold candle after release; never substitute a live quote. */
export function scoreNewsReaction(candles: ReadonlyMap<number, Candle>, releaseAt: number, direction: "BUY" | "SELL", now: number) {
  const afterBarStart = Math.floor(releaseAt / REACTION_BAR_MS) * REACTION_BAR_MS;
  const confirmationAt = afterBarStart + REACTION_BAR_MS;
  if (now < confirmationAt) return null;
  const before = candles.get(afterBarStart - REACTION_BAR_MS)?.close;
  const after = candles.get(afterBarStart)?.close;
  if (before === undefined || after === undefined || !Number.isFinite(before) || !Number.isFinite(after) || before <= 0 || after <= 0) return null;
  const movePct = ((after - before) / before) * 100;
  // A published BUY/SELL is graded against the observed direction. NO_CALL is reserved for records with no directional prediction.
  const matched = direction === "BUY" ? movePct > 0 : movePct < 0;
  const outcome = Math.abs(movePct) < FLAT_MOVE_THRESHOLD_PCT ? "FLAT" : matched ? "MATCHED" : "OPPOSITE";
  return { outcome, movePct } as const;
}
