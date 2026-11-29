# Tasks: Tombstone Lookup

Rules for every task:
- Finish with `npm test` and `npm run typecheck` passing.
- Then commit: `git commit -m "<type>(tombstone-lookup): <task number> <summary>"`, e.g. `feat(tombstone-lookup): 5 url normalization`. Commit dates are the proof of new work.
- Tests never touch the external network.
- Tasks marked `*` are optional and wait for the bug-bash day.

The order puts the demo path first. By task 17, `GET /api/lookup` works end to end; by task 21, the tombstone page does.

- [x] 1. Tooling and test setup
  - [x] 1.1 Scaffold Next.js 16.4.6 (App Router, TypeScript, Tailwind v4, ESLint, npm), connect to `AtlasRoX/Revenant`, make the repo public. Commit `2545009`.
  - [x] 1.2 Add `noUncheckedIndexedAccess: true` to `tsconfig.json`; `strict` is already on.
  - [x] 1.3 Install runtime dependencies `undici tldts p-limit cheerio @neondatabase/serverless @vercel/blob server-only` and dev dependencies `vitest fast-check vite-tsconfig-paths`. `@types/node` was bumped to ^24 for Vitest 5's peer range, and an `overrides` entry pins `zod` ^4.6.6 under `@vercel/cli-config` to fix GHSA-mrhx-c7xc-m3w5 without downgrading `@vercel/blob`.
  - [x] 1.4 Add `vitest.config.mts` (node environment, `tests/**/*.test.ts`, `passWithNoTests`, a `server-only` stub alias), plus the `test`, `test:watch` and `typecheck` (`tsc --noEmit`) scripts. Vite 8 resolves tsconfig paths natively (`resolve.tsconfigPaths`), so `vite-tsconfig-paths` was removed again.
  - _Requirements: 14.5_

- [x] 2. Env config
  - [x] 2.1 Write `lib/env.ts`: typed and validated, with defaults for `CDX_MAX_ROWS`, `POSSESSED_THRESHOLD`, `LOOKUP_RATE_LIMIT`, `LOOKUP_DEADLINE_MS`, `WAYBACK_MAX_CONCURRENCY`, `WAYBACK_MIN_DELAY_MS` and `REVENANT_REPO_URL`.
    - `DATABASE_URL`, the Blob credentials and `RATE_LIMIT_SECRET` are read lazily through their own getters. `blobConfigured()` accepts `BLOB_READ_WRITE_TOKEN`, or the Vercel OIDC pair `VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID`.
    - When those are missing, development logs one warning and disables the cache or limiter; production throws. This lets the lookup run locally before Neon and Blob are set up.
  - [x] 2.2 Write `.env.example` with every variable and a one-line comment each.
  - [x] 2.3 Write `tests/lib/env.test.ts` covering defaults, invalid numbers, Blob credentials (token only, OIDC only, neither), and missing Neon or Blob values in development versus production.
  - _Requirements: 8.5_

- [x] 3. Theme base and security headers
  - [x] 3.1 In `app/globals.css`, add the `design-system.md` tokens via `@theme`, the focus-ring style, and a global `prefers-reduced-motion` rule. Tailwind's default palette is cleared (`--color-*: initial`), so only tokens can be used.
  - [x] 3.2 In `app/layout.tsx`, load Cinzel, Inter and JetBrains Mono via `next/font/google`, set `lang="en"`, add a skip link to `<main id="main">`, and set default metadata.
  - [x] 3.3 Replace the scaffold home page with a minimal placeholder heading, and delete the unused scaffold SVGs in `public/`.
  - [x] 3.4 In `next.config.ts`, add the app CSP (`'unsafe-eval'` in development only), `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy`, for every path except `/r/*`. Check with `npm run build`, and check the headers with `next start`.
  - _Requirements: 11.1, 13.8_

- [x] 4. Neon migrations
  - [x] 4.1 Write `db/migrations/0001_wayback_cache.sql` (the table only; no RLS, no bucket).
  - [x] 4.2 Write `db/migrations/0002_rate_limits.sql`: the table `(ip, bucket, window_start, count)` and the plpgsql function `hit_rate_limit(p_ip, p_bucket, p_limit, p_window_seconds)`, without `security definer`.
  - [x] 4.3 Write `scripts/db-migrate.mts` and the `db:migrate` npm script. It uses a `Client` from `@neondatabase/serverless` over WebSockets, creates `schema_migrations`, and applies unrecorded files in filename order, each in its own transaction. It's unit-tested with a fake `Client`, and the real SQL is tested against PGlite (in-process Postgres), including `hit_rate_limit` limits, separate IPs and buckets, pruning and argument checks.
  - [x] 4.4 Add a README "Setup" section:
    - In the Vercel dashboard → Storage, add Neon and a **Private** Blob store, and connect both to the project.
    - Run `vercel env pull .env.local`, then `npm run db:migrate`.
  - [x] 4.5 Applied with `npm run db:migrate` (the Neon MCP wasn't available in this session). Verified tables `wayback_cache`, `rate_limits`, `schema_migrations` and `hit_rate_limit(p_ip text, p_bucket text, p_limit integer, p_window_seconds integer)`. Original wording: Apply the migrations to the Neon database with the Neon MCP (or `npm run db:migrate`) and log it in `KIRO_USAGE.md`. This waits until the Neon database exists and the Neon MCP is signed in.
  - _Requirements: 8.3, 9.3_

- [x] 5. URL normalization and target blocking (`lib/url.ts`, pure, client-safe)
  - [x] 5.1 Implement `isBlockedIp` for the IPv4 and IPv6 CIDRs in `security.md`, including the IPv4-mapped form and bracketed literals, and `isBlockedHost`. Also blocked: the other reserved ranges (TEST-NETs, 198.18/15, 192.0.0/24), NAT64 (`64:ff9b::/96`) and IPv4-compatible forms of blocked IPv4, plus IPv6 site-local, multicast, documentation and discard ranges.
  - [x] 5.2 Implement `normalizeUrl`, following the steps in the design, returning `NormalizeResult`. The query is filtered segment by segment so the remaining params keep their exact encoding; all trailing host dots are stripped, which keeps the function idempotent.
  - [x] 5.3 Write unit tests in `tests/lib/url.test.ts`:
    - Each normalization rule and each rejection code.
    - `example.com:80` is read as host plus port.
    - `http://2130706433/`, `http://0x7f.1/` and `http://[::ffff:127.0.0.1]/` are blocked.
    - IDN hosts are converted to punycode.
  - [x] 5.4 Write property tests P1–P5 in `tests/lib/url.property.test.ts`, with the messy-input and blocked-IP generators. P5 covers every blocked IPv4 CIDR in 10 notations (dotted, decimal, hex, octal, short forms, IPv4-mapped, NAT64) plus the ULA, link-local, loopback and unspecified IPv6 ranges, over 1,000 runs.
  - _Requirements: 1.1–1.10, 2.1–2.6, 14.1_

- [x] 6. Slug (`lib/url.ts`)
  - [x] 6.1 Implement `encodeSlug` and `decodeSlug`. `decodeSlug` also rejects non-canonical spellings: any slug that `encodeSlug` wouldn't produce for the decoded URL, such as a base64 slug for a URL that has a readable form.
  - [x] 6.2 Write unit tests: readable and encoded forms, tampered base64, a non-normalized decoded URL, a blocked host in the slug.
  - [x] 6.3 Write property test P6: the round trip on normalized messy inputs; plus `decodeSlug` never throws on arbitrary strings and only returns URLs that are normalized and allowed.
  - _Requirements: 3.1–3.4, 14.1_

- [x] 7. Deadline (`lib/deadline.ts`)
  - [x] 7.1 Implement `createDeadline(ms, deps?)` with `signal`, `remaining()`, `canFit(ms)`, `expired()` and `dispose()`, using the 500 ms safety margin. The clock and timer can be injected; the timer is `unref`'d.
  - [x] 7.2 Write unit tests with a fake clock: remaining time, `canFit` at the margin edge, the signal aborting at the deadline.
  - _Requirements: 9.6, 9.7_

- [x] 8. SSRF-guarded fetch (`lib/safe-fetch.ts`)
  - [x] 8.1 Implement `guardedLookup`: resolve all addresses, reject if any is blocked, support both `all: true` and single-address callbacks, and filter by family.
  - [x] 8.2 Implement `safeFetch`:
    - undici `fetch` with an `Agent({ connect: { lookup: guardedLookup } })` as the dispatcher.
    - Manual redirects (max 5), each hop checked again with `checkFetchTarget` (validated, not normalized, so `/dir` → `/dir/` redirects don't loop).
    - 10 s timeout, 5 MB byte-counted limit, the Revenant User-Agent, and no cookies or auth headers.
    - The error-code mapping from the design.
  - [x] 8.3 Write unit tests for `guardedLookup` with fake DNS (blocked address, mixed public and private, both callback shapes, family filtering), and extend P5 to cover it.
  - [x] 8.4 Write unit tests for `safeFetch` with a fake `fetch`: a redirect to `http://127.0.0.1` is rejected, redirects stop at the limit, oversized bodies are cut off, timeouts are reported, and each undici error maps correctly.
  - [x] 8.5 Write the **loopback SSRF test**. Start an HTTP server on `127.0.0.1` and have fake DNS map `public.test` to it. `safeFetch("http://public.test/")` must reject with `BLOCKED_TARGET`, and the server must record zero connections. A control test shows that an unguarded lookup does reach the same server (1 connection), so the zero is meaningful.
  - _Requirements: 2.7, 2.8, 4.1, 14.1_

- [x] 9. Server plumbing
  - [x] 9.1 Write `lib/background.ts`: `runAfterResponse(label, task)` with `after()` from `next/server`, fire-and-forget fallback outside a request scope, and errors caught and logged.
  - [x] 9.2 Write `lib/db.ts` and `lib/storage.ts`.
    - `lib/db.ts`: one lazy `neon(DATABASE_URL)` client, or `null` when it's disabled in development; tagged-template queries only; `getCacheRow` and `upsertCacheRow` with snake_case → camelCase mapping.
    - `lib/storage.ts`: `putObject`, `getObject` and `deleteObject` over `@vercel/blob`, with `access: "private"`, `addRandomSuffix: true` and `contentType: "application/octet-stream"`.
  - [x] 9.3 Write unit tests with fake db/storage deps (the db tests run the real queries against PGlite through a tagged-template adapter in `tests/helpers/pglite-sql.ts`, including a hostile key that must arrive only as a parameter):
    - `runAfterResponse` runs the task and logs instead of throwing, both in the fallback path and with a rejecting task.
    - SQL values arrive as parameters, never in the query text; rows map correctly.
    - `putObject` always sends the private, random-suffix, octet-stream options.
    - `getObject` returns `null` for a missing blob.
  - _Requirements: 8.3_

- [x] 10. Wayback client (`lib/wayback.ts`)
  - [x] 10.1 Implement `waybackGet`:
    - Host allowlist and undici `fetch`.
    - Cache-first: return a fresh row, or preload a stale body for later fallback.
    - A module-level `p-limit` with per-slot spacing between request starts.
    - `maxAttempts` (4 by default, 2 in a lookup), backoff with jitter and `Retry-After`, every attempt checked against `deadline.canFit`.
    - Manual redirects on allowlisted hosts.
    - A stale fallback, then `ArchiveUnavailableError`.
    - **Cache writes scheduled through `deps.schedule`** (upload, then upsert), never awaited.
  - [x] 10.2 Implement `getRawCapture` (`id_`) and `cdxQueryUrl` (in `lib/url.ts`, along with `cdxTarget` and `rawCaptureUrl`). Other 4xx answers (for example a 403 for an excluded site) are returned but not cached or retried.
  - [x] 10.3 Write unit tests with fake fetch, cache, schedule, clock and sleep (`createCacheStore` is also tested against PGlite with a fake private Blob):
    - A cache hit skips the fetch; the 7-day and forever TTLs; a 404 is cached.
    - `waybackGet` resolves before any write runs. Running the scheduled task uploads before it upserts, and a failing write is logged, never thrown.
    - 429 with `Retry-After`; at most 4 attempts by default and 2 with `maxAttempts: 2`; no wait that crosses the deadline.
    - Stale fallback, then `ArchiveUnavailableError`.
    - Never more than 3 requests in flight; the delay between starts on each slot.
    - Hosts off the allowlist are rejected; the User-Agent header is set; a cache outage is tolerated.
  - _Requirements: 8.1–8.6, 9.7, 14.5, 14.6_

- [x] 11. CDX parsing, life span and capture fetching
  - [x] 11.1 Add fixtures to `tests/fixtures/wayback/`: a CDX response with gap years, a header-only response, malformed rows and reordered columns, each documented in `SOURCES.md`. These are hand-written in the real CDX shape; the fetch MCP wasn't connected in this session, so the truncated response is generated in the test with a small `maxRows`.
  - [x] 11.2 Implement `lib/cdx.ts`: `parseCdx`, `computeLifespan` and `tsToIso`.
  - [x] 11.3 Implement `getCaptures` in `lib/wayback.ts`:
    - The main query.
    - The slash-variant retry when there are 0 rows.
    - The extra `limit=-50` query and `truncated` flag when the row cap is hit, both deadline-aware.
    - The source reported through.
  - [x] 11.4 Write unit tests for the parser and life span: header mapping, skipped malformed rows, empty and header-only responses, gap years filled with 0, the prime tie going to the earliest year, and `latestHtml` order.
  - [x] 11.5 Write unit tests for `getCaptures`: the query URL shape, the slash fallback, truncation merging, and the extra query being skipped when it doesn't fit.
  - [x] 11.6 Write property tests P7 and P9.
  - _Requirements: 6.1–6.3, 7.1, 7.5–7.7, 14.3, 14.4_

- [x] 12. Text extraction, similarity and parking markers
  - [x] 12.1 Implement `lib/html-text.ts` (`decodeBody`, `visibleText`, `tokenize`). Test script and style removal, and the meta-charset path with a small inline byte array.
  - [x] 12.2 Implement `lib/similarity.ts` and write property test P8.
  - [x] 12.3 Implement `lib/parking.ts`. Add HTML fixtures for a parked page and a possessed page, and test every marker and list entry. The tests caught that the "for sale" marker missed "the domain example.com may be for sale"; it now allows a domain name in the middle.
  - [ ]* 12.4 Add a windows-1252 live-page fixture and a test for decoding it.
  - _Requirements: 5.2, 5.5, 14.2_

- [x] 13. Status classification (`lib/classify.ts`, pure)
  - [x] 13.1 Implement `classify(obs, snapshotText, threshold)` with the rules of Requirement 5 in order and the fixed reason templates. Two cases the requirements didn't name: a body over the 5 MB cap counts as Alive (the site answered; similarity `null`), and a redirect to an invalid address counts as Dead.
  - [x] 13.2 Write one unit test per rule:
    - DNS failure, connection refused, connection reset, TLS failure, timeout and a private-resolving host all give Buried.
    - Parked by nameserver, by host and by text.
    - 404, 410 and 5xx give Dead; 403 and too many redirects give Dead with the code in the reason.
    - Alive above the threshold; Possessed below it.
    - No snapshot, non-HTML content or no snapshot text gives Alive with similarity `null`.
  - [x] 13.3 Write **classification-order tests**: a parked page returning 404 is Parked; a parked page returning 200 is Parked, not Possessed; a private-resolving host is Buried even when a snapshot exists.
  - _Requirements: 5.1–5.7, 14.2_

- [x] 14. Live checker (`lib/status.ts`)
  - [x] 14.1 Implement `checkLive`: run `safeFetch` and `resolveNs(registrableDomain(host))` concurrently (`tldts.getDomain`, `Resolver({ timeout: 3000, tries: 1 })`, `[]` on failure) and build a `LiveObservation`. Too many redirects becomes a synthetic 310.
  - [x] 14.2 Write unit tests with fake `safeFetch` and resolver: HTML response, non-HTML response, each error code, `www.foo.co.uk` querying `foo.co.uk`, and a resolver failure giving `[]`.
  - [ ]* 14.3 If the registrable domain has no nameserver answer, walk parent domains, with tests.
  - _Requirements: 4.1–4.3, 5.1, 5.2_

- [x] 15. Lookup orchestration (`lib/lookup.ts`)
  - [x] 15.1 Implement `lookup`. A URL with only non-HTML captures (e.g. a PDF) is dated from its newest capture of any type:
    - Create the deadline, then run the live check and `getCaptures` with `allSettled`. Wayback calls use `maxAttempts: 2`.
    - Map the outcome to the `archive` state.
    - Compute the life span.
    - Search for the Last Good Snapshot: at most 2 captures, one at a time, deadline-aware, falling back to the latest HTML capture.
    - Classify, then assemble the `LookupResult`.
  - [x] 15.2 Write unit tests with fakes:
    - Full result shape.
    - `archive` is `"ok"`, `"stale"` and `"unavailable"` in the matching cases; with `"unavailable"` the history fields are null and the live status is present.
    - No captures with `"ok"`.
    - A parked latest capture steps back once and stops after 2 checks.
    - The deadline firing mid-CDX and mid-snapshot.
    - Truncation sets `countsTruncated`.
  - [ ]* 15.3 Write property test P10 (generated Wayback outcome sequences on a fake clock).
  - _Requirements: 4.2, 7.1–7.4, 9.1, 9.4–9.8, 14.6_

- [x] 16. Rate limiting (`lib/rate-limit.ts`)
  - [x] 16.1 Implement `hitRateLimit(ip, bucket, limit)`: HMAC-SHA-256 of the IP with `RATE_LIMIT_SECRET`, ``sql`select * from hit_rate_limit(...)` ``, fail-open with a warning on error or when disabled.
  - [x] 16.2 Write unit tests with fake db deps (and against the real `hit_rate_limit` in PGlite): allowed, blocked with `retryAfter`, fail-open, the raw IP never sent as a parameter, and a stable hash for the same IP and secret.
  - _Requirements: 9.3_

- [x] 17. Lookup API route (`app/api/lookup/route.ts`)
  - [x] 17.1 Implement `GET`. The handler lives in `lib/lookup-api.ts` so it can be tested with injected dependencies; the route file only wires it up. Request headers and URL are read before the `try`, because under Cache Components touching the request during prerendering throws a bail-out signal that Next.js must receive (found by `next build`):
    - `maxDuration = 30` only. With Cache Components there's no `runtime` or `dynamic` export; reading the request makes the route dynamic.
    - Read the client IP, rate-limit, normalize, call `lookup` with `schedule: runAfterResponse`, and return 200 JSON with `Cache-Control: no-store`.
    - Map errors to 400 and 429 (`Retry-After`); anything else is a generic 500.
  - [x] 17.2 Write route tests with stubbed `lookup` and `hitRateLimit`: the 200 shape, including `archive: "unavailable"`; missing `url`; each normalize code; 429 with the header; 500 with a generic message.
  - [x] 17.3 Checkpoint (done locally with the cache on: cold 12.0 s, warm 4.5 s. The preview deploy is part of task 22): `npm run lint` and `npm run build` pass. With `npm run dev`, a single call to `/api/lookup?url=geocities.com` returns a full result; if Neon or Blob isn't configured yet, the cache stays off and the response is still correct.
  - _Requirements: 9.1–9.8_

- [x] 18. Home page search
  - [x] 18.1 Write `components/SearchForm.tsx` (client): a labelled input, a submit button, Enter to submit, `normalizeUrl` on submit, an inline error with `aria-describedby` and `aria-invalid`. On success it runs `router.push("/tomb/" + encodeSlug(url))`.
  - [x] 18.2 Write `app/page.tsx`: a heading, a one-line explanation, and `SearchForm`.
  - _Requirements: 10.1–10.3_

- [x] 19. Tombstone card
  - [x] 19.1 Write `components/status-meta.ts` and inline SVG status icons, following the color mapping in `design-system.md`.
  - [x] 19.2 Write `components/tombstone-text.ts` (pure epitaph and date helpers) and unit-test it.
  - [x] 19.3 Write `components/Tombstone.tsx` (the placeholder is `TombstonePlaceholder`, keeping the host as the page's `h1` while loading):
    - An arched `<article>` with the host as `h1`.
    - The status row (icon, label and color) and the reason.
    - The epitaph, `<time dateTime>` dates, and the capture count.
    - A `placeholder` variant that pulses only under `motion-safe:`.
  - _Requirements: 11.1–11.3, 13.1, 13.8_

- [x] 20. Timeline
  - [x] 20.1 Write `components/timeline-data.ts` (`timelineSummary`, `labelYears`) and unit-test it.
  - [x] 20.2 Write `components/Timeline.tsx`:
    - A `<figure>` with a figcaption summary and `aria-hidden` bars.
    - A highlighted and labelled Prime bar.
    - Year labels thinned to fit, and a scrollable focusable region at 320px.
    - A visually hidden "year: count" list.
    - A truncation note when `countsTruncated` is set.
  - [ ]* 20.3 Add a "Show as table" disclosure with a real `<table>`.
  - _Requirements: 12.1–12.5_

- [x] 21. Tomb page and states
  - [x] 21.1 Write `components/tomb-view-state.ts`, a pure reducer for `loading`, `ready` (`archive` ok, stale or unavailable; empty or not) and `error` (400, 429, other). Unit-test every transition.
  - [x] 21.2 Write `components/TombView.tsx` (client):
    - Fetches with an `AbortController` and renders each state from the design.
    - The unavailable and other-error states show Retry. Loading uses a `role="status"` region.
  - [x] 21.3 Write `app/tomb/[slug]/page.tsx` and `app/tomb/[slug]/not-found.tsx`. Invalid slugs return a real **404**: `proxy.ts` (matcher `/tomb/:slug`) runs `decodeSlug` before rendering and rewrites them to an unroutable path, so `app/not-found.tsx` is served with status 404. Without it, Partial Prerendering would send 200 before `notFound()` runs inside `<Suspense>`. Every tomb page is `noindex`.
    - Await `params` inside a `<Suspense>` child (Cache Components), and call `notFound()` when `decodeSlug` fails.
    - `generateMetadata` sets the title; a `connection()` dynamic marker goes with it.
  - _Requirements: 3.4, 11.4, 13.1–13.8_

- [ ] 22. Final verification
  - [x] 22.1 Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`; all pass (497 tests).
  - [x] 22.2 Fix any violations reported by the `a11y-on-component-save` hook for tasks 18–21. The hook didn't fire, so this was done with Playwright + axe instead (`npm run test:a11y`). Fixed: the button focus ring faded in because `transition-colors` animates `outline-color`.
  - [x] 22.3 Smoke test (local production build, and the preview via `vercel curl`): search one real dead site from the home page and confirm the tombstone and timeline render.
  - [ ]* 22.4 Full manual pass: 3 dead sites, at 320px and on desktop, keyboard only, with reduced motion on. Note the results in `KIRO_USAGE.md`.
  - _Requirements: 13.8, 14.5_
