# Unified Freyr + ModFlow deployment architecture

Status: implementation plan. Production remains unchanged.

## Correct runtime boundary

- Freyr remains the existing Next.js app at the repository root.
- ModFlow's HTTP API can be added as a private FastAPI Vercel Service in the same Vercel project using Vercel Services and a service binding.
- The actual ModFlow market-data engine is a continuous process: it owns Hyperliquid WebSocket trade and L2 streams, order-flow state, reconnect logic and warm-up. Vercel Services are request-driven deployments, not an always-on worker host. Vercel Functions have bounded invocation duration and cannot act as a permanent WebSocket server.
- Therefore the reliable production design is: Freyr + ModFlow API in one Vercel project; the headless ModFlow feed/engine runs on an always-on worker host and writes durable state to Firebase SQL Connect / Cloud SQL PostgreSQL. The API reads that state and Freyr calls it privately. Do not pretend a scheduled function is a continuous tick feed.
- If the user insists that every process must run on Vercel, the engine must be redesigned as bounded polling jobs and the signal-quality impact of losing continuous tick/order-book state must be measured before it can be approved. Do not silently substitute polling for the current order-flow engine.

## Trading authority

- ModFlow remains the only signal-generation and trade-management engine.
- Freyr validates the authenticated contract, publishes, journals, displays and notifies.
- No Freyr-side signal generation or fallback publication.
- ModFlow-originated notifications remain disabled; Freyr owns subscriber notifications.
- No publication if ModFlow, feed, API or database health is unavailable or stale.
- Preserve XAUUSD-only trading and the user's approved publication filters and lifecycle rules.

## Data contract and persistence

Use Firebase SQL Connect's Cloud SQL PostgreSQL as the durable shared state store. Replace SQLite runtime state before moving the live engine. Use transactions and unique constraints for:
- signal/event outbox and idempotency keys;
- active trade state and lifecycle checkpoints;
- HMAC nonce claims with expiry;
- milestone deduplication;
- worker heartbeat and source freshness;
- candle/order-book snapshots and explicitly retained analytics history.

Do not persist every raw tick by default. Keep hot tick processing in memory and persist only what the engine needs to recover and what the product needs to display or audit.

## Vercel project layout

The current project is `freyyy`, connected to `Kaccimdavis/freyyy`. Keep the Next.js application at the repository root. Vercel Services is in Beta and allows the frontend and FastAPI API to build and deploy together.

Target Vercel service configuration, only after local validation and confirmation that the project has Services access:

```json
{
  "services": {
    "freyr": {
      "root": ".",
      "framework": "nextjs",
      "bindings": [
        {
          "type": "service",
          "service": "modflow-api",
          "format": "url",
          "env": "MODFLOW_INTERNAL_URL"
        }
      ]
    },
    "modflow-api": {
      "root": "services/modflow-api",
      "framework": "fastapi",
      "entrypoint": "main:app"
    }
  },
  "rewrites": [
    { "source": "/(.*)", "destination": { "service": "freyr" } }
  ]
}
```

The API has no public rewrite and is reachable from Freyr only through its private service binding. The binding provides network reachability, not application authorization; retain HMAC authentication. Do not add a fictional `daemons` block: Vercel's documented Services configuration does not provide a permanent daemon runtime.

The Vercel project framework must be changed to Services in project settings before enabling this configuration. Do not change the production project setting until the full monorepo preview is validated.

## Migration sequence

1. Preserve the approved Freyr UI and production deployment.
2. Extract only the real XAUUSD headless ModFlow pipeline; exclude desktop UI, Telegram notifications and unrelated instruments.
3. Replace SQLite runtime state with Firebase SQL Connect / Cloud SQL PostgreSQL, including migrations, transactional outbox and a database-backed single-worker lease.
4. Deploy the headless engine on a continuously running worker host; keep the stateless authenticated API in Vercel Services.
5. Connect Freyr to the private API binding and remove the old public Render URL only after preview verification.
6. Test feed reconnects, warm-up, stale-feed rejection, duplicate delivery, immutable entry/SL/TP, trade lifecycle, worker restart and database recovery.
7. Verify full preview signal lifecycle with subscriber push disabled.
8. Cut over only with explicit approval.

## Release gates

- TypeScript typecheck and production build pass.
- Python tests, lint, dependency audit and worker image build pass.
- The worker uses the real ModFlow pipeline, not placeholder signal logic.
- Exactly one worker lease is active.
- Health proves the source and tick/order-book freshness.
- HMAC verification and nonce replay rejection pass.
- Events are durable and idempotent before Freyr consumes them.
- Stale or degraded feeds block signal publication.
- Existing Freyr UI and production behavior remain unchanged until approved.
