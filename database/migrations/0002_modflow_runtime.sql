-- Durable runtime contract for the unified Freyr/ModFlow deployment.
-- Apply only to the intended Firebase SQL Connect PostgreSQL database.

CREATE TABLE IF NOT EXISTS modflow_worker_heartbeat (
  worker_id text PRIMARY KEY,
  healthy boolean NOT NULL DEFAULT false,
  source text NOT NULL,
  observed_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS modflow_nonce_claims (
  nonce text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS modflow_nonce_claims_created_at_idx
  ON modflow_nonce_claims (created_at);

CREATE TABLE IF NOT EXISTS modflow_signal_events (
  event_id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'closed', 'rejected')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS modflow_signal_events_status_created_idx
  ON modflow_signal_events (status, created_at DESC);

CREATE TABLE IF NOT EXISTS modflow_engine_state (
  state_id text PRIMARY KEY,
  active_trade jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS modflow_market_data_snapshots (
  snapshot_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
