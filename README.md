# Revenant

The web forgets. Revenant remembers.

Paste a dead website URL. Revenant finds it in the Internet Archive, rebuilds it, can modernize it, and hosts it live again. Built with [Kiro](https://kiro.dev) for Kiroween 2026 (Resurrection category).

## Features

| Feature | Spec | Status | Tasks |
|---|---|---|---|
| Tombstone lookup | `.kiro/specs/tombstone-lookup/` | in progress | 21/22 |
| Exhumation crawler | `.kiro/specs/exhumation-crawler/` | planned | 0/12 |

## Setup

Requirements: Node.js 22 or newer, npm, and the [Vercel CLI](https://vercel.com/docs/cli) (`npm i -g vercel`).

1. **Install dependencies:** `npm install`.
2. **Create storage in Vercel.** In the Vercel dashboard, open the project and go to **Storage**:
   - **Create Database → Neon** and connect it to the project. This adds `DATABASE_URL`.
   - **Create Blob store**, choose **Private**, and connect it to the project. You can't change a store's access mode later. Connecting the store sets `BLOB_STORE_ID`, and Vercel provides an OIDC token. A `BLOB_READ_WRITE_TOKEN` is only needed for running outside Vercel; tick "Add a read-write token env var" if you want one.
3. **Pull the env vars locally:** run `vercel link`, then `vercel env pull .env.local`. Add the remaining values from `.env.example` (for example `RATE_LIMIT_SECRET`, generated with `openssl rand -hex 32`).
4. **Create the tables:** `npm run db:migrate`. It applies `db/migrations/*.sql` in order and records each file in `schema_migrations`, so running it again is safe.
5. **Run it:** `npm run dev`, then open <http://localhost:3000>.

Without `DATABASE_URL` or Blob credentials, development still runs: the Wayback cache and the rate limiter turn off with a warning. Production requires both.

## Tests

```bash
npm test           # Vitest + fast-check
npm run typecheck
```

Tests never call the network. Wayback responses come from `tests/fixtures/wayback/`.

## How it's built

Specs, steering docs, hooks and MCP config live in [`.kiro/`](.kiro). [`KIRO_USAGE.md`](KIRO_USAGE.md) logs how each Kiro feature was used.

## License

[MIT](LICENSE)
