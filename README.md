# Nostr Push

A self-hosted Web Push notification service for Nostr applications, built on Cloudflare Workers and D1.

Nostr Push manages push subscriptions associated with Nostr public keys and delivers notifications requested by external services. Relay monitoring and notification generation are handled separately.

Each deployment serves a single application.

## Status

Under development.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the architecture and design decisions.

## Subscription API

`POST /subscriptions` registers or updates a browser `PushSubscription.toJSON()` object. It requires an HTTPS `endpoint` and `keys` containing Base64URL `p256dh` and `auth` values; `expirationTime` and other properties are ignored. `DELETE /subscriptions` accepts a JSON object containing `endpoint` and succeeds even if the subscription does not exist.

Both routes require a matching `Origin` header and NIP-98 authentication, including a payload hash of the exact request body. The authenticated public key owns the subscription. Successful requests return `204`; invalid input returns `400` and authentication failures return `401`.

Endpoints must use HTTPS on the standard port, without user information or a fragment. Supported hosts are `fcm.googleapis.com`, `updates.push.services.mozilla.com`, subdomains of `push.apple.com`, and subdomains of `notify.windows.com`.

## VAPID public key

`GET /vapid-public-key` returns the Base64URL-encoded VAPID public key as `text/plain` with HTTP 200. Requests must include a matching `Origin` header; authentication is not required. A missing, empty, or unusable `VAPID_PRIVATE_KEY` returns HTTP 500.

## Delivery API

`POST /push` synchronously sends a notification to subscriptions owned by the given public key. Authenticate with `Authorization: Bearer <token>` and send JSON:

```json
{
	"pubkey": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
	"payload": { "title": "New notification", "body": "Someone mentioned you." },
	"ttl": 86400
}
```

The public key must be 64 lowercase hexadecimal characters. `payload` is a JSON object with a maximum serialized UTF-8 size of 3,993 bytes. `ttl` is an optional nonnegative safe integer in seconds, defaulting to 86,400; zero is permitted. The response is `200` with `delivered`, `expired`, and `failed` counts, including when no subscriptions exist. `delivered` counts acceptance by push services, not receipt by devices. Invalid input or a malformed Authorization header returns `400`; a missing header or mismatched token returns `401`. Missing or empty required settings, an unusable VAPID private key, and subscription lookup failures return `500`. Individual encryption, delivery, or expired-subscription deletion failures increment `failed`; the completed request still returns `200`.

Configure the Worker bindings `API_TOKEN`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`. Use an API token for trusted external services that is compatible with the Bearer token syntax, a Base64URL-encoded VAPID private key, and a VAPID contact subject such as a `mailto:` URL. The VAPID public key is derived from the private key and does not require a separate setting. For local development, put these values in an untracked `.dev.vars` file; configure Workers secrets for deployment. Do not commit credentials.

## Browser origins

Set `ALLOWED_ORIGIN` to the single application origin in the build process environment; for a nostter deployment, use `https://nostter.app`. The Worker embeds this value as a text binding. For local development, set the environment variable before starting `npm run dev`; set it in the Workers Builds build environment for deployment. Wildcards and multiple origins are not supported.

`GET /vapid-public-key`, `POST /subscriptions`, `DELETE /subscriptions`, and their preflight requests require an exact `Origin` match. A missing or mismatched Origin returns `403`; a missing or empty `ALLOWED_ORIGIN` returns `500`. Allowed preflights return CORS headers without requiring NIP-98 authentication. Origin validation does not replace authentication: non-browser HTTP clients can forge the header. The server-to-server `POST /push` is not subject to this restriction.

## Development

Use Node.js 24.22.0 or later in the 24.x series and npm. The project also supports the other Node.js versions listed in `package.json`. Cloudflare CLI and Vite+ are installed as project dependencies; no Cloudflare login is needed for local development or verification.

Install dependencies and start the local Workers development server:

```sh
npm ci
npx cf d1 migrations apply 00000000-0000-4000-8000-000000000002 --local
ALLOWED_ORIGIN=https://example.com npm run dev
```

Run the migration command again whenever migrations change. The UUID identifies the local database in development mode only. The command records applied migrations, and the local database persists across server restarts. The test suite applies migrations separately to its isolated database.

Run the checks and build locally:

```sh
npm run check                          # Generate Workers types, then check formatting, lint, and types
npm run typecheck                      # Generate Workers types, then check types
npm run format                         # Format files
npm test                               # Run tests once
npm run build                          # Build the Worker
```

For a future deployment, use Cloudflare Workers Builds with GitHub integration and configure a custom domain in the Cloudflare dashboard. GitHub Actions runs verification only.
