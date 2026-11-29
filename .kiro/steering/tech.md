---
inclusion: always
---

# Tech

## Stack
| Area | Choice |
|---|---|
| Framework | Next.js App Router, TypeScript with `"strict": true` |
| Styling | Tailwind CSS (v4, tokens via `@theme` in `app/globals.css`) |
| Hosting | Vercel |
| Database | Neon Postgres via `@neondatabase/serverless`: `neon()` over HTTP for app queries; `Client` over WebSockets only in `scripts/db-migrate.mts` |
| File storage | Vercel Blob, **private store**, via `@vercel/blob` (resurrected HTML, assets, cached Wayback bodies) |
| HTML processing | cheerio |
| Accessibility scoring | axe-core |
| Export | JSZip |
| Concurrency | p-limit |
| AI | Claude API (`@anthropic-ai/sdk`), latest Sonnet, model ID from env |
| Tests | Vitest + fast-check |
| MCP | `@modelcontextprotocol/server` v2 (stdio via `@modelcontextprotocol/server/stdio`) for `mcp/`; `mcp-handler` v2 for the remote `/api/mcp` route; `zod` v4 for tool schemas. `mcp-handler` 2.x requires SDK v2; don't mix it with `@modelcontextprotocol/sdk` 1.x |
| HTML sanitizing (app UI only) | `isomorphic-dompurify` |
| SSRF-safe HTTP | `undici` (`Agent` with a custom `connect.lookup` for DNS pinning in `lib/safe-fetch.ts`) |
| Domain parsing | `tldts` (registrable domain via the Public Suffix List) |
| Background work | `after()` from `next/server`, wrapped by `lib/background.ts`. Cache writes and other non-urgent I/O never block a response |

Use npm. Do not add other dependencies without stating why in the spec's design doc.

## Rules
- **Server-only code lives in `lib/`.** Every module that touches secrets, the database, storage, the network or Claude starts with `import "server-only";`. Client components never import from these modules.
- **No secrets client-side.** Only non-secret values may use the `NEXT_PUBLIC_` prefix. `DATABASE_URL`, the Blob credentials, `RATE_LIMIT_SECRET` and the Claude key are read only in server code.
- **Parameterized SQL only.** Use the `neon()` tagged template (`` sql`... ${value}` ``) or `sql.query(text, [params])`. Never build SQL by concatenating strings. The only place raw SQL text runs is the migration runner, and only on files from `db/migrations/`.
- **Database access lives in `lib/db.ts`**: one lazily created Neon client. It maps snake_case rows to camelCase types and is the only module that imports `@neondatabase/serverless` (apart from the migration script).
- **Blob access lives in `lib/storage.ts`**: `putObject`, `getObject` and `deleteObject` over `@vercel/blob`, always `access: "private"`. It is the only module that imports `@vercel/blob`.
- **Env vars are documented in `.env.example`** with a one-line comment each. Adding, renaming or removing an env var means updating `.env.example` in the same change. Read env through one typed, validated module (`lib/env.ts`) that fails fast on missing values.
- **Every exported `lib/` function has unit tests.**
- **URL logic has property-based tests** (fast-check): normalization, link rewriting, same-domain checks, slug generation, SSRF guard. Required properties include: rewrite is idempotent; rewritten internal links never point outside `/r/[slug]/`; normalize is idempotent.
- **Tests never hit the network.** Mock `fetch`; use recorded fixtures in `tests/fixtures/`.
- Route handlers that use cheerio, axe-core or JSZip run on the Node.js runtime (`export const runtime = "nodejs"`).
- Validate every API request body and query at the route boundary before calling `lib/`.
- Prefer Server Components; add `"use client"` only for interactive components.
- No `any`. Use `unknown` and narrow.

## Jobs and serverless limits
Resurrection runs as step-wise jobs. `POST /api/jobs/[id]/step` does one chunk of work within a time budget (`STEP_BUDGET_MS`), saves progress to `jobs.queue` / `jobs.log`, and returns. The client keeps calling until `phase = done`. Each step must be safe to retry.

## Claude usage
- Model ID from `ANTHROPIC_MODEL`. Reborn capped at `REBORN_MAX_PAGES` (default 10) per site.
- Archived HTML is untrusted input to the model. Put it in a clearly delimited data block; the model has no tools.
- Reborn prompt rules: keep all original text, invent nothing, write alt text for images. Every Reborn page gets a fidelity score.

## Open decision
axe-core needs a DOM. Running it in jsdom on the server is unreliable for some rules (e.g. `color-contrast`). Decide in the `reborn-mode` spec between jsdom on the server and running axe inside the sandboxed page on the content origin.

## Env vars (expected in `.env.example`)
`NEXT_PUBLIC_APP_URL`, `CONTENT_ORIGIN`, `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN` (or Vercel OIDC: `VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID`, set by Vercel when the store is connected), `RATE_LIMIT_SECRET`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `REBORN_MAX_PAGES`, `STEP_BUDGET_MS`, `REVENANT_REPO_URL`, `WAYBACK_MAX_CONCURRENCY`, `WAYBACK_MIN_DELAY_MS`. The MCP package has its own `mcp/.env.example` with `REVENANT_API_URL`.
