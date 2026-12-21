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
  operating_mode?: "normal" | "degraded";
  observed_at: number;
  data_age_ms: number;
  orderbook_fresh?: boolean;
  signals: ModFlowSignalEvent[];
  pending_events: ModFlowSignalEvent[];
  active_trade: Record<string, unknown> | null;
  signal_diagnostics?: {
    decision_counts: Record<string, number>;
    last_decision: Record<string, unknown>;
    thresholds: Record<string, number>;
  };
  pattern_diagnostics?: {
    candles_scanned: number;
    candles_with_pattern: number;
    candles_without_pattern: number;
    detector_hits: Record<string, number>;
    last_pattern_at_ms: number | null;
  };
  profile_diagnostics?: { session_date: string | null; derived_candles: number; quality: string; profile_levels_are_measured: boolean; coverage_start_ms?: number | null; coverage_minutes?: number };
  location_map?: {
    session_date: string;
    direction: string;
    profile_shape: string;
    current_price: number;
    poc: number;
    vah: number;
    val: number;
    levels: Array<{ price: number; level_type: string; direction: string; strength: number; source_dates: string[]; notes: string }>;
  } | null;
  market_data_classification?: string;
  generated_at: number;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function modflowBaseUrl(): string {
  const value = (process.env.MODFLOW_INTERNAL_URL ?? process.env.MODFLOW_BASE_URL)?.trim();
  if (!value) throw new Error("MODFLOW_INTERNAL_URL or MODFLOW_BASE_URL is not configured");
  return value.replace(/\/+$/, "");
}

export async function fetchModFlowSignals(): Promise<ModFlowSignalSnapshot> {
  const baseUrl = modflowBaseUrl();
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
      !["normal", "degraded"].includes(String(data.operating_mode)) ||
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


export interface ModFlowAnalysisMarketData {
  ok: true;
  engine: "modflow";
  symbol: "XAUUSD";
  provider_symbol: "XAUUSDT";
  source: string;
  timeframe?: "1m";
  operating_mode?: "normal" | "degraded";
  orderbook_fresh?: boolean;
  orderbook_age_ms?: number | null;
  observed_at: number;
  data_age_ms: number;
  current_price: number;
  last_tick_at: number;
  candles: Array<{ timestamp_ms: number; open: number; high: number; low: number; close: number; volume: number; buy_volume: number; sell_volume: number }>;
  orderbook: { timestamp_ms: number; stale: boolean; bids: Array<{ price: number; quantity: number }>; asks: Array<{ price: number; quantity: number }> } | null;
}

export async function fetchModFlowAnalysisMarketData(): Promise<ModFlowAnalysisMarketData> {
  const baseUrl = modflowBaseUrl();
  const secret = requiredEnv("FREYR_MODFLOW_SHARED_SECRET");
  if (secret.length < 32) throw new Error("FREYR_MODFLOW_SHARED_SECRET must contain at least 32 characters");

  const path = "/v1/analysis/market-data";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const canonical = `${timestamp}\n${nonce}\nGET\n${path}\n`;
  const signature = createHmac("sha256", secret).update(canonical).digest("hex");
  const response = await fetch(`${baseUrl}${path}`, {
    method: "GET",
    headers: {
      "x-freyr-timestamp": timestamp,
      "x-freyr-nonce": nonce,
      "x-freyr-signature": signature,
      accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(35_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`ModFlow market-data request failed (${response.status}): ${detail.slice(0, 240)}`);
  }

  const rawBody = await response.text();
  const responseTimestamp = response.headers.get("x-modflow-timestamp");
  const responseNonce = response.headers.get("x-modflow-nonce");
  const responseHash = response.headers.get("x-modflow-content-sha256") ?? "";
  const responseSignature = response.headers.get("x-modflow-signature") ?? "";
  if (responseTimestamp !== timestamp || responseNonce !== nonce ||
      !/^[a-f0-9]{64}$/.test(responseHash) || !/^[a-f0-9]{64}$/.test(responseSignature)) {
    throw new Error("ModFlow market-data authentication headers are invalid");
  }
  const contentHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  if (contentHash !== responseHash) throw new Error("ModFlow market-data content hash mismatch");
  const responseCanonical = `${timestamp}\n${nonce}\nGET\n${path}\n${contentHash}\n`;
  const expected = createHmac("sha256", secret).update(responseCanonical).digest();
  const supplied = Buffer.from(responseSignature, "hex");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error("ModFlow market-data response signature verification failed");
  }

  const payload: unknown = JSON.parse(rawBody);
  if (!payload || typeof payload !== "object") throw new Error("ModFlow returned invalid market data");
  const data = payload as Record<string, unknown>;
  const now = Date.now();
  if (data.ok !== true || data.engine !== "modflow" || data.symbol !== "XAUUSD" ||
      data.provider_symbol !== "XAUUSDT" || typeof data.source !== "string" ||
      data.timeframe !== "1m" || !["normal", "degraded"].includes(String(data.operating_mode)) ||
      typeof data.orderbook_fresh !== "boolean" ||
      typeof data.observed_at !== "number" || !Number.isFinite(data.observed_at) ||
      typeof data.data_age_ms !== "number" || !Number.isFinite(data.data_age_ms) ||
      typeof data.current_price !== "number" || !Number.isFinite(data.current_price) || data.current_price <= 0 ||
      typeof data.last_tick_at !== "number" || !Number.isFinite(data.last_tick_at) ||
      data.data_age_ms < 0 || data.data_age_ms > 180_000 ||
      data.last_tick_at > now + 5_000 || now - data.last_tick_at > 180_000 ||
      Math.abs(data.observed_at - data.last_tick_at) > 1_000 ||
      Math.abs((now - data.last_tick_at) - data.data_age_ms) > 15_000 ||
      !Array.isArray(data.candles)) {
    throw new Error("ModFlow market data failed identity, timeframe or freshness validation");
  }
  const candles = data.candles as ModFlowAnalysisMarketData["candles"];
  if (candles.length < 900 || candles.length > 52_000 || candles.some((c, index) =>
      !c || !Number.isFinite(c.timestamp_ms) ||
      ![c.open, c.high, c.low, c.close, c.volume, c.buy_volume, c.sell_volume].every(Number.isFinite) ||
      c.timestamp_ms < 0 || c.timestamp_ms > now || c.open <= 0 ||
      c.high < Math.max(c.open, c.close, c.low) || c.low > Math.min(c.open, c.close, c.high) ||
      c.volume < 0 || c.buy_volume < 0 || c.sell_volume < 0 ||
      c.buy_volume + c.sell_volume > c.volume + Math.max(0.000001, c.volume * 0.001) ||
      (index > 0 && c.timestamp_ms <= candles[index - 1].timestamp_ms))) {
    throw new Error("ModFlow returned malformed, unordered or insufficient candle history");
  }
  const book = data.orderbook as ModFlowAnalysisMarketData["orderbook"];
  if ((data.orderbook_fresh === true) !== (book !== null)) throw new Error("ModFlow order-book freshness flag does not match its payload");
  if (book !== null && (!book || typeof book !== "object" || typeof book.timestamp_ms !== "number" ||
      !Number.isFinite(book.timestamp_ms) || book.timestamp_ms > now + 5_000 ||
      now - book.timestamp_ms < 0 || now - book.timestamp_ms > 60_000 ||
      book.stale !== false || !Array.isArray(book.bids) || !Array.isArray(book.asks) ||
      !book.bids.length || !book.asks.length ||
      [...book.bids, ...book.asks].some((level) => !level || !Number.isFinite(level.price) ||
        !Number.isFinite(level.quantity) || level.price <= 0 || level.quantity <= 0))) {
    throw new Error("ModFlow returned malformed or stale order-book data");
  }
  return data as unknown as ModFlowAnalysisMarketData;
}
