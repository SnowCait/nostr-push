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
- Delivery API token
- Allowed application origin

## Subscription management

Subscriptions are associated with Nostr public keys.

An account can have multiple subscriptions. Each subscription is identified by the combination of its owner's public key and push endpoint.

`POST /subscriptions` registers or updates a subscription from a browser `PushSubscription.toJSON()` object. `DELETE /subscriptions` removes the subscription identified by its endpoint and succeeds if it is absent. Both accept JSON and return 204 on success, 400 for invalid input, and 401 for authentication failure. Repeated registration updates encryption keys without creating duplicate records. Other public keys using the same endpoint are unaffected.

Clients manage which accounts receive notifications. Switching accounts does not automatically remove existing subscriptions.

Subscription registration and removal are authenticated using [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md). Requests containing a body must include a valid payload hash.

The authenticated public key determines the subscription owner. Users' Nostr private keys are never required by the service.

## Notification delivery

External notification producers submit authenticated delivery requests specifying a recipient's Nostr public key and notification payload.

Nostr Push delivers the payload to all registered subscriptions associated with that public key using Web Push and VAPID.

Subscriptions confirmed to have expired or become permanently invalid are removed.

The VAPID public key is publicly accessible. Delivery requests require a bearer token shared only with trusted notification producers.

## Security

- Restrict push endpoints to HTTPS on the standard port, without user information or fragments. Allowed hosts are `fcm.googleapis.com`, `updates.push.services.mozilla.com`, subdomains of `push.apple.com`, and subdomains of `notify.windows.com`. Delivery must also control redirects to prevent SSRF.
- Restrict cross-origin browser requests to the configured application origin.
- Store the VAPID private key and delivery API token using [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
- Exclude subscription endpoints, subscription secrets, and credentials from logs.

## Technology

| Purpose | Technology |
|---|---|
| Language | TypeScript |
| Package manager | npm |
| Runtime | Cloudflare Workers |
| Development and deployment | Cloudflare CLI (cf) |
| HTTP framework | Hono |
| Storage | Cloudflare D1 |
| Database access | D1 Workers Binding API |

### Library candidates

- [@block65/webcrypto-web-push](https://github.com/block65/webcrypto-web-push) for Web Push encryption and VAPID authentication.
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools) for NIP-98 authentication.

## Open questions

- Notification payload format
- Partial delivery failure handling
