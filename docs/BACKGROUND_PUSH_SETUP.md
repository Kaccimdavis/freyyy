# Freyr background push alerts — deployment setup

## 1. Database

Apply the explicit, idempotent migration to the **Production Neon database**. First verify that `DATABASE_URL` points to the Production database:

```powershell
psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f .\database\migrations\0001_background_push.sql
```

The migration adds `alerts.push_sent_at`, creates `push_subscriptions`, and creates `push_deliveries`. The delivery table records each alert/device pair so successful devices are not retried when another device fails. It does not recreate or delete existing application tables.

## 2. Generate server secrets

Generate a random cron secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Generate VAPID keys:

```powershell
npx web-push generate-vapid-keys --json
```

Keep the VAPID private key and cron secret private. Never commit them or expose them in browser code.

## 3. Vercel environment variables

In Vercel → Freyr project → Settings → Environment Variables, add these for **Production**:

- `CRON_SECRET` — the random value generated above
- `VAPID_PUBLIC_KEY` — generated VAPID public key
- `VAPID_PRIVATE_KEY` — generated VAPID private key
- `VAPID_SUBJECT` — `mailto:support@freyrai.com`

Keep the existing `DATABASE_URL`. Redeploy Production after adding the variables.

## 4. Vercel scheduler

The repository's `vercel.json` calls `GET /api/cron/alerts` every 15 minutes. The weekly performance report is assigned three pseudo-random hours on both Saturday and Sunday for each user, based on the user's timezone and the current week. The three alerts are spread across morning, afternoon and evening windows, with a randomized hour in each window. Times are based on each user's timezone and date. Each of the six daily slots is sent once.

Vercel Cron sends the `Authorization: Bearer <CRON_SECRET>` header automatically when the Production `CRON_SECRET` environment variable is configured. Report creation is idempotent, so repeated scheduler calls do not create duplicate reports.

## 5. Register each phone/browser

After the deployment is live:

1. Open Freyr on the device.
2. Open Settings → Notifications.
3. Enable **Background push notifications** and allow the browser permission.
4. Tap **Send test**.
5. Lock the phone and verify the “Freyr push test” notification arrives.

Each browser/device must enable push separately. If using iPhone, add the website to the Home Screen and open the installed web app before enabling push; iOS Web Push is available to Home Screen web apps on supported iOS versions.

## 6. Verify the scheduler

A successful response from the endpoint contains `ok: true`, `scannedUsers`, `createdAlerts`, `sentPush`, and `pushConfigured: true`.

If the response is `401`, check the Authorization header. If `pushConfigured` is false, check the VAPID environment variables and redeploy. If `sentPush` is zero, verify that the device has registered a subscription and that its browser notification permission is granted.

## Delivery and retry behavior

- A PostgreSQL advisory lock prevents overlapping scheduled scans.
- Each alert/device pair is claimed and tracked independently. Temporary failures retry on a later scan; expired endpoints (404/410) are removed.
- Current category preferences and the master browser-notification switch are checked before delivery.
- Web Push is an at-least-once transport: if the provider accepts a push and the server crashes before recording success, a later retry can still produce a duplicate. The notification tag reduces visible duplicates in supporting browsers, but true exactly-once delivery cannot be guaranteed across that failure window.
