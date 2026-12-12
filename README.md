# Nostr Push

A self-hosted Web Push notification service for Nostr applications, built on Cloudflare Workers and D1.

Nostr Push manages push subscriptions associated with Nostr public keys and delivers notifications requested by external services. Relay monitoring and notification generation are handled separately.

Each deployment serves a single application.

## Status

Under development.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the architecture and design decisions.

## Development

Use Node.js 24.22.0 or later in the 24.x series and npm. The project also supports the other Node.js versions listed in `package.json`. Cloudflare CLI and Vite+ are installed as project dependencies; no Cloudflare login is needed for local development or verification.

Install dependencies and start the local Workers development server:

```sh
npm ci
npm run dev
```

The application has no routes yet, so requests return 404.

To initialize the local D1 database, start the development server and run the initial migration once in another terminal:

```sh
curl -sS http://localhost:5173/cdn-cgi/local/explorer/api/d1/database/DB-nostr-push/raw \
  -H 'Content-Type: application/json' \
  --data "$(node -e 'process.stdout.write(JSON.stringify({sql:require("fs").readFileSync("migrations/0001_create_subscriptions_table.sql", "utf8")}))')"
```

This applies the SQL to the development server's local database without recording migration history. The local database persists across server restarts. The test suite applies migrations separately to its isolated database.

Run the checks and build locally:

```sh
npm run check                          # Generate Workers types, then check formatting, lint, and types
npm run typecheck                      # Generate Workers types, then check types
npm run format                         # Format files
npm test                               # Run tests once
npm run build                          # Build the Worker
```

For a future deployment, use Cloudflare Workers Builds with GitHub integration. GitHub Actions runs verification only.
