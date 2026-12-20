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
  label: "Weekend";
}

/**
 * Selects one stable, pseudo-random hour across Saturday and Sunday per user/week.
 * The 15-minute scheduler checks throughout the weekend, while the selected hour
 * gives each user a different delivery time without relying on stored scheduler state.
 */
export function getWeekendPerformanceSlot(
  at: Date | number = new Date(),
  timezone = "Africa/Kampala",
  userId = "default"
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
      hourCycle: "h23",
    }).formatToParts(date).map(({ type, value }) => [type, value]));

    const weekdayOffsets: Record<string, number> = {
      Sat: 0, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6,
    };
    const daysSinceSaturday = weekdayOffsets[parts.weekday];
    if (daysSinceSaturday === undefined) return null;

    const localDay = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    const saturday = new Date(localDay - daysSinceSaturday * 24 * 60 * 60_000);
    const saturdayKey = saturday.toISOString().slice(0, 10);

    let hash = 2166136261;
    for (const character of `${userId}:${timezone}:${saturdayKey}`) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    const unsignedHash = hash >>> 0;
    const targetDayOffset = unsignedHash % 2;
    const targetHour = Math.floor(unsignedHash / 2) % 24;
    const targetDate = new Date(localDay - daysSinceSaturday * 24 * 60 * 60_000
      + targetDayOffset * 24 * 60 * 60_000);
    const currentDateKey = `${parts.year}-${parts.month}-${parts.day}`;

    if (currentDateKey !== targetDate.toISOString().slice(0, 10) || Number(parts.hour) !== targetHour) {
      return null;
    }

    return {
      date: targetDate.toISOString().slice(0, 10),
      label: "Weekend",
    };
  } catch {
    return null;
  }
}
