# Architecture

## Responsibilities

| Component | Responsibility |
|---|---|
| Client application | Notification permissions, subscription registration and removal, notification presentation |
| Notification producer | Relay monitoring, notification filtering, deduplication, and content generation |
| Nostr Push | Subscription storage, authentication, and Web Push delivery |
| Browser push service | Delivery of push messages to the client |

## Deployment

Each application has an independent deployment consisting of:

- Cloudflare Worker
- D1 database
- VAPID key pair
- API token
- Allowed application origin

## Subscription management

Subscriptions are associated with Nostr public keys.

An account can have multiple subscriptions. Each subscription is identified by the combination of its owner's public key and push endpoint.

`POST /subscriptions` registers or updates a subscription from a browser `PushSubscription.toJSON()` object. `DELETE /subscriptions` removes the subscription identified by its endpoint and succeeds if it is absent. Both accept JSON and return 204 on success, 400 for invalid input, and 401 for authentication failure. Repeated registration updates encryption keys without creating duplicate records. Other public keys using the same endpoint are unaffected.

Clients manage which accounts receive notifications. Switching accounts does not automatically remove existing subscriptions.

Subscription registration and removal are authenticated using [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md). Requests containing a body must include a valid payload hash.

The authenticated public key determines the subscription owner. Users' Nostr private keys are never required by the service.

## Notification delivery

Trusted notification producers send `POST /push` with bearer-token authentication and a JSON body containing a recipient's 64-character lowercase hexadecimal `pubkey` and a `payload` JSON object. The optional `ttl` is a nonnegative safe integer in seconds; it defaults to 86,400 and may be zero. The payload has no application-specific schema.

The serialized payload must be at most 3,993 UTF-8 bytes. [RFC 8291 §4](https://www.rfc-editor.org/rfc/rfc8291.html#section-4) does not require push services to support encrypted payloads larger than 4,096 bytes; this is not an absolute protocol limit. Subtracting the 86-byte encryption header, one-byte padding delimiter, and 16-byte AES-GCM authentication tag leaves 3,993 bytes of plaintext. The adopted Web Push library also enforces this limit. The API validates the size before subscription lookup so oversized payloads return HTTP 400 instead of individual delivery failures, including when no subscriptions exist.

Nostr Push synchronously sends the payload to all subscriptions for the public key using Web Push and VAPID. A completed request returns HTTP 200 with `delivered`, `expired`, and `failed` counts, including zero counts when there are no subscriptions. `delivered` counts requests accepted by push services; it does not guarantee device delivery. Responses with status 404 or 410 remove the affected subscription and increment `expired`. Individual encryption, delivery, or expired-subscription deletion failures increment `failed` without stopping remaining deliveries; a completed request still returns 200. Invalid input and malformed Authorization headers return 400. Missing Authorization headers and mismatched tokens return 401. Missing or empty required settings, failure to derive the VAPID public key, and subscription lookup failures return 500.

The delivery API uses the `API_TOKEN`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` Worker bindings. The API token authenticates trusted external services, including notification producers. The VAPID public key is derived from the private key and requires no separate setting. Clients can retrieve it without authentication, subject to Origin validation, from `GET /vapid-public-key`, which returns the Base64URL-encoded key as `text/plain` with HTTP 200. A missing, empty, or unusable private key returns HTTP 500.

## Security

- Restrict push endpoints to HTTPS on the standard port, without user information or fragments. Allowed hosts are `fcm.googleapis.com`, `updates.push.services.mozilla.com`, subdomains of `push.apple.com`, and subdomains of `notify.windows.com`. Web Push delivery must not follow HTTP redirects.
- Require an exact match with the single configured `ALLOWED_ORIGIN` for `GET /vapid-public-key`, `POST` and `DELETE /subscriptions`, and their OPTIONS preflights. Missing or mismatched Origin headers return 403; missing or empty configuration returns 500. Hono CORS supplies response headers and handles permitted preflights before NIP-98 authentication. `POST /push` remains outside this restriction. Non-browser clients can forge Origin headers, so this check does not replace authentication.
- Store the VAPID private key and API token using [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
- Exclude subscription endpoints, subscription secrets, and credentials from logs.

## Technology

| Purpose | Technology |
|---|---|
| Language | TypeScript |
| Package manager | npm |
| Runtime | Cloudflare Workers |
| Development and deployment | Cloudflare CLI (cf) |
| HTTP framework | Hono |
| NIP-98 authentication | [nostr-tools](https://github.com/nbd-wtf/nostr-tools) |
| Storage | Cloudflare D1 |
| Database access | D1 Workers Binding API |
| Web Push | [@block65/webcrypto-web-push](https://github.com/block65/webcrypto-web-push) |
