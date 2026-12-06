# ModFlow API service

This is the stateless HTTP boundary for ModFlow in the unified Vercel deployment.

- `GET /health`: reports healthy only when the primary worker heartbeat is fresh (maximum age 180 seconds).
- `GET /v1/signals`: Freyr-compatible, HMAC-authenticated signal snapshot.
- HMAC nonce claims are persisted in PostgreSQL, not process memory.
- Signal snapshots fail closed if the database, worker, or market-data heartbeat is unavailable or stale.

Required environment:
- `DATABASE_URL`: Firebase SQL Connect / Cloud SQL PostgreSQL connection string.
- `FREYR_MODFLOW_SHARED_SECRET`: shared HMAC secret, at least 32 characters.

Apply `database/migrations/0002_modflow_runtime.sql` before enabling this service.

**Not production-ready yet:** the ModFlow worker has not been ported to write heartbeat, event outbox, and trade-state rows. Until that worker is implemented and tested, this API intentionally returns HTTP 503 rather than inventing or publishing signals.
