# ModFlow API service

This is the stateless, authenticated HTTP boundary for ModFlow. It is designed to run as a private Vercel Service alongside Freyr.

- `GET /health`: healthy only when the primary engine heartbeat is fresh (maximum age 180 seconds).
- `GET /v1/signals`: Freyr-compatible, HMAC-authenticated signal snapshot.
- `GET /v1/analysis/market-data`: HMAC-authenticated XAUUSD candle and order-book snapshot.
- HMAC nonce claims are persisted in PostgreSQL, not process memory.
- All reads fail closed if the database, worker, or market-data snapshot is missing or stale.

Required environment:
- `INSTANCE_CONNECTION_NAME`: Cloud SQL instance name in `project:region:instance` format.
- `DB_USER`, `DB_PASS`, `DB_NAME`: PostgreSQL credentials and database name.
- `GCP_SERVICE_ACCOUNT_JSON`: service-account JSON with Cloud SQL Client permission; keep it in encrypted Vercel environment variables.
- `FREYR_MODFLOW_SHARED_SECRET`: shared HMAC secret, at least 32 characters.

Enable the Cloud SQL Admin API and grant the service account the Cloud SQL Client role. The connector uses the public IP path; do not enable this service until the Cloud SQL instance and network access are provisioned.

Apply `database/migrations/0002_modflow_runtime.sql` before enabling this service.

**Not production-ready:** the ModFlow worker adapter has not yet been ported to write fresh heartbeat, signal outbox, trade state, and market-data snapshots. The API intentionally returns HTTP 503 until real engine state exists. It never fabricates signals.
