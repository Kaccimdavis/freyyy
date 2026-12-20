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

## 4. Vercel Cron schedule

The repository's `vercel.json` uses Vercel Schedules to call `GET /api/cron/alerts` every 15 minutes. This cadence works on Hobby as well as Pro and tolerates the Hobby plan's 15-minute scheduling jitter. Vercel Cron sends the `Authorization: Bearer <CRON_SECRET>` header automatically when the Production `CRON_SECRET` environment variable is configured.

Two daily Vercel Cron fallback routes also invoke the same alert handler at 05:00 and 17:00 UTC. These are Kampala's 08:00 morning and 20:00 evening windows. The report slot accepts any minute within the matching hour to tolerate Hobby Cron timing. The same endpoint creates weekly performance reports during the Saturday 08:00 and Sunday 20:00 windows in each user's saved timezone. The 15-minute schedule is intentional: it supports different user timezones and the report window accepts any invocation during the matching local hour. Report creation is idempotent, so repeated calls do not create duplicate weekly reports. Do not add a second external scheduler unless the Vercel Cron schedule is unavailable.

## 5. Register each phone/browser

After the deployment is live:

1. Open Freyr on the device.
2. Open Settings → Notifications.
3. Enable **Background push notifications** and allow the browser permission.
4. Tap **Send test**.
5. Lock the phone and verify the “Freyr push test” notification arrives.

Each browser/device must enable push separately. If using iPhone, add the website to the Home Screen and open the installed web app before enabling push; iOS Web Push is available to Home Screen web apps on supported iOS versions.

## 6. Verify the scheduler

Use cron-job.org's **Test run**. A successful response from the endpoint contains `ok: true`, `scannedUsers`, `createdAlerts`, `sentPush`, and `pushConfigured: true`.

If the response is `401`, check the Authorization header. If `pushConfigured` is false, check the VAPID environment variables and redeploy. If `sentPush` is zero, verify that the device has registered a subscription and that its browser notification permission is granted.


## Delivery and retry behavior

- A PostgreSQL advisory lock prevents overlapping scheduled scans.
- Each alert/device pair is claimed and tracked independently. Temporary failures retry on a later scan; expired endpoints (404/410) are removed.
- Current category preferences and the master browser-notification switch are checked before delivery.
- Web Push is an at-least-once transport: if the provider accepts a push and the server crashes before recording success, a later retry can still produce a duplicate. The notification tag reduces visible duplicates in supporting browsers, but true exactly-once delivery cannot be guaranteed across that failure window.
- Keep the cron interval at five minutes. A stale delivery claim older than two minutes can be reclaimed after an interrupted run.
