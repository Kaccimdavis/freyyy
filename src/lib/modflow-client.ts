import { createHmac, randomUUID } from "node:crypto";

export interface ModFlowSignalEvent {
  timestamp_ms: number;
  symbol: string;
  direction: "buy" | "sell";
  composite_score: number;
  action: string;
  entry_price: number;
  suggested_sl: number;
  suggested_tp: number;
  risk_reward: number;
  observed_price?: number;
  notes: string;
  signals: Array<{
    timestamp_ms: number;
    signal_type: string;
    direction: "buy" | "sell";
    price_level: number;
    strength: number;
    details?: Record<string, unknown>;
  }>;
  active_trade?: {
    instrument: string;
    direction: "buy" | "sell";
    phase: string;
    entry_time_ms: number;
    entry_price: number;
    stop_loss: number;
    take_profit: number;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

export interface ModFlowSignalSnapshot {
  ok: true;
  engine: "modflow";
  symbol: "XAUUSD";
  source: string;
  observed_at: number;
  data_age_ms: number;
  signals: ModFlowSignalEvent[];
  active_trade: Record<string, unknown> | null;
  generated_at: number;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

export async function fetchModFlowSignals(): Promise<ModFlowSignalSnapshot> {
  const baseUrl = requiredEnv("MODFLOW_BASE_URL").replace(/\/+$/, "");
  const secret = requiredEnv("MODFLOW_SHARED_SECRET");
  if (secret.length < 32) throw new Error("MODFLOW_SHARED_SECRET must contain at least 32 characters");

  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const canonical = `${timestamp}\n${nonce}\nGET\n/v1/signals\n`;
  const signature = createHmac("sha256", secret).update(canonical).digest("hex");

  const response = await fetch(`${baseUrl}/v1/signals`, {
    method: "GET",
    headers: {
      "x-freyr-timestamp": timestamp,
      "x-freyr-nonce": nonce,
      "x-freyr-signature": signature,
      accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`ModFlow request failed (${response.status}): ${detail.slice(0, 240)}`);
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") throw new Error("ModFlow returned an invalid response");
  const data = payload as Record<string, unknown>;
  if (data.ok !== true || data.engine !== "modflow" || data.symbol !== "XAUUSD" ||
      !Array.isArray(data.signals) || typeof data.observed_at !== "number" ||
      typeof data.data_age_ms !== "number" || data.data_age_ms > 180_000) {
    throw new Error("ModFlow response failed identity or market-data freshness validation");
  }

  for (const item of data.signals) {
    if (!item || typeof item !== "object") throw new Error("ModFlow returned a malformed signal");
    const event = item as Record<string, unknown>;
    if (typeof event.timestamp_ms !== "number" ||
        !["buy", "sell"].includes(String(event.direction)) ||
        typeof event.composite_score !== "number" ||
        typeof event.action !== "string" ||
        typeof event.entry_price !== "number" ||
        typeof event.suggested_sl !== "number" ||
        typeof event.suggested_tp !== "number" ||
        typeof event.risk_reward !== "number" ||
        !Array.isArray(event.signals)) {
      throw new Error("ModFlow returned a malformed signal event");
    }
  }

  return data as unknown as ModFlowSignalSnapshot;
}
