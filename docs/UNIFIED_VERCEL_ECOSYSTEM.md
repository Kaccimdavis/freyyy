# Unified Freyr + ModFlow deployment architecture

Status: integration design, not production configuration.

## Target

One Vercel project and one deployment URL, with three independently built runtime components:

1. `.` — existing Next.js Freyr product and user-facing APIs remain at the repository root initially. Do not move the app into `apps/freyr` as part of the first migration.
2. `services/modflow-api` — Python FastAPI service for authenticated health, signal snapshots, event ingestion and lifecycle reads.
3. `daemons/modflow-engine` — Python container worker that runs the ModFlow market-data and analysis loop.

Vercel Services routes HTTP requests to the Next.js and FastAPI services. The ModFlow engine runs as a Vercel Daemon and communicates outbound to the API service using a private service binding. Daemons do not accept inbound HTTP traffic.

## Single source of trading decisions

- ModFlow is the only signal-generation and trade-management engine.
- Freyr validates, publishes, journals, displays and notifies.
- Freyr's retired/local signal generation must remain disabled for live publication.
- ModFlow-originated alerts stay disabled; Freyr owns subscriber notifications.
- No fallback publication if ModFlow is offline, stale, unhealthy or unauthenticated.

## Persistent data

The existing hosted ModFlow implementation uses SQLite for its event outbox, trade state, nonce claims, and the wider order-flow database. It also expects a persistent mounted disk.

Vercel Daemons do not provide persistent local filesystem storage. Therefore the SQLite stores cannot be used as production state on Vercel. Move durable state to Firebase SQL Connect / its Cloud SQL for PostgreSQL database, using PostgreSQL transactions and unique constraints for:
- signal/event outbox and idempotency keys;
- active trade state and lifecycle checkpoints;
- HMAC nonce claims with expiry;
- milestone deduplication;
- market-data health and worker heartbeat;
- candle, tick and analytics history where the product requires durable retention.

Do not persist every raw tick to a document database by default. Define retention and sampling/aggregation policies first; keep hot tick processing in memory and persist the required history to SQL.

## Runtime boundaries

- The FastAPI service is stateless and uses the external SQL database.
- The daemon owns the long-lived WebSocket feeds and ModFlow processing loop.
- The daemon must reconnect safely, checkpoint state transactionally, handle SIGTERM, and resume from durable state after restart.
- The API exposes authenticated read-only signal state to Freyr. It must never accept Freyr-generated trade candidates or let Freyr change entry/SL/TP.
- Freyr calls the ModFlow API through a private Vercel service binding. The daemon writes events to the PostgreSQL outbox; the API reads committed state from PostgreSQL. Outbox polling remains the recovery path.
- Keep one engine instance initially. Use a database-backed lease/leader lock to prevent duplicate signal engines during rollouts.

## Vercel project layout

The existing Vercel project is `freyyy`, linked to `Kaccimdavis/freyyy` and owned by the `Freyr` team. Its current project framework is `nextjs`. Keep this unchanged until the service layout builds locally. Vercel's current `services` configuration supports multiple independently built services in one project. Services is documented as beta on all plans. Daemons are a separate public-beta capability with their own limits. Verify the team's actual Daemon entitlement and quotas before enabling them.

The first monorepo layout keeps Freyr at the repository root to avoid a risky bulk move of the working UI:

- `.` — existing Freyr Next.js app.
- `services/modflow-api/` — stateless Python FastAPI service.
- `daemons/modflow-engine/` — containerized ModFlow worker.
- `database/migrations/` — SQL migrations for the shared PostgreSQL store.

Configuration is intentionally not applied yet. The following is the target shape based on the current Vercel Services and Daemons configuration model; validate it with `vercel dev` and a preview build before changing the Vercel project framework:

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
  "daemons": {
    "modflow-engine": {
      "root": "daemons/modflow-engine",
      "entrypoint": "Dockerfile",
      "command": ["python", "-m", "modflow_worker"]
    }
  },
  "rewrites": [
    { "source": "/(.*)", "destination": { "service": "freyr" } }
  ]
}
```

The ModFlow API is private by default. Freyr calls it through the service binding. Do not expose the API publicly unless a concrete external integration requires it. The daemon does not serve HTTP traffic; it consumes work and persists state through PostgreSQL. Do not assume daemon filesystem persistence, inbound HTTP, or autoscaling.

## Migration sequence

1. Preserve the existing Freyr production project and domains.
2. Create a monorepo integration branch. Keep the existing ModFlow repository and branch intact as source of truth until cutover.
3. Import only the ModFlow runtime package, tests, and locked dependencies needed by the hosted engine; exclude desktop UI/build artifacts and unrelated instruments.
4. Split the current FastAPI lifespan-bound engine into a dedicated daemon worker plus stateless API service.
5. Replace SQLite persistence with PostgreSQL through Firebase SQL Connect/Cloud SQL; add migrations, transactional outbox, idempotency and lease locks.
6. Add Vercel Services + Daemon configuration and internal service bindings.
7. Test feed reconnects, historical warm-up, stale-feed rejection, duplicate delivery, signal immutability, SL/TP lifecycle, worker restart, and database recovery.
8. Deploy preview, verify health and full signal lifecycle with no live subscriber publication.
9. Cut over only after explicit approval. Do not modify production domains, secrets, or current Freyr UI during the build phase.

## Release gates

- TypeScript typecheck and production build pass.
- Python tests, lint, dependency audit, and container build pass.
- API and daemon start independently.
- Only one worker lease can be active.
- Health reports the live source and tick/order-book freshness.
- HMAC request/response verification and nonce replay rejection pass.
- Every event is idempotent and durable before delivery.
- No publication occurs when feed, worker, API, or database health is degraded.
- Existing Freyr UI and current production behavior remain unchanged until approved cutover.

## Known platform constraints to verify

- Vercel Services and Daemons are beta products.
- Daemons run in production, do not accept inbound HTTP/TCP, and do not include persistent local storage.
- The current Vercel team is on Hobby. Confirm Daemons and the required resource budget are available for this team before relying on them.
- A Vercel Daemon restart is normal. Durable state must live outside the worker filesystem.
