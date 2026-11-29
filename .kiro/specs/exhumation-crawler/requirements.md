# Requirements: Exhumation Crawler

## Introduction
From a tombstone, the user presses **Exhume**. Revenant crawls the site's Last Good Snapshot in the Internet Archive and rebuilds it as a small static site. It then serves the site in **Faithful** mode, the original look, from the separate content origin, inside a sandboxed viewer. This is the Séance → Rise part of the product flow (`product.md`, feature B, plus the Faithful half of D).

The crawler runs as a resumable, step-wise job, so it works within serverless time limits. It reuses `lib/wayback.ts`, so the limiter, cache and etiquette are unchanged. Every resurrected byte is untrusted, and `security.md` applies throughout.

Out of scope here: nearest-capture repair of missing assets, the "organs restored %" report and placeholders (`asset-harvest` spec); Reborn mode; ZIP export.

## Glossary
- **Exhumation**: one crawl of one site at one snapshot timestamp.
- **Site**: a stored exhumation, identified by an unguessable **Site Slug** (e.g. `geocities-com-7q2kx9m4bd3f`).
- **Job**: the work record of an Exhumation. Its state lives in Neon.
- **Step**: one call of `POST /api/exhume/step`. It does at most `STEP_BUDGET_MS` of work, then returns.
- **File**: one crawled URL, either a **page** (any URL followed from a link) or an **asset** (image, stylesheet, script, font, media). Stored in the private Blob store.
- **Local Path**: the path a File is served at, under `/r/<site-slug>/`.
- **Same Site**: the same registrable domain as the exhumed URL (tldts / Public Suffix List).
- **Content Origin**: `CONTENT_ORIGIN`, a different site from the app origin (`security.md`).
- **Viewer**: the app page that frames a Site in a sandboxed iframe.

## Requirement 1: Start an exhumation
**User story:** As a user looking at a tombstone, I want one button that brings the site back.

1. WHERE a lookup result has `archive` `"ok"` or `"stale"` and a `bestSnapshotTs`, THE tomb page SHALL show an **Exhume** button.
2. WHEN the user presses Exhume, THE client SHALL call `POST /api/exhume` with the Normalized URL only. THE server SHALL NOT trust a snapshot timestamp sent by the client.
3. WHEN `POST /api/exhume` receives a URL, THE system SHALL normalize it with `normalizeUrl` (Requirement 2 of tombstone-lookup applies), and SHALL find the Last Good Snapshot through `lib/wayback.ts`. That lookup is normally a cache hit from the tombstone that was just shown.
4. IF a Site already exists for the same Normalized URL and snapshot timestamp with status `risen`, THEN THE API SHALL return it without starting a new crawl.
5. IF a Job for that Site is still running, THEN THE API SHALL return the existing Job, so starting is idempotent.
6. IF the URL has no Last Good Snapshot, THEN THE API SHALL return 404 with code `NO_REMAINS`.
7. IF the Archive is unavailable and nothing is cached, THEN THE API SHALL return 503 with code `ARCHIVE_UNAVAILABLE`.
8. THE API SHALL rate-limit starts per IP in the `jobs` bucket (`EXHUME_RATE_LIMIT` per hour, default 3) and return 429 with `Retry-After` when exceeded.
9. IF `EXHUME_MAX_ACTIVE_JOBS` (default 2) Jobs are already crawling, THEN THE new Job SHALL wait in phase `queued`, and steps SHALL report its place in line.
10. IF total stored bytes across all Sites exceed `STORAGE_BUDGET_BYTES`, THEN THE API SHALL refuse new exhumations with 503 and code `CRYPT_FULL`.
11. THE Site Slug SHALL be a readable host prefix plus at least 60 random bits, encoded as base32 (12 or more characters), so Sites are unlisted and can't be guessed.

## Requirement 2: Step-wise, resumable crawling
**User story:** As the operator, I want crawls that survive serverless time limits, retries and duplicate tabs.

1. WHEN `POST /api/exhume/step` is called with a Job id, THE system SHALL do crawl work for at most `STEP_BUDGET_MS` (default 20000). It SHALL then return the Job's phase, counts and the new events.
2. THE system SHALL keep all crawl state in Neon (tables `sites`, `jobs`, `files`, `job_events`). No state SHALL live in memory between steps.
3. THE system SHALL claim work with a lease (`state = 'working'`, `lease_until`), using a single atomic statement with `FOR UPDATE SKIP LOCKED`. Concurrent steps for the same Job SHALL NOT process the same File.
4. IF a lease expires before its File is finished (for example, the function was killed), THEN a later step SHALL reclaim that File.
5. THE system SHALL make every write idempotent. Enqueueing a URL that is already known SHALL do nothing (unique `(site_id, url)`). Completing a File SHALL only change rows still leased as `working`.
6. WHILE a step runs, THE system SHALL NOT start a new fetch that can't finish before the step's deadline (the `Deadline` helper, with a 1.5 s minimum request time).
7. IF the Archive asks to retry later (`RetryLaterError`), THEN THE Job SHALL move to phase `paused` with `resume_after`. Steps before that time SHALL return at once, with the wait in milliseconds, and the log SHALL say so in plain words.
8. IF a File fails with a retryable error, THEN THE system SHALL retry it on a later step, up to 3 attempts. After that it SHALL mark the File `failed` and continue.
9. WHEN no File is `queued` or `working`, THE system SHALL finish the Job: compute counts, set the Site to `risen`, and log the rise.
10. THE system SHALL cap one Job at `EXHUME_MAX_STEPS` steps (default 80). After the cap it SHALL finish with what it has.

## Requirement 3: What gets crawled
**User story:** As a user, I want the site as it was, not the whole web.

1. THE crawler SHALL start from the Normalized URL at the Last Good Snapshot timestamp and SHALL fetch every File with `id_` (raw bytes) through `lib/wayback.ts`. That gives the shared limiter (max 3 concurrent, at least 1 s apart per slot), the User-Agent, retries and the cache, with no changes.
2. THE crawler SHALL request each File at the Job's snapshot timestamp, and SHALL record the timestamp the Archive actually served (from the redirect) as `source_ts`.
3. THE crawler SHALL crawl pages breadth-first (by depth, then discovery order). It SHALL follow only page links that are Same Site, up to `EXHUME_MAX_PAGES` (default 25) pages and depth 5.
4. THE crawler SHALL fetch assets referenced by stored pages and stylesheets from any host, up to `EXHUME_MAX_ASSETS` (default 150), `EXHUME_MAX_ASSET_BYTES` (default 3 MB) each, and `EXHUME_MAX_SITE_BYTES` (default 25 MB) per Site.
5. THE crawler SHALL NOT fetch anything from the original live hosts. Every fetch SHALL go to the Archive only.
6. IF the Archive answers 404 for a File, THEN THE system SHALL mark it `missing`. Missing assets are left for the `asset-harvest` spec.
7. THE crawler SHALL parse only HTML pages and CSS files for links. Other content types SHALL be stored as they are.

## Requirement 4: Link extraction and rewriting
**User story:** As a user, I want the resurrected site's links and images to work, served by Revenant.

1. THE rewriter SHALL find URLs in:
   - `a`/`area` `href`, `frame`/`iframe` `src`;
   - `img` `src` and `srcset`, `source` `src`/`srcset`, `input[type=image]` `src`, `video`/`audio` `src` and `poster`, `embed` `src`, `object` `data`;
   - `link` `href` for stylesheets, icons and preloads, `script` `src`;
   - the legacy `background` attribute on `body`, `table`, `td` and `th`;
   - `meta http-equiv="refresh"`;
   - CSS `url()` and `@import`, both in stylesheets and in `style` attributes and elements.
2. THE rewriter SHALL resolve each URL against the page URL and any `<base href>`, then remove the `<base>` element.
3. THE rewriter SHALL unwrap URLs already in Wayback form (`https://web.archive.org/web/<ts><flag>/<url>`) to their original URL before classifying them.
4. THE rewriter SHALL rewrite:
   - Same Site page links to their Local Path;
   - asset URLs on any host to their Local Path;
   - external page links (other sites) to `https://web.archive.org/web/<snapshot_ts>/<url>`.
5. THE rewriter SHALL keep `mailto:`, `tel:`, fragment-only (`#x`) and `data:` URLs. It SHALL replace `javascript:` URLs with `#`.
6. THE rewriter SHALL remove Wayback toolbar remnants: the `BEGIN/END WAYBACK TOOLBAR INSERT` blocks, `<script>` and `<link>` elements pointing at `web.archive.org/_static`, and `web.archive.org` analytics scripts.
7. THE rewriter SHALL remove `<meta http-equiv="Content-Security-Policy">`, set `<meta charset="utf-8">`, and add `<meta name="robots" content="noindex">`. It SHALL store HTML as UTF-8, decoded with the tombstone-lookup charset rules.
8. THE Local Path function SHALL be pure and deterministic. It SHALL depend only on the URL and the Site, so pages can link to Files that haven't been crawled yet.
9. THE rewriter SHALL be idempotent: rewriting already-rewritten HTML or CSS changes nothing.
10. Every Local Path SHALL start with `/r/<site-slug>/` once resolved against the Content Origin. It SHALL contain no `..` segment, backslash or encoded `/` or `\`, and SHALL never escape `/r/<site-slug>/`.
11. No rewritten resource URL (anything loaded rather than navigated) SHALL point off the Content Origin, except `data:`. No rewritten URL of any kind SHALL point at the original live host.

## Requirement 5: Storage
**User story:** As the operator, I want resurrected files kept private and served only by us.

1. THE system SHALL store every File in the private Blob store via `lib/storage.ts`: `access: "private"`, `addRandomSuffix: true`, `contentType: "application/octet-stream"`.
2. THE system SHALL store the real content type, byte size, `source_ts` and Blob URL in the File's row. Blob URLs SHALL never be sent to the browser.
3. THE system SHALL store a File's body before its row is marked `stored`, so a stored row never points at a missing blob.

## Requirement 6: Serving Faithful mode on the Content Origin
**User story:** As a user, I want to browse the risen site, and the app must stay safe from its old scripts.

1. THE system SHALL serve Files only at `GET /r/<site-slug>/<local-path>` on the Content Origin.
2. `proxy.ts` SHALL return 404 for every non-`/r/*` path on the Content Origin host, and for every `/r/*` path on any other host. The app origin SHALL never serve resurrected bytes.
3. THE route SHALL look up the File by Site Slug and Local Path in Neon. It SHALL read the bytes from the private Blob store on the server, and SHALL respond with the stored content type.
4. THE route SHALL send the `security.md` headers on every response: the content CSP (including `sandbox allow-scripts` and `frame-ancestors {APP_ORIGIN}`), `X-Robots-Tag: noindex, nofollow, noarchive`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Access-Control-Allow-Origin: *`. It SHALL send no cookies.
5. IF the Site doesn't exist, has status `removed`, or has no File at that Local Path, THEN THE route SHALL return a plain 404 page ("This bone wasn't recovered") with the same headers.
6. THE route SHALL send `Cache-Control: public, max-age=300`, so a takedown takes effect within minutes.
7. WHERE the app runs locally, THE app origin SHALL be `http://localhost:3000` and the Content Origin `http://127.0.0.1:3000`: different hosts, so different sites.

## Requirement 7: Viewer on the app origin
**User story:** As a user, I want to see the risen site inside Revenant, clearly marked as an archive copy.

1. THE Viewer SHALL be at `/rise/<site-slug>` on the app origin. It SHALL embed `{CONTENT_ORIGIN}/r/<site-slug>/` in an `iframe` with `sandbox="allow-scripts"` (never `allow-same-origin`, `allow-top-navigation`, `allow-popups` or `allow-forms`), `referrerpolicy="no-referrer"` and a descriptive `title`.
2. THE Viewer SHALL show, outside the iframe:
   - the original URL and snapshot date;
   - a notice that this is an archive copy rebuilt from the Internet Archive, not the owner's site;
   - links back to the tomb and to the Takedown page.
3. THE Viewer SHALL be `noindex`. IF the Site isn't `risen`, THEN it SHALL link back to the tomb page instead of showing an empty frame.
4. THE app SHALL have a Takedown page (`/takedown`) explaining how owners can ask for removal (`TAKEDOWN_EMAIL`). An operator script SHALL delete a Site's rows and blobs and set it to `removed`.

## Requirement 8: Séance crawl log and candles
**User story:** As a user, I want to watch the exhumation happen, with real progress.

1. WHILE a Job runs, THE tomb page SHALL keep calling the step endpoint until the Job is `done` or `failed`, and SHALL show the returned events in a **SeanceLog**.
2. THE events SHALL be real per-File results written by the server, for example "Exhumed /about.html — 14 of 22 bones recovered" or "Couldn't recover /cgi-bin/counter.gif (not in the Archive)". THE system SHALL NOT invent or pad events.
3. THE SeanceLog SHALL use `role="log"` with `aria-live="off"`, so each line isn't read aloud. A separate polite status line SHALL announce only milestones: start, every 5 pages, phase changes, pause, and the result.
4. THE page SHALL show one **Candle** per phase: **Bones** (pages), **Organs** (assets) and **Rise** (finishing). Each SHALL use a native `<progress>` with a label and visible numbers. The flame is decorative, and flickers only under `motion-safe`.
5. WHEN the Job finishes, THE page SHALL show the result ("Risen: 22 bones and 87 organs recovered, 4 missing") and a link to the Viewer.
6. IF the Job is paused, THEN THE page SHALL say why and resume on its own when `resume_after` passes. IF the Job fails, THEN it SHALL say what happened and offer to try again.
7. All of it SHALL meet `design-system.md` (tokens, focus, keyboard, reduced motion) and pass `npm run test:a11y`.

## Requirement 9: Testing
**User story:** As the developer, I want the rewriter and the job machinery proven.

1. Property-based tests (fast-check) SHALL check, on generated HTML and CSS containing generated URLs (relative, absolute, protocol-relative, Wayback-wrapped, `javascript:`, `data:`, encoded traversal attempts, backslashes, other hosts):
   - rewriting is idempotent;
   - every resource URL in the output is a Local Path or `data:`;
   - every navigational URL is a Local Path, a `web.archive.org/web/` URL, `mailto:`/`tel:`, or a fragment;
   - no output URL points at the original live host;
   - every Local Path, resolved against the Content Origin, stays under `/r/<site-slug>/`.
2. Property tests SHALL show `localPath` is deterministic, and that distinct canonical URLs on the same host get distinct Local Paths.
3. Queue tests against real Postgres (PGlite) SHALL cover: atomic claim with `SKIP LOCKED`, the exact page cap under concurrent enqueue, idempotent enqueue, lease-expiry reclaim, guarded completion and finishing counts.
4. Step-runner tests with fakes SHALL cover: budget respected, pause on `RetryLaterError`, 3-attempt retries, 404 → missing, finishing, and the step cap.
5. Route and proxy tests SHALL cover: headers on every `/r` response, the stored content type, 404 cases, and host routing in both directions.
6. Tests SHALL NOT use the network. Crawls run against a fixture site behind a fake Wayback client.
