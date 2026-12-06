# ModFlow engine daemon

This directory is reserved for the cloud worker extracted from the ModFlow engine.

The desktop launcher cannot be copied into a daemon unchanged. The production worker must be headless and own only the XAUUSD pipeline, live-feed reconnect loop, state checkpoints, and PostgreSQL outbox writes.

Required behavior before adding a Dockerfile or enabling the daemon:
- run the actual ModFlow XAUUSD signal pipeline, not a placeholder generator;
- preserve the agreed XAUUSD provider/execution symbol mapping;
- disable ModFlow's Telegram and desktop notifications;
- publish a heartbeat only after the configured market feed and order book are genuinely fresh;
- persist event payloads and trade lifecycle state transactionally;
- use a PostgreSQL advisory lease so only one signal engine is active;
- handle SIGTERM and resume from durable state;
- reject weekend, stale, duplicate, conflicting, or invalid events before Freyr can publish them.

No worker process is shipped in this directory yet. The API remains fail-closed until the real engine adapter is ported and writes the heartbeat and event tables.
