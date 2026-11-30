import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export interface ModFlowSignalEvent {
  event_id?: string;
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
  webhook_configured: boolean;
  observed_at: number;
  data_age_ms: number;
  signals: ModFlowSignalEvent[];
  pending_events: ModFlowSignalEvent[];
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
  const secret = requiredEnv("FREYR_MODFLOW_SHARED_SECRET");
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

  const rawBody = await response.text();
  const responseTimestamp = response.headers.get("x-modflow-timestamp");
  const responseNonce = response.headers.get("x-modflow-nonce");
  const responseHash = response.headers.get("x-modflow-content-sha256") ?? "";
  const responseSignature = response.headers.get("x-modflow-signature") ?? "";
  if (responseTimestamp !== timestamp || responseNonce !== nonce || !/^[a-f0-9]{64}$/.test(responseHash) ||
      !/^[a-f0-9]{64}$/.test(responseSignature)) {
    throw new Error("ModFlow response authentication headers are invalid");
  }
  const contentHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  if (contentHash !== responseHash) throw new Error("ModFlow response content hash mismatch");
  const responseCanonical = `${timestamp}\n${nonce}\nGET\n/v1/signals\n${contentHash}\n`;
  const expectedResponseSignature = createHmac("sha256", secret).update(responseCanonical).digest();
  const suppliedResponseSignature = Buffer.from(responseSignature, "hex");
  if (suppliedResponseSignature.length !== expectedResponseSignature.length ||
      !timingSafeEqual(suppliedResponseSignature, expectedResponseSignature)) {
    throw new Error("ModFlow response signature verification failed");
  }

  const payload: unknown = JSON.parse(rawBody);
  if (!payload || typeof payload !== "object") throw new Error("ModFlow returned an invalid response");
  const data = payload as Record<string, unknown>;
  if (data.ok !== true || data.engine !== "modflow" || data.symbol !== "XAUUSD" ||
      !Array.isArray(data.signals) || !Array.isArray(data.pending_events) || typeof data.observed_at !== "number" ||
      typeof data.data_age_ms !== "number" || data.data_age_ms > 180_000) {
    throw new Error("ModFlow response failed identity or market-data freshness validation");
  }

  for (const item of [...data.signals, ...data.pending_events]) {
    if (!item || typeof item !== "object") throw new Error("ModFlow returned a malformed signal");
    const event = item as Record<string, unknown>;
    if ((event.event_id !== undefined && (typeof event.event_id !== "string" || !/^[a-f0-9]{64}$/.test(event.event_id))) ||
        event.symbol !== "XAUUSDT" ||
        typeof event.timestamp_ms !== "number" || !Number.isFinite(event.timestamp_ms) ||
        !["buy", "sell"].includes(String(event.direction)) ||
        typeof event.composite_score !== "number" || !Number.isFinite(event.composite_score) ||
        typeof event.action !== "string" ||
        typeof event.entry_price !== "number" || !Number.isFinite(event.entry_price) ||
        typeof event.suggested_sl !== "number" || !Number.isFinite(event.suggested_sl) ||
        typeof event.suggested_tp !== "number" || !Number.isFinite(event.suggested_tp) ||
        typeof event.risk_reward !== "number" || !Number.isFinite(event.risk_reward) ||
        !Array.isArray(event.signals)) {
      throw new Error("ModFlow returned a malformed signal event");
    }
    for (const signal of event.signals) {
      if (!signal || typeof signal !== "object" ||
          typeof signal.timestamp_ms !== "number" || !Number.isFinite(signal.timestamp_ms) ||
          typeof signal.signal_type !== "string" ||
          !["buy", "sell"].includes(String(signal.direction)) ||
          typeof signal.price_level !== "number" || !Number.isFinite(signal.price_level) ||
          typeof signal.strength !== "number" || !Number.isFinite(signal.strength)) {
        throw new Error("ModFlow returned malformed order-flow evidence");
      }
    }
  }

  return data as unknown as ModFlowSignalSnapshot;
}
