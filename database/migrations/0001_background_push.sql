-- Idempotent production migration for Freyr background Web Push delivery.
ALTER TABLE alerts
  ADD COLUMN IF NOT EXISTS push_sent_at timestamptz;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS push_deliveries (
  alert_id integer NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  endpoint text NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'SENDING',
  claimed_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text
);

CREATE UNIQUE INDEX IF NOT EXISTS push_deliveries_alert_endpoint_idx
  ON push_deliveries(alert_id, endpoint);

CREATE INDEX IF NOT EXISTS push_deliveries_status_claimed_idx
  ON push_deliveries(status, claimed_at);
