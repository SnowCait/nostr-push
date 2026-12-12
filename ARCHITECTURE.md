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

Repeated registration must not create duplicate records.

Subscription registration and removal are authenticated using [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md). Requests containing a body must include a valid payload hash.

The authenticated public key determines the subscription owner. Users' Nostr private keys are never required by the service.

## Notification delivery

External notification producers submit authenticated delivery requests specifying a recipient's Nostr public key and notification payload.

Nostr Push delivers the payload to all registered subscriptions associated with that public key using Web Push and VAPID.

Subscriptions confirmed to have expired or become permanently invalid are removed.

The VAPID public key is publicly accessible. Delivery requests require a bearer token shared only with trusted notification producers.

## Security

- Validate push endpoints to prevent server-side request forgery (SSRF).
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

- Supported push endpoints and SSRF prevention
- Subscription lifecycle when switching accounts
- Notification payload format
- Partial delivery failure handling
