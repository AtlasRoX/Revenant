# Tasks: Exhumation Crawler

Rules for every task:
- Finish with `npx vitest run`, `npm run typecheck` and `npm run lint` passing.
- Then commit: `git commit -m "<type>(exhumation-crawler): <n> <summary>"`.
- Tests never touch the network. Tasks marked `*` are optional.

**Before task 9:** attach `revenant-relics.vercel.app` (the `CONTENT_ORIGIN` value) to the Vercel project under Settings → Domains.

- [ ] 1. Migration and config
  - [ ] 1.1 Write `db/migrations/0003_exhumation.sql`: `sites`, `jobs`, `files`, `job_events`, the checks and the indexes from the design. Test it against PGlite (applies cleanly, idempotent, constraints reject bad states).
  - [ ] 1.2 Add the `EXHUME_*`, `STORAGE_BUDGET_BYTES` and `TAKEDOWN_EMAIL` settings to `lib/env.ts` and `.env.example`, with tests for defaults and bounds.
  - [ ] 1.3 Give `hitRateLimit` an optional `windowSeconds` (default 60), with a test for the 3600 s `jobs` bucket.
  - _Requirements: 1.8, 1.10, 2.2_

- [ ] 2. Paths and slugs (`lib/exhume/paths.ts`, pure)
  - [ ] 2.1 Implement `canonicalUrl`, `isSameSite` (via `lib/domain.ts`), `localPath` and `siteSlug` (injected random source).
  - [ ] 2.2 Write unit tests:
    - the `www`/non-`www` twin, other hosts under `/_h/`, query hashing;
    - traversal attempts (`..`, `%2e%2e`, `%2f`, `\`, `%5c`, `%00`) mapped to `/_x/<hash>`;
    - slug format and entropy (12 base32 characters).
  - [ ] 2.3 Write property tests P3 and P6.
  - _Requirements: 1.11, 4.8, 4.10_

- [ ] 3. Extraction (`lib/exhume/extract.ts`, pure)
  - [ ] 3.1 Implement the attribute table, the `srcset` parser, `meta refresh` parsing and the CSS `url()`/`@import` tokenizer.
  - [ ] 3.2 Write unit tests for every row of the table, including the legacy `background` attribute, frames, `<base href>`, and CSS escapes and every quoting style.
  - _Requirements: 4.1, 4.2_

- [ ] 4. Rewriting (`lib/exhume/rewrite.ts`, pure)
  - [ ] 4.1 Implement `unwrapWayback`, URL classification, `stripToolbar`, the head fixes (charset, noindex, no `<base>`, no meta CSP), and `rewriteHtml`/`rewriteCss` returning text plus discovered pages and assets.
  - [ ] 4.2 Write unit tests on fixture pages: a 1998 frameset, an inline-CSS page, a page with a toolbar insert, Wayback-wrapped links, `javascript:` links, and an external link → `web.archive.org/web/<ts>/…`.
  - [ ] 4.3 Write property tests P1, P2, P4, P5 and P7, with the HTML/CSS generators from the design.
  - _Requirements: 4.3–4.11_

- [ ] 5. Checkpoint: the pure layer is complete; all property tests pass with `numRuns ≥ 500`.

- [ ] 6. Queue (`lib/exhume/queue.ts`)
  - [ ] 6.1 Implement create (site upsert + active-job guard), capped enqueue, claim with `SKIP LOCKED` and leases, guarded completion with counter updates, give-up, finish, and event append/read.
  - [ ] 6.2 Write PGlite tests:
    - concurrent claims never share a row, and the page cap is exact under concurrent enqueue;
    - enqueue and completion are idempotent, an expired lease is reclaimed, 3 attempts → `failed`;
    - finishing gives the counts, and events page by id.
  - _Requirements: 2.2–2.5, 2.8, 2.9_

- [ ] 7. Step runner (`lib/exhume/step.ts`)
  - [ ] 7.1 Implement `runStep`: phase handling (queued, paused, done), the deadline loop, claim → fetch → rewrite → store → complete → enqueue, the byte cap, `RetryLaterError` → paused, and the step cap.
  - [ ] 7.2 Add the fixture site `tests/fixtures/exhume/site-a/`, a fake `getRawCapture` that serves it, and a fake private Blob.
  - [ ] 7.3 Write tests: a full crawl to `risen` with the expected counts and events; the budget; pause and resume; 404 → missing; retries; the page cap at 25; the asset cap; the byte cap; the step cap; two runners on one Job doing no duplicate work.
  - _Requirements: 2.1, 2.6–2.10, 3.1–3.7, 5.1–5.3_

- [ ] 8. Start and step APIs
  - [ ] 8.1 Implement `startExhumation`:
    - the Last Good Snapshot via the tombstone-lookup functions (a cache hit);
    - dedupe on `(original_url, snapshot_ts)`, the storage budget, the slug, and the seed page.
  - [ ] 8.2 Write the handlers in `lib/exhume/start-api.ts` and `step-api.ts`, and the routes `app/api/exhume/route.ts` and `app/api/exhume/step/route.ts` (`maxDuration = 60`, request read before `try`).
  - [ ] 8.3 Write handler tests: 202, 200 for an already risen Site, the existing Job returned, 400, 404 `NO_REMAINS`, 429 with `Retry-After`, 503 `ARCHIVE_UNAVAILABLE`/`CRYPT_FULL`, 500 generic; step input validation.
  - _Requirements: 1.2–1.10, 2.1_

- [ ] 9. Serving on the Content Origin
  - [ ] 9.1 Implement `lib/exhume/serve.ts` (lookup, Blob read, content headers, 404 page) and `app/r/[slug]/[[...path]]/route.ts`.
  - [ ] 9.2 Extend `proxy.ts` with host routing (content host: `/r/*` only; app host: never `/r/*`) and widen the matcher.
  - [ ] 9.3 Write tests:
    - every header from `security.md` on 200 and 404 responses, the stored content type, the `removed` Site;
    - the proxy in both directions, and the tomb-slug 404 unchanged;
    - the app's CSP never applied to `/r/*`.
  - [ ] 9.4 Add local dev notes to the README: the app at `localhost:3000`, content at `127.0.0.1:3000`.
  - _Requirements: 6.1–6.7_

- [ ] 10. Viewer and takedown
  - [ ] 10.1 Write `app/rise/[slug]/page.tsx`: the sandboxed iframe, the archive-copy notice, links to the tomb and takedown, `noindex`, and the not-risen and removed states.
  - [ ] 10.2 Write `app/takedown/page.tsx`.
  - [ ] 10.3 Write `scripts/site-remove.mts` and the `site:remove` npm script, with a PGlite + fake Blob test.
  - _Requirements: 7.1–7.4_

- [ ] 11. Séance crawl UI
  - [ ] 11.1 Write `components/exhume-state.ts` (the reducer and `milestone()`) and unit-test every transition and milestone rule.
  - [ ] 11.2 Write `components/Candle.tsx` and `components/SeanceLog.tsx` to `design-system.md`, with tests for their pure helpers.
  - [ ] 11.3 Write `components/ExhumePanel.tsx`: the Exhume button, the sequential step loop, waiting for pause or queue, retrying failed steps, the result and the link to the Viewer. Wire it into `TombView`.
  - [ ] 11.4 Extend `scripts/a11y-e2e.mts`: an exhumation against recorded API responses (keyboard, log role, milestones announced, Viewer iframe sandbox attributes, axe), plus screenshots of the panel and the Viewer.
  - _Requirements: 8.1–8.7_

- [ ] 12. Final verification
  - [ ] 12.1 Run the full suite, typecheck, lint, `next build` and `npm run test:a11y` locally.
  - [ ] 12.2 Run `npm run db:migrate` on Neon; deploy a preview; exhume one small real dead site; check `/r/<slug>/` is served only on the Content Origin with the right headers, and the Viewer frames it.
  - [ ] 12.3 Deploy production; repeat the check logged out; log timings, counts and screenshots in `KIRO_USAGE.md`.
  - [ ]* 12.4 Pick and pre-warm 2–3 demo sites (plan section 15) so the video doesn't depend on Archive speed.
  - _Requirements: all_
