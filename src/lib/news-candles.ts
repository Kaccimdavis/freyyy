import type { Candle } from "./market-data";

const MINUTE_MS = 60_000;

export interface ModFlowMinuteCandle {
  timestamp_ms: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buy_volume: number;
  sell_volume: number;
}

/** Build only complete UTC-aligned bars from ModFlow's closed one-minute candles. */
export function aggregateModFlowCandles(source: ModFlowMinuteCandle[], minutes: number): Candle[] {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) return [];
  const width = minutes * MINUTE_MS;
  const buckets = new Map<number, ModFlowMinuteCandle[]>();
  for (const candle of source) {
    const start = Math.floor(candle.timestamp_ms / width) * width;
    const rows = buckets.get(start) ?? [];
    rows.push(candle);
    buckets.set(start, rows);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([time, rows]) => {
      const ordered = [...rows].sort((a, b) => a.timestamp_ms - b.timestamp_ms);
      if (ordered.length !== minutes) return [];
      if (ordered.some((row, index) => row.timestamp_ms !== time + index * MINUTE_MS)) return [];
      const first = ordered[0];
      const last = ordered.at(-1)!;
      return [{
        time,
        open: first.open,
        high: Math.max(...ordered.map((row) => row.high)),
        low: Math.min(...ordered.map((row) => row.low)),
        close: last.close,
        volume: ordered.reduce((sum, row) => sum + row.volume, 0),
        buyVolume: ordered.reduce((sum, row) => sum + row.buy_volume, 0),
        sellVolume: ordered.reduce((sum, row) => sum + row.sell_volume, 0),
      }];
    });
}
