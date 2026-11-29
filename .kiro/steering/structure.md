---
inclusion: always
---

# Structure

## Layout
Items marked *(added)* are not in plan section 9 but are needed by the rules in `tech.md` and `security.md`.

```
/
  .kiro/
    steering/    product.md tech.md structure.md design-system.md wayback-etiquette.md security.md mcp-usage.md
    settings/    mcp.json (workspace MCP servers)
    specs/       tombstone-lookup/ exhumation-crawler/ asset-harvest/ reborn-mode/ dead-link-seance/ revenant-mcp/
    hooks/       test-on-save, a11y-on-component-save, readme-on-spec-change, kiro-usage-log
  app/
    page.tsx                     Search (home)
    tomb/[slug]/page.tsx         Tombstone + Séance + viewer (iframe to content origin)
    tomb/[slug]/compare/page.tsx Compare (EctoplasmSlider)
    seance/page.tsx              Dead-Link Séance
    r/[slug]/[[...path]]/route.ts  Serves resurrected pages (content origin only)
    api/lookup/route.ts          Live check + CDX timeline
    api/jobs/route.ts            Create resurrection job
    api/jobs/[id]/step/route.ts  Run next job chunk
    api/seance/route.ts          Dead-link scan
    api/export/[slug]/route.ts   ZIP download (added)
    api/mcp/route.ts             Remote MCP server, Streamable HTTP via mcp-handler (added)
  proxy.ts                       Routes by host: app origin vs content origin (added; see below)
  lib/
    wayback.ts crawler.ts rewrite.ts harvest.ts reborn.ts a11y.ts status.ts
    url.ts         normalize, same-domain, slug (added)
    safe-fetch.ts  SSRF-guarded fetch for user-supplied URLs (added)
    env.ts db.ts storage.ts jobs.ts export.ts  (added)
  components/
    Tombstone.tsx SeanceLog.tsx Candle.tsx EctoplasmSlider.tsx Timeline.tsx
    ui/            small shared primitives (Button, Input, ...)
  mcp/             revenant-mcp package (own package.json, bin entry)
  db/migrations/   SQL migrations, applied in filename order by `npm run db:migrate` (added)
  scripts/         db-migrate.mts (added)
  tests/
    lib/           mirrors lib/
    mcp/
    fixtures/      recorded Wayback and HTML fixtures
  public/
  .env.example KIRO_USAGE.md README.md LICENSE (MIT)
```

Use the optional catch-all `[[...path]]` so `/r/[slug]` itself resolves.

**Host routing file:** Next.js 16 renamed `middleware.ts` to `proxy.ts` (exported function `proxy`, Node.js runtime by default). Use `proxy.ts` when `next` in `package.json` is 16 or later, otherwise `middleware.ts`. There is no `package.json` yet; the current release is 16.4.6, so a fresh scaffold uses `proxy.ts`. Re-check after scaffolding.

## Where things live
- **API routes**: `app/api/**/route.ts`. Thin: validate input, call `lib/`, return JSON. No business logic in routes.
- **Services**: `lib/`, one module per concern. Server-only (see `tech.md`). Pure logic (URL math, rewriting, scoring) is kept separate from I/O so it can be tested without mocks.
- **Components**: `components/`, one component per file. Feature components at the top level, primitives in `components/ui/`.
- **Tests**: `tests/`, mirroring source paths (`lib/rewrite.ts` → `tests/lib/rewrite.test.ts`).
- **MCP server**, two entry points with the same tool, resource and prompt names:
  - `mcp/`: the stdio package (`npx revenant-mcp`, built to `mcp/dist/index.js`). It calls the Revenant HTTP API at `REVENANT_API_URL`. It must not import from `app/` or hold database or Claude secrets.
  - `app/api/mcp/route.ts`: remote Streamable HTTP via `mcp-handler`. It calls `lib/` directly and goes through the same rate limiter and SSRF guard as the other API routes.
  - Tool definitions that both share live in `lib/mcp/` (pure schemas and descriptions only).
- **MCP config**: `.kiro/settings/mcp.json` (workspace servers, no secrets). How to use them is in `.kiro/steering/mcp-usage.md`.
- **Screenshots**: `docs/screenshots/`, written by the Playwright MCP.
- **DB schema**: `db/migrations/NNNN_name.sql`, plain Postgres for Neon. `npm run db:migrate` (`scripts/db-migrate.mts`) applies files that aren't yet in `schema_migrations`, each in its own transaction. Tables: `wayback_cache`, `rate_limits`, and later `sites`, `pages`, `assets` and `jobs` (plan section 8).

## Naming
| Thing | Convention | Example |
|---|---|---|
| Components | PascalCase file, named export | `Tombstone.tsx` → `export function Tombstone` |
| `lib/` modules | lowercase, kebab-case if multi-word | `safe-fetch.ts` |
| Functions, variables | camelCase | `pickBestSnapshot` |
| Types, interfaces | PascalCase, no `I` prefix | `SiteStatus` |
| Constants | SCREAMING_SNAKE_CASE | `MAX_CRAWL_PAGES` |
| Route segments | lowercase | `app/tomb/[slug]` |
| DB tables, columns | snake_case | `snapshot_ts` |
| Env vars | SCREAMING_SNAKE_CASE | `CONTENT_ORIGIN` |
| Spec folders | kebab-case | `dead-link-seance/` |
| Unit tests | `*.test.ts` | `rewrite.test.ts` |
| Property tests | `*.property.test.ts` | `rewrite.property.test.ts` |

Map snake_case DB rows to camelCase types in `lib/db.ts`, nowhere else.
