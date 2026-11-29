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

## 2026-11-29: tombstone-lookup tasks 1–11

**Completed tasks** (one commit each)
- 1: tooling and test setup: Vitest 5 with native tsconfig paths, a `server-only` stub, `noUncheckedIndexedAccess`; a zod override fixes GHSA-mrhx-c7xc-m3w5 in `@vercel/blob`'s dependency tree.
- 2: validated env (`lib/env.ts`) with the development fallback, and `.env.example`.
- 3: graveyard theme tokens (Tailwind palette cleared), Cinzel/Inter/JetBrains Mono, skip link, app security headers (checked on `next start`).
- 4.1–4.4: Neon migrations, the `db:migrate` runner, README Setup. The SQL is tested against PGlite.
- 5: `normalizeUrl` and SSRF target blocking: 99 unit tests, plus property tests P1–P5 (P5 covers 10 notations per blocked CIDR).
- 6: reversible tomb slugs (P6).
- 7: the shared request deadline.
- 8: `safeFetch` with undici DNS pinning, plus the loopback SSRF test (zero connections, with a positive control).
- 9: `after()` background scheduler, the Neon `db.ts`, private Blob `storage.ts`.
- 10: the polite cached Wayback client: limiter, retries, Retry-After, deadline, stale fallback, deferred cache writes.
- 11: CDX parsing, life span, `getCaptures` (slash fallback, truncation), P7 and P9.

**Kiro features used**
- Spec-driven task execution from `.kiro/specs/tombstone-lookup/tasks.md`. `design.md` was updated wherever the implementation found something new: Cache Components rules, `checkFetchTarget` for redirect hops, PGlite for SQL tests.
- Steering that shaped the code: `tech.md` (parameterized SQL, server-only lib), `security.md` (SSRF ranges, private Blob, HMAC IPs), `wayback-etiquette.md` (limiter, User-Agent, retries), `design-system.md` (tokens), `structure.md`.
- Property-based tests with fast-check: P1–P7 and P9.
- Hooks: configured, but they didn't fire in this session, so this entry and the README count were written by hand.

**MCP servers used**
- context7: `undici` `Agent` `connect.lookup` and the `fetch failed` cause chain before writing `lib/safe-fetch.ts`.
- Bundled Next.js 16 docs (`node_modules/next/dist/docs`, per `AGENTS.md`): Cache Components rules for route handlers, `params` and `generateMetadata`; `after()`.
- fetch, neon, playwright, vercel, github: not connected in this session.

## 2026-11-29: Wayback fixes and tombstone-lookup tasks 12–17

**Review fixes** (`5eda45d`)
- No single wait is longer than 30 s. A longer `Retry-After` returns stale cache, or throws `RetryLaterError { retryAfterMs }` so a job can pause instead of sleeping in a serverless function.
- Bodies are streamed with a byte cap (`lib/stream.ts`, shared with `safe-fetch`), so a chunked response without `Content-Length` can't fill memory.

**Completed tasks**
- 12: visible text, similarity (P8), parking markers. A test caught that "the domain example.com may be for sale" wasn't matched; the marker now allows a domain name in the middle.
- 13: status classification, one test per rule plus rule-order tests.
- 14: live checker; nameservers from the registrable domain only (tldts).
- 15: lookup orchestration with partial results (`archive: ok | stale | unavailable`) and the two-capture Last Good Snapshot search.
- 16: per-IP rate limiting with HMAC-SHA-256 IPs, tested against the real `hit_rate_limit` in PGlite.
- 17.1–17.2: `GET /api/lookup`. `next build` found that reading the request inside `try` swallowed Cache Components' prerender bail-out; request data is now read before the `try`.
- 17.3 (partial): local smoke test with `next dev`, cache off because `DATABASE_URL` was empty. `GET /api/lookup?url=geocities.com` → `200` in 19 s with a full result (born 1996, died 2019, prime 2016, `possessed`).

**Kiro features used**
- Spec-driven task execution; `tasks.md` notes each place the code went past the spec.
- Steering: `wayback-etiquette.md` gained the 30-second wait rule; `security.md` (SSRF, HMAC IPs) and `tech.md` (parameterized SQL) shaped tasks 14–17.
- Property-based tests: P8 added (similarity).
- Bundled Next.js docs: `unstable_rethrow`, `connection()`, route handlers under Cache Components.

**MCP servers used**
- none. The neon and vercel MCP tools weren't available in this session, so task 4.5 and the preview deploy are still open.

## 2026-11-29: lookup speed investigation and Possessed reasons

**Timing `geocities.com`, cold** (no cache; Revenant User-Agent; requests spaced ≥ 2 s apart)

| Measurement | Time | Rows |
|---|---|---|
| Full `GET /api/lookup` on `next dev` (first run, route compiling) | 19.0 s | — |
| Full `GET /api/lookup`, route pre-compiled (`scripts/time-lookup.ps1`) | 13.9 s | — |
| CDX, `collapse=digest` (current) | 9.2 s | 1,641 |
| CDX, `collapse=timestamp:8&collapse=digest` | 9.4 s | 1,666 |
| CDX, `collapse=timestamp:8` only | 11.5 s | 1,029 |
| `id_` fetch of the Last Good Snapshot (`20190613084634`) | 4.2 s | 198 bytes |

- **Finding:** the CDX time is the Archive scanning its index for the URL, not the size of what it sends back. Collapsing to one capture per day didn't make the query faster (9.4 s and 11.5 s versus 9.2 s), so the query was not changed. Counts stay "distinct captures per year".
- **Where the 14 s goes:** about 9 s of CDX, running alongside the live check, then about 4 s for the snapshot fetch, one after the other. The snapshot fetch is the part that could still overlap with CDX (see the open question in the summary).
- **geocities.com:** it really does redirect to `https://www.yahoo.com/` (301), and that page has about 11,000 characters of text, so the text isn't blank. The 0% comes from the archived 2019 page being a 198-byte stub. The reason now reads "Now redirects to www.yahoo.com".

**Classification changes** (requirements 5.8 and 5.9)
- A Possessed site whose final URL is on another registrable domain gets the reason "Now redirects to {host}". A moved site that still matches the archive is Alive, "Moved to {host} and matches…".
- A page with no readable text gets similarity `null` and says so, never "0% similar".

**Test runner:** `maxWorkers: 1`. Two concurrent in-process Postgres (PGlite) compilations exceeded this machine's free commit memory of about 3 GB. Full suite: 448 tests in 28 s.

## 2026-11-29: tombstone-lookup tasks 18–21 (UI)

**Completed tasks**
- 18: `SearchForm` (validates in the browser with the same `normalizeUrl` as the server) and the home page.
- 19: `Tombstone` card and loading placeholder, status icons, `status-meta`, epitaph and date helpers.
- 20: `Timeline` with the Prime bar, a scrollable region at 320 px, and a screen-reader list of year counts.
- 21: `TombView` state machine (loading, full, stale, empty, unavailable, 400, 429, other errors) and `/tomb/[slug]` under Cache Components (`params` awaited inside `<Suspense>`, plus a `connection()` marker for metadata).

**Checks**
- 471 tests, typecheck, lint and `next build` pass. `/tomb/[slug]` builds as Partial Prerender.
- `scripts/smoke-pages.ps1` server-renders `/`, `/tomb/geocities.com`, `/tomb/localhost` and an invalid slug. All four PASS.
- **PPR finding:** an invalid slug streams the not-found page with HTTP 200, because the status is sent before `notFound()` runs inside `<Suspense>`. The page is `noindex`.
- **Accessibility review** against `design-system.md`, done by hand because the hook didn't fire:
  - Colors come from tokens only. Every status has an icon and a label.
  - The search is labelled with `aria-describedby` hint and error text and `aria-invalid`. One `h1` per state, and a `role="status"` live region.
  - The chart region is focusable. Touch targets are ≥ 44 px (`min-h-11`). The pulse is `motion-safe` only.
  - Fix made: the Timeline's year labels were 10 px, below the 12 px minimum.
- **Not done:** keyboard and accessibility-snapshot checks in a real browser. The playwright MCP wasn't available in this session, so these move to task 22.

## 2026-11-29: review items 1–5 (tasks 12–21 feedback)

**1. Last Good Snapshot prefetch**
- A `fastLatest=true&limit=-2` CDX query (1.4 s for geocities.com, versus about 9 s for the full scan) names the newest HTML capture. Its `id_` is fetched while the full CDX query is still running. Both go through the shared limiter and cache.
- If the full query picks the same capture, the prefetched body is reused. Otherwise the normal fetch runs.
- Cold `GET /api/lookup?url=geocities.com`, cache off, route pre-compiled:

| | Run 1 | Run 2 |
|---|---|---|
| Before (sequential snapshot fetch) | 13.9 s | — |
| After (prefetch) | 12.8 s | 11.3 s |

- The saving is about 1–2.5 s, not the hoped-for 4 s. The full CDX scan (9–11.5 s, variable) is now the critical path on its own.

**2. Séance loading state.** `LookupSeance` shows the real lookup steps as each one starts ("Knocking on the door…", "Searching the Archive's index — big sites take ~10 s…", "Reading the last words…", and after 12 s "Still listening…") with an elapsed counter. It is not a live region: the page's one `role="status"` line announces only the start and the finish. The fade-in is `motion-safe` only.

**3. Timeline.** The bars flex to fill the card, at 8–64 px each, and scroll only below 12 px per year. The truncation note uses the real `CDX_MAX_ROWS`, passed from the server page.

**4. Real 404s.** `proxy.ts` (Next 16) runs `decodeSlug` on `/tomb/:slug` and rewrites invalid slugs to an unroutable `/_revenant/no-grave`, so `app/not-found.tsx` is served with a real 404. Under PPR the status was otherwise sent before `notFound()` ran. The smoke test checks `/tomb/localhost`, a bad base64 slug and an unknown path: all 404.

**5. Database live**
- `npm run db:migrate` reported both files already applied. A read-only check confirmed `rate_limits`, `schema_migrations`, `wayback_cache` and `hit_rate_limit(p_ip text, p_bucket text, p_limit integer, p_window_seconds integer)`.
- `GET /api/lookup?url=geocities.com` with the cache on (`scripts/time-lookup.ps1 -Repeat 2`):

| Call | Time | What it read |
|---|---|---|
| 1 (cold) | 12.0 s | Archive: full CDX, fastLatest CDX, `id_` |
| 2 (warm) | 4.5 s | Neon + private Blob for all three; only the live site check is remote |

- After call 1, Neon held 3 `wayback_cache` rows, each `body_ref` a `*.private.blob.vercel-storage.com` URL. `rate_limits` held HMAC IP hashes (64 hex characters).
- The warm call is now limited by the live check: geocities.com → www.yahoo.com, a 1 MB page.

**MCP servers used:** none this round. Neon, Vercel and Playwright still don't appear in this session's tools. Docs came from the bundled Next.js docs and the CDX server README.

## 2026-11-29: preview deploy and task 22 browser checks

**Vercel**
- `vercel link --yes --project revenant` linked the repo. It also appended `.vercel` and `.env*` to `.gitignore`. The second line would have re-ignored `.env.example`, so it was removed.
- Preview deploys used `vercel deploy`, with a fresh one-off `RATE_LIMIT_SECRET` passed via `--env` (never printed). `RATE_LIMIT_SECRET`, `CONTENT_ORIGIN` and `NEXT_PUBLIC_APP_URL` aren't set as project env vars yet.
- Latest preview: **https://revenant-r8w40zpxp-ghostcache23-3255s-projects.vercel.app** (behind Vercel Authentication). The production alias is `revenant-five-kappa.vercel.app`.

**Preview, checked server-side with `vercel curl` (protection bypass)**

| Request | Result |
|---|---|
| `/api/lookup?url=geocities.com`, twice | 200 in 2.9 s, then 1.1 s; `archive: ok`; `Cache-Control: no-store` |
| `/api/lookup?url=friendster.com` (uncached), twice | 200 in 3.5 s, then 0.59 s; 3 new `wayback_cache` rows, all private Blob URLs |
| `/tomb/localhost`, `/tomb/~not-base64!` | **404**, "No grave at this address", `noindex` |
| `/tomb/geocities.com` | 200, `noindex`, CSP, `X-Frame-Options: DENY`, `nosniff` |

- `after()` cache writes, private Blob reads and writes, Neon and the rate limiter all work on Vercel.

**Task 22 browser checks.** Playwright and axe-core ran locally (`scripts/a11y-e2e.mts`, `npm run test:a11y`). The Playwright MCP wasn't available in this session. Against a local production build (`next start`), **20/20 checks pass**:
- Keyboard only: skip link → main, search field error (inline, `aria-invalid`, focus kept, no navigation) → Enter → tomb page → Tab through the tomb → Retry (API forced to fail once) → Search again → home.
- Every tab stop shows the 2 px ectoplasm focus ring.
- axe (WCAG 2.0/2.1/2.2 A+AA) finds no serious or critical issues on `/` and `/tomb/geocities.com` at 1280 px and 375 px, or on the séance loading state.
- No horizontal page scroll at 375 px; the chart scrolls inside its own focusable region.
- Reduced motion: séance lines don't animate.
- Screenshots in `docs/screenshots/tombstone-lookup-22-*-local.png`: home, tomb, séance and error at 1280 px; home and tomb at 375 px.

**Fixed by these checks**
1. **The search button's focus ring was invisible on focus.** `transition-colors` also animates `outline-color`, so the ring started dark (`rgb(11,13,18)`) and faded in. The button now uses `transition-[background-color]`.
2. **Local Blob reads got 403 after `vercel link`.** The link wrote a `VERCEL_OIDC_TOKEN` that the store rejects for the development environment, and the SDK prefers OIDC over `BLOB_READ_WRITE_TOKEN`. `lib/storage.ts` now passes the read-write token explicitly when it exists; OIDC is still used when it doesn't. Unit-tested with a mocked SDK.

**Not done:** browser checks against the preview itself. The CLI never reveals bypass secrets, so Playwright is redirected to Vercel's login. Once `VERCEL_AUTOMATION_BYPASS_SECRET` is in `.env.local`, `npm run test:a11y -- <preview URL>` runs the same 20 checks there.

**MCP servers used:** none. neon, vercel and playwright are still missing from this session's tools; the Vercel CLI and the Playwright library were used instead.

## 2026-11-29: production deploy and famous graves

**Production is public:** **https://revenant-five-kappa.vercel.app**. Plain HTTPS requests, no bypass and no login:

| Request | Result |
|---|---|
| `/` | 200, home with famous graves |
| `/tomb/geocities.com`, `/tomb/reader.google.com` | 200, tomb page |
| `/tomb/localhost` | 404 |
| `/api/lookup?url=geocities.com`, twice | 200 in 1.9 s, then 0.9 s, `archive: ok` |

- `npm run test:a11y -- https://revenant-five-kappa.vercel.app`: **22/22 checks pass** logged out. Screenshots: `docs/screenshots/*-prod.png`.
- Env vars added with `vercel env add` (values piped in, never printed), for Production and Preview: `RATE_LIMIT_SECRET` (fresh random, Secret), `NEXT_PUBLIC_APP_URL`, `CONTENT_ORIGIN`.
- **Not done:** `CONTENT_ORIGIN` points at `revenant-relics.vercel.app`, which isn't attached to the project yet; it's needed once `/r/*` exists. The preview checks weren't repeated: `VERCEL_AUTOMATION_BYPASS_SECRET` isn't in `.env.local`, and production now covers the same checks without protection.

**Famous graves** (`lib/famous-graves.ts`, `components/FamousGraves.tsx`)
- Six one-click tombstone links on the home page: Google Reader, GeoCities, Google+, Megaupload, Path, AltaVista.
- Each has its name, address, years of service and a one-line epitaph.
- Before adding them, one `fastLatest` CDX request per site confirmed the Archive has HTML captures of each address. `google.com/reader` has none, so the card uses `reader.google.com`.
- Tests: every address normalizes, and its slug decodes back to the same URL. In the browser, each card is a single link, all six are reachable by keyboard with a visible focus ring, and axe passes.

## 2026-11-29: exhumation-crawler spec

- Wrote `requirements.md` (EARS, 9 requirements), `design.md` and `tasks.md` (12 tasks) in `.kiro/specs/exhumation-crawler/`. Nothing is implemented yet; this is waiting for review.
- Built on existing pieces:
  - `lib/wayback.ts`: the limiter, cache and `RetryLaterError` give a pause instead of a sleep.
  - `Deadline`: each step stays within its budget.
  - `lib/domain.ts`: the same-site check.
  - `lib/storage.ts`: private Blob storage.
  - `proxy.ts`: host routing.
  - `security.md`: content-origin headers and the sandbox.
- **Decisions to review:**
  - One `files` table with `kind` instead of separate `pages`/`assets`, and `job_events` instead of a jsonb log.
  - External links go to `web.archive.org/web/<ts>/…`.
  - Local dev splits origins by host: `localhost` vs `127.0.0.1`.
  - Global guards: at most 2 active jobs, and a storage budget of about 800 MB of the free 1 GB Blob tier.

## MCP log
- 2026-11-29 · context7.resolve-library-id / query-docs · checked the private `put`/`get` options and the credential order (token → OIDC + `BLOB_STORE_ID` → `BLOB_READ_WRITE_TOKEN`) in `@vercel/blob` · `design.md` storage section, `env.blobConfigured()`
- 2026-11-29 · context7.query-docs · checked `neon()` tagged templates, `sql.query(text, params)`, and `Client` over WebSockets for the multi-statement migration runner in `@neondatabase/serverless` · `design.md` db and migration sections
- 2026-11-29 · Kiro web fetch (built-in tool, not the fetch MCP server) · checked the Next.js 16 `proxy.ts` rename, the Vercel Blob private storage docs, the Neon driver docs and each MCP server's README · steering and `mcp.json`
- 2026-11-29 · context7.resolve-library-id / query-docs · `undici` 8 `Agent({ connect: { lookup } })` signature, the `all: true` callback shape, and `TypeError('fetch failed', { cause })` · `lib/safe-fetch.ts`
- The fetch MCP server hasn't been used yet: it wasn't connected in this session. The task 11 CDX fixtures are hand-written in the real shape; real recordings will be added to `tests/fixtures/wayback/SOURCES.md` once it's connected.
