export interface MarketScheduleStatus {
  symbol: string;
  isClosed: boolean;
  timezone: "America/New_York";
  reason: string;
  nextOpen: string;
}

const NEW_YORK_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Spot gold/FX weekend closure in New York time.
 * The IANA timezone keeps the Friday/Sunday boundary correct through DST.
 * Retail spot gold is treated as closed Friday 17:00 ET through Sunday 18:00 ET.
 */
export function isMarketWeekendClosed(symbol: string, at: Date | number = new Date()): boolean {
  const normalized = symbol.trim().toUpperCase();
  if (["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD"].includes(normalized)) return false;

  const date = at instanceof Date ? at : new Date(at);
  if (!Number.isFinite(date.getTime())) return true;

  const parts = Object.fromEntries(
    NEW_YORK_TIME.formatToParts(date).map(({ type, value }) => [type, value])
  );
  const weekday = parts.weekday;
  const minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute);

  return weekday === "Sat"
    || (weekday === "Fri" && minuteOfDay >= 17 * 60)
    || (weekday === "Sun" && minuteOfDay < 18 * 60);
}

export function getMarketScheduleStatus(symbol: string, at: Date | number = new Date()): MarketScheduleStatus {
  const normalized = symbol.trim().toUpperCase();
  const isClosed = isMarketWeekendClosed(normalized, at);
  const alwaysOpen = ["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD"].includes(normalized);

  return {
    symbol: normalized,
    isClosed,
    timezone: "America/New_York",
    reason: alwaysOpen
      ? "This crypto market trades 24/7."
      : isClosed
        ? "Weekend market closure. New signals are blocked until the market reopens."
        : "Market is within its weekday trading window.",
    nextOpen: "Sunday 18:00 America/New_York",
  };
}

export interface WeekendPerformanceSlot {
  date: string;
  label: "Morning" | "Evening";
}

/** A five-minute delivery window supports the existing five-minute background alert scan. */
export function getWeekendPerformanceSlot(
  at: Date | number = new Date(),
  timezone = "Africa/Kampala"
): WeekendPerformanceSlot | null {
  const date = at instanceof Date ? at : new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).map(({ type, value }) => [type, value]));
    if (parts.weekday !== "Sat" && parts.weekday !== "Sun") return null;
    if (Number(parts.minute) >= 10) return null;
    const hour = Number(parts.hour);
    if (hour !== 8 && hour !== 20) return null;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      label: hour === 8 ? "Morning" : "Evening",
    };
  } catch {
    return null;
  }
}
