# Kiro usage log

## 2026-11-29: project setup and tombstone-lookup spec

**Steering** (`.kiro/steering/`, all `inclusion: always`)
- `product.md`: problem (Pew 2024 link-rot figures), users, the flow from Search to Export, features A–H, the judging criteria we target, non-goals.
- `tech.md`: stack and rules (server-only `lib/`, parameterized SQL, env vars documented in `.env.example`, a unit test for every lib function, property tests for URL logic).
- `structure.md`: folder layout, where routes, services, components and tests live, naming conventions, `proxy.ts` for Next 16.
- `design-system.md`: graveyard theme tokens with computed WCAG AA contrast ratios, typography, motion rules, the component vocabulary.
- `wayback-etiquette.md`: CDX, Availability and `id_` formats; max 3 concurrent requests, delays, User-Agent, caching, retries.
- `security.md`: untrusted HTML only on a separate origin in a sandbox with a CSP, SSRF rules, DNS pinning, private Blob, rate limits.
- `mcp-usage.md`: when to use each MCP server, and what to log here.

**Spec: tombstone-lookup** (`.kiro/specs/tombstone-lookup/`)
- `requirements.md` (EARS, 14 requirements): approved on the first pass, then revised after review: a 20-second deadline, at most one Wayback retry, partial results via the `archive` field, the `rate_limits` table, at most 2 snapshot checks, an optional Timeline table.
- `design.md`: approved after review rounds:
  1. Deadline helper, undici DNS pinning, partial results.
  2. Cache writes deferred with `after()`, `tldts` for the registrable domain, HMAC-SHA-256 for rate-limit IPs (confirmed).
  3. Database and storage moved to Neon + a private Vercel Blob store.
- `tasks.md`: 22 tasks, reordered so the demo path works first. P10, the windows-1252 fixture, the parent-domain nameserver walk and the Timeline table view are optional. P1–P9, the loopback SSRF test and the classification-order tests are required.

**Hooks** (`.kiro/hooks/`)
- `test-on-save`: runs `vitest related` for saved files in `lib/` and `app/api/`, and reports failures with a fix.
- `a11y-on-component-save`: reviews saved components against `design-system.md`.
- `readme-on-spec-change`: keeps the README Features table in sync with each spec's task status.
- `kiro-usage-log`: adds an entry here when a `tasks.md` gets newly completed tasks, including the MCP servers used.

**Repo**
- Scaffolded Next.js 16.4.6 (App Router, TypeScript strict, Tailwind v4). Pushed to the public repo `AtlasRoX/Revenant` (MIT) with `.kiro/` committed. Plan moved to `docs/plan.md`.

**MCP servers configured** (`.kiro/settings/mcp.json`, no secrets)
- Configured: playwright, context7, fetch (limited to `web.archive.org` and `archive.org`), neon (OAuth, `secrets=none`), vercel (OAuth), github (fine-grained token via env var), revenant (disabled until `mcp/` is built).
- Before writing the config, I checked each server's install command and URL against its docs and npm.
- Checked from the terminal: fetch starts with `--allowed-hosts` and rejects unknown flags; neon, vercel and github answer with 401, so they're reachable and waiting for sign-in.

## MCP log
- 2026-11-29 · context7.resolve-library-id / query-docs · checked the private `put`/`get` options and the credential order (token → OIDC + `BLOB_STORE_ID` → `BLOB_READ_WRITE_TOKEN`) in `@vercel/blob` · `design.md` storage section, `env.blobConfigured()`
- 2026-11-29 · context7.query-docs · checked `neon()` tagged templates, `sql.query(text, params)`, and `Client` over WebSockets for the multi-statement migration runner in `@neondatabase/serverless` · `design.md` db and migration sections
- 2026-11-29 · Kiro web fetch (built-in tool, not the fetch MCP server) · checked the Next.js 16 `proxy.ts` rename, the Vercel Blob private storage docs, the Neon driver docs and each MCP server's README · steering and `mcp.json`
- The fetch MCP server hasn't been used yet. Its first job is recording Wayback fixtures in task 11.1.
