# Tasks: Tombstone Lookup

Each task leaves the test suite green. Tests never touch the network. Tasks marked `*` are optional.

- [ ] 1. Set up the project base
  - [ ] 1.1 Connect the workspace to `https://github.com/AtlasRoX/Revenant.git`: `git init`, add `origin`, fetch, check out `main` tracking `origin/main` so the existing commit is kept. Confirm `.gitignore` does not exclude `.kiro`.
  - [ ] 1.2 Scaffold Next.js (App Router, TypeScript, Tailwind v4, ESLint, npm) in the repo root without overwriting `plan.md`, `.kiro/` or existing repo files (scaffold into a temp folder and move it in if `create-next-app` refuses a non-empty directory).
  - [ ] 1.3 In `tsconfig.json`, set `strict: true` and `noUncheckedIndexedAccess: true`, plus the `@/*` path alias.
  - [ ] 1.4 Install `cheerio`, `p-limit`, `@supabase/supabase-js` and `server-only`, and the dev dependencies `vitest`, `fast-check` and `vite-tsconfig-paths`.
  - [ ] 1.5 Add `vitest.config.ts` (node environment, `tests/**/*.test.ts`, tsconfig paths), plus `test`, `test:watch` and `typecheck` scripts.
  - [ ] 1.6 Create `.env.example` with every env var from `tech.md` and `design.md`, with a one-line comment each.
  - [ ] 1.7 Write `lib/env.ts`: typed, validated access with defaults (`CDX_MAX_ROWS`, `POSSESSED_THRESHOLD`, `LOOKUP_RATE_LIMIT`, `LOOKUP_DEADLINE_MS`, `WAYBACK_*`, `SUPABASE_STORAGE_BUCKET`, `REVENANT_REPO_URL`), throwing on missing required values. Test it in `tests/lib/env.test.ts`.
  - _Requirements: 8.5, 14.5_

- [ ] 2. URL normalization and target blocking (`lib/url.ts`, pure, client-safe)
  - [ ] 2.1 Implement `isBlockedIp` for the IPv4 and IPv6 CIDRs in `security.md`, including the IPv4-mapped form and bracketed literals.
  - [ ] 2.2 Implement `isBlockedHost`: `localhost`, `*.localhost`, `*.local`, `*.internal`, single-label hosts, and blocked IP literals.
  - [ ] 2.3 Implement `normalizeUrl`, following the steps in the design, returning `NormalizeResult`.
  - [ ] 2.4 Write unit tests in `tests/lib/url.test.ts`: each normalization rule; each rejection code; `example.com:80` treated as host plus port; `http://2130706433/`, `http://0x7f.1/` and `http://[::ffff:127.0.0.1]/` blocked; IDN converted to punycode.
  - [ ] 2.5 Write property tests P1–P5 in `tests/lib/url.property.test.ts`, with the messy-input and blocked-IP generators.
  - _Requirements: 1.1–1.10, 2.1–2.6, 14.1_

- [ ] 3. Slug encoding (`lib/url.ts`)
  - [ ] 3.1 Implement `encodeSlug` (readable host form for plain http root URLs, otherwise `~` plus base64url) and `decodeSlug` (returns `null` unless the decoded URL is already normalized).
  - [ ] 3.2 Write unit tests: readable and encoded forms; tampered base64; a non-normalized decoded URL; a blocked host in the slug.
  - [ ] 3.3 Write property test P6.
  - _Requirements: 3.1–3.4, 14.1_

- [ ] 4. CDX parsing and life span (`lib/cdx.ts`)
  - [ ] 4.1 Add fixtures to `tests/fixtures/wayback/`: a normal CDX response with gap years, a header-only response, malformed rows, and a response with reordered columns.
  - [ ] 4.2 Implement `parseCdx`, `computeLifespan` and `tsToIso`.
  - [ ] 4.3 Write unit tests: header mapping; skipped malformed rows; empty and header-only responses; gap years filled with 0; prime tie goes to the earliest year; HTML-only `latestHtml` sorted newest first.
  - [ ] 4.4 Write property tests P7 and P9.
  - _Requirements: 6.2, 7.1, 7.5–7.7, 14.3, 14.4_

- [ ] 5. Text extraction, similarity and parking markers
  - [ ] 5.1 Implement `lib/html-text.ts`: `decodeBody` (charset from header, then meta, then UTF-8), `visibleText` and `tokenize`. Test with a windows-1252 fixture and with script and style removal.
  - [ ] 5.2 Implement `lib/similarity.ts` and write property test P8.
  - [ ] 5.3 Implement `lib/parking.ts` with the nameserver, host and text-marker lists. Add parked-page HTML fixtures and test every marker and list entry.
  - _Requirements: 5.2, 5.5, 14.2_

- [ ] 6. Status classification (`lib/classify.ts`, pure)
  - [ ] 6.1 Implement `classify(obs, snapshotText, threshold)` with the rules of Requirement 5 in order, and the fixed reason templates.
  - [ ] 6.2 Write unit tests, one per rule: DNS failure, connection refused, connection reset, TLS failure and timeout give Buried; a private-resolving host gives Buried; parked by nameserver, by host and by text; 404, 410 and 5xx give Dead; 403 and too many redirects give Dead with the code in the reason; Alive above the threshold; Possessed below it; no snapshot, non-HTML or no snapshot text gives Alive with similarity `null`.
  - [ ] 6.3 Write ordering tests: a parked page returning 404 is Parked; a parked page returning 200 is Parked, not Possessed.
  - _Requirements: 5.1–5.7, 14.2_

- [ ] 7. Checkpoint: run `npm test` and `npm run typecheck`; all pure-logic tests pass.

- [ ] 8. Supabase setup
  - [ ] 8.1 Write `supabase/migrations/0001_wayback_cache.sql` (table, RLS, `revenant` bucket).
  - [ ] 8.2 Write `supabase/migrations/0002_rate_limits.sql` (table, RLS, `hit_rate_limit` function as `security definer` with a pinned `search_path`).
  - [ ] 8.3 Write `lib/db.ts` (a server-only service-role client, created lazily) and `lib/storage.ts` (`putObject`, `getObject`).
  - [ ] 8.4 Document applying the migrations in `README.md` (Setup section only).
  - _Requirements: 8.3_

- [ ] 9. SSRF-guarded fetch (`lib/safe-fetch.ts`)
  - [ ] 9.1 Implement `safeFetch`:
    - `node:http`/`node:https` with a guarded `lookup` that rejects the host if any resolved address is blocked, then connects to the checked address.
    - Manual redirects (max 5), with every hop normalized and checked again.
    - 10 s timeout, 5 MB limit, gzip/deflate/br decoding, the Revenant User-Agent, and no cookies or auth headers.
    - Node error codes mapped to `SafeFetchErrorCode`.
  - [ ] 9.2 Write unit tests with fake DNS and fake request transport:
    - A blocked resolved address is rejected before connecting.
    - A mixed public/private resolution is rejected.
    - A redirect to `http://127.0.0.1` is rejected, and redirects stop at the limit.
    - Responses over the size limit are cut off, and timeouts are reported.
    - Each Node error code maps correctly.
  - _Requirements: 2.7, 2.8, 4.1_

- [ ] 10. Wayback client (`lib/wayback.ts`)
  - [ ] 10.1 Implement `waybackGet`:
    - Host allowlist and a module-level `p-limit` with per-slot spacing between request starts.
    - Retries with jitter, `Retry-After` and the deadline `signal`.
    - Manual redirects that stay on allowlisted hosts.
    - The cache: lookup with TTL, writes for 2xx and 404, stale fallback, and continuing without the cache if Supabase is down.
    - `ArchiveUnavailableError`.
  - [ ] 10.2 Implement `cdxQueryUrl`, `getCaptures` (slash-variant fallback; extra `limit=-50` query and `truncated` flag when the row cap is hit) and `getRawCapture`.
  - [ ] 10.3 Write unit tests with fake fetch, cache, clock and sleep:
    - A cache hit skips the fetch; the 7-day and forever TTLs; a 404 is cached.
    - 429 with `Retry-After`; a 5xx stops after 4 attempts.
    - Stale fallback, then `ArchiveUnavailableError` when there's nothing cached.
    - Never more than 3 requests in flight; the delay between starts on each slot.
    - A non-allowlisted host is rejected; the User-Agent header is set; a cache outage is tolerated.
  - [ ] 10.4 Write unit tests for the CDX query URL shape, the slash fallback, and truncation with merged results.
  - _Requirements: 6.1, 6.3, 8.1–8.6, 14.5_

- [ ] 11. Live checker (`lib/status.ts`)
  - [ ] 11.1 Implement `checkLive` and `resolveNsWalk`, running `safeFetch` and the nameserver lookup concurrently and building a `LiveObservation`. Too many redirects becomes a synthetic 310.
  - [ ] 11.2 Write unit tests with fake `safeFetch` and DNS: HTML response, non-HTML response, each error code, nameserver lookup walking up to the parent domain, nameserver lookup failure giving `[]`.
  - _Requirements: 4.1–4.3, 5.1_

- [ ] 12. Lookup orchestration (`lib/lookup.ts`)
  - [ ] 12.1 Implement `lookup`:
    - Set the deadline signal, then run the live check and CDX query concurrently with `allSettled`.
    - Compute the life span.
    - Search for the Last Good Snapshot: at most 5 captures, checked one at a time, skipping parked ones, accepting an unverified capture when its fetch fails, and falling back when the deadline fires.
    - Classify, then assemble the `LookupResult`.
  - [ ] 12.2 Write unit tests with fake `checkLive` and Wayback:
    - Full result shape; no captures gives `null` dates with the live status still set.
    - A parked latest capture steps back to an earlier one; the step-back stops after 5 checks.
    - The deadline fallback; `ArchiveUnavailableError` is passed through.
    - Truncation sets `countsTruncated`.
  - _Requirements: 4.2, 7.1–7.4, 9.1, 9.5, 9.6_

- [ ] 13. Rate limiting (`lib/rate-limit.ts`)
  - [ ] 13.1 Implement `hitRateLimit(ip, name, limit)` through the `hit_rate_limit` RPC with a hashed key. It fails open and logs a warning when Supabase errors.
  - [ ] 13.2 Write unit tests with a fake Supabase client: allowed, blocked with `retryAfter`, fail-open on error, raw IP never sent.
  - _Requirements: 9.3_

- [ ] 14. Lookup API route (`app/api/lookup/route.ts`)
  - [ ] 14.1 Implement `GET`:
    - Node runtime, `force-dynamic`, `maxDuration = 30`.
    - Read the client IP, rate-limit, normalize, call `lookup`, and return JSON with `Cache-Control: no-store`.
    - Map errors to 400, 429 (`Retry-After`), 503 and 500. Never echo internal errors to the client.
  - [ ] 14.2 Write route tests in `tests/app/api/lookup.test.ts` with stubbed `lookup` and `hitRateLimit`: 200 shape; missing `url`; each normalize code; 429 with header; 503; 500 with a generic message.
  - _Requirements: 9.1–9.6_

- [ ] 15. Checkpoint: run `npm test`, `npm run typecheck` and `npm run lint`; all pass.

- [ ] 16. Theme base and security headers
  - [ ] 16.1 In `app/globals.css`, add the design tokens via `@theme`, the focus-ring style, and a global `prefers-reduced-motion` rule.
  - [ ] 16.2 In `app/layout.tsx`, load Cinzel, Inter and JetBrains Mono via `next/font/google`, set `lang="en"`, and add a skip link to `<main id="main">`.
  - [ ] 16.3 In `next.config.ts`, add the app CSP (`'unsafe-eval'` in development only), `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy`.
  - _Requirements: 11.1, 13.7_

- [ ] 17. Tombstone card
  - [ ] 17.1 Write `components/status-meta.ts` and inline SVG status icons, following the status color mapping in `design-system.md`.
  - [ ] 17.2 Write `components/Tombstone.tsx`:
    - An arched `<article>` with the host as `h1`.
    - The status row (icon, label and color) and the reason.
    - The epitaph variants for Alive, Possessed and the other statuses.
    - `<time dateTime>` born and died, and the capture count.
    - A `placeholder` variant that pulses only under `motion-safe:`.
  - [ ] 17.3 Write unit tests for the epitaph and status-meta helpers (pure functions extracted to `components/tombstone-text.ts`).
  - _Requirements: 11.1–11.3, 13.1, 13.7_

- [ ] 18. Timeline
  - [ ] 18.1 Write `components/Timeline.tsx`:
    - A `<figure>` with a figcaption summary, and `aria-hidden` bars sized in percent of the maximum.
    - A highlighted and labelled Prime bar.
    - Year labels thinned to fit, and a scrollable focusable region when the bars overflow at 320px.
    - A "Show as table" disclosure with a real `<table>`.
    - A truncation note when `countsTruncated` is set.
  - [ ] 18.2 Write unit tests for the pure helpers (`timelineSummary`, `labelYears`) in `tests/components/timeline.test.ts`.
  - _Requirements: 12.1–12.5_

- [ ] 19. Home page search
  - [ ] 19.1 Write `components/SearchForm.tsx` (client): a labelled input, a submit button, Enter to submit, `normalizeUrl` on submit, and an inline error with `aria-describedby` and `aria-invalid`. On success it runs `router.push("/tomb/" + encodeSlug(url))`.
  - [ ] 19.2 Write `app/page.tsx`: a heading, a one-line explanation of what Revenant does, and `SearchForm`.
  - _Requirements: 10.1–10.3_

- [ ] 20. Tomb page and states
  - [ ] 20.1 Write `app/tomb/[slug]/page.tsx`: `decodeSlug` with `notFound()` on failure, `generateMetadata` for the title `"{host} · Revenant"`, and `<TombView url />`.
  - [ ] 20.2 Write `components/TombView.tsx` (client):
    - Fetches `/api/lookup` with an `AbortController`.
    - States: loading (placeholder tombstone and a `role="status"` "Searching the archive…"), ready, "No remains found" (live status and suggestions), and errors: 400 with a link to search, 429 with the wait time, and 503 and other errors with Retry.
  - [ ] 20.3 Write `app/tomb/[slug]/not-found.tsx` with a plain message and a link back to search.
  - [ ] 20.4 Pull the state reducer out as a pure function and unit-test its transitions.
  - _Requirements: 3.4, 11.4, 13.1–13.7_

- [ ] 21. Final verification
  - [ ] 21.1 Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`; all pass.
  - [ ] 21.2 Fix any violations reported by the `a11y-on-component-save` hook for the components in tasks 17–20.
  - [ ] 21.3* Run the dev server and look up 3 real dead sites, which sends real requests to the Archive and stores them in the cache. Check the tombstone, timeline and states at 320px and on desktop, with keyboard only and with reduced motion on. Note the results in `KIRO_USAGE.md`.
  - _Requirements: 13.7, 14.5_
