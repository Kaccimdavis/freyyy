# FREYR

Trading research workspace built with Next.js and PostgreSQL. The application uses its existing Hyperliquid gold reference, Yahoo Finance reference feeds, and the Forex Factory weekly calendar.

## Scheduling

In-app monitoring checks open workspaces while the app is open. Signal read and write paths enforce the three-hour deadline regardless of monitor availability, preserving the original levels. For unattended monitoring and prediction publishing, configure `FREYR_CRON_SECRET` and have a trusted scheduler send `POST /api/maintenance` with `Authorization: Bearer <FREYR_CRON_SECRET>`. The endpoint is unavailable without configuration. Alerts are indicative observations, not broker executions. Browser notifications depend on browser permission and require Freyr to be open.

News records only directional calls issued before release. It checks a fixed two-hour reaction window using completed gold candles. Missing candles are not scored. The archive is not backfilled.

## Chart reviews

The multi-timeframe analyst retrieves live XAUUSD candles and order-book data directly from hosted ModFlow, then evaluates 4H, 1H, 15M and 5M with deterministic market-structure and order-flow rules. Screenshot OCR and external vision APIs are not used. Exchange aggressor-side buy/sell volume is used when supplied; candle-close estimates are explicitly identified and cannot satisfy the verified execution-flow gate. Stale or incomplete market data, missing live order-book depth, conflicting direction, or invalid trade geometry returns NO TRADE.

Set `FREYR_SUPPORT_EMAIL` to publish the real deployment operator’s contact on the legal and help pages. This version has no built-in checkout or refund processing.

## Development

Apply the Drizzle schema to PostgreSQL with `npx drizzle-kit push`, then build with `npm run build`. For pure signal and news rule checks, run `node --disable-warning=ExperimentalWarning --test tests/policies.mjs` on Node 22 or later.
