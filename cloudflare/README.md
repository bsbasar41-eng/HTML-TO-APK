# APK Converter Studio — Cloudflare migration

This branch adds a Cloudflare Workers webhook + Queues implementation while leaving the original Python polling bot on `main` untouched.

## Architecture

- Telegram sends updates to `POST /telegram` (webhook).
- Worker validates Telegram's webhook secret header.
- Session data (including uploaded files) is stored in Workers KV for up to one hour.
- APK build requests are sent to a Cloudflare Queue consumer, not held open in the webhook request.
- The queue consumer calls the existing CreatorX build API and sends the resulting APK back to Telegram.

## Required Cloudflare resources

Create these resources in the same Cloudflare account:

1. A Workers KV namespace, then replace `REPLACE_WITH_KV_NAMESPACE_ID` in `wrangler.toml`.
2. A Queue named `apk-build-jobs`.
3. A dead-letter Queue named `apk-build-dlq`.

Deploy this Worker from the repository's `cloudflare/` directory (or configure the Worker build root to that directory).

## Required Worker secrets / variables

Set these as Worker secrets (never commit real values):

- `BOT_TOKEN`: Telegram BotFather token.
- `WEBHOOK_SECRET`: a random 32+ character secret containing only A-Z, a-z, 0-9, underscore, or hyphen.

Optional variable:

- `BUILD_API_URL`: defaults to `https://app-creator-x.ueu.workers.dev/api/v1/build`.

## Webhook setup

After deployment, set the Telegram webhook to:

`https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook`

with JSON body:

```json
{
  "url": "https://<YOUR-WORKER-SUBDOMAIN>.workers.dev/telegram",
  "secret_token": "<YOUR_WEBHOOK_SECRET>"
}
```

Do not paste the token or secret into GitHub, chat, or public screenshots.

## Routes

- `GET /health` — health check.
- `POST /telegram` — Telegram webhook; rejects requests without the configured secret header.

## Important deployment notes

- The original bot uses Python polling, Pillow, and in-memory sessions. This branch replaces that runtime with a JavaScript webhook worker and KV-backed sessions.
- The external APK build API is not owned by this repository. Its availability, limits, and response format must be verified before production use.
- The queue consumer is intended to keep long APK builds out of the short Telegram webhook request. Confirm your Cloudflare plan's Queue/Worker duration and payload limits for the size and duration of your actual builds.
- KV values are limited in size. This implementation caps website uploads at 10 MiB and icons at 6 MiB, with a combined upload cap.
- Builds are test APKs using the external service's temporary signing behavior. Do not promise app-store-ready or updateable APKs.
