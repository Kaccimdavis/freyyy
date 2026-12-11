# ModFlow headless engine extraction

This folder is a migration boundary for the actual ModFlow XAUUSD engine. It is **not** a Vercel Daemon: Vercel's documented Services product deploys request-driven services and does not provide a permanent daemon process.

The current ModFlow desktop engine owns continuous WebSocket feeds and in-memory order-flow state. It must run on a continuously available worker host unless the trading engine is deliberately redesigned and validated for bounded polling jobs.

Required extraction:
- reuse the real XAUUSD feed and decision pipeline; do not introduce placeholder signals;
- preserve the verified provider-to-XAUUSD mapping and execution-symbol mapping;
- disable ModFlow Telegram, desktop and direct subscriber notifications;
- publish a heartbeat only while the actual market feed and order book are fresh;
- persist event payloads, market snapshots and trade lifecycle state transactionally to Firebase SQL Connect / Cloud SQL PostgreSQL;
- use a PostgreSQL advisory lease so only one signal engine is active;
- handle feed reconnects, warm-up, SIGTERM and recovery from durable state;
- reject weekend, stale, duplicate, conflicting and invalid events before Freyr can publish them.

No worker process is shipped in this directory yet. The API remains fail-closed until the real engine adapter writes valid records.
