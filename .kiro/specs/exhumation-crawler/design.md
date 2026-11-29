# Design: Exhumation Crawler

## Overview
An Exhumation is a Job stored in Neon. The browser drives it: it calls `POST /api/exhume/step` in a loop, and each call claims a few Files, fetches them from the Archive through `lib/wayback.ts`, rewrites and stores them, and returns within `STEP_BUDGET_MS`. Nothing lives in memory between steps, so a killed function, a second tab or a retry can't corrupt a crawl.

Rewriting is pure. A File's Local Path is computed from its URL alone, so a page can link to pages that haven't been crawled yet, and the rewriter can be property-tested in isolation.

Serving is separate from the app. `proxy.ts` routes by Host header. On the Content Origin only `/r/*` exists; the route reads bytes from the private Blob store and sends them with the content CSP and sandbox. The app origin frames it in a sandboxed iframe.

```mermaid
sequenceDiagram
  participant U as Tomb page (app origin)
  participant S as POST /api/exhume, /step
  participant Q as Neon (jobs, files, job_events)
  participant W as lib/wayback.ts (limiter + cache)
  participant B as Blob (private)
  participant C as /r/<slug>/… (content origin)
  U->>S: POST /api/exhume {url}
  S->>W: Last Good Snapshot (cache hit)
  S->>Q: upsert site + job, enqueue seed page
  loop until done
    U->>S: POST /step {jobId, after}
    S->>Q: claim ≤ N files (lease, SKIP LOCKED)
    S->>W: id_ fetch at snapshot ts
    S->>S: rewrite HTML/CSS, extract links
    S->>B: put body (private, octet-stream)
    S->>Q: mark stored, enqueue links, append events
    S-->>U: {phase, counts, events}
  end
  U->>U: Viewer /rise/<slug>: iframe sandbox="allow-scripts"
  U->>C: GET /r/<slug>/ (Host = CONTENT_ORIGIN)
  C->>Q: file by (slug, local_path)
  C->>B: get body (server only)
  C-->>U: bytes + content CSP + sandbox + noindex
```

## Modules
| File | Kind | Responsibility |
|---|---|---|
| `lib/exhume/paths.ts` | pure | `canonicalUrl`, `localPath(url, site)`, `isSameSite`, `siteSlug(host, random)` |
| `lib/exhume/extract.ts` | pure | Find every URL in HTML (cheerio) and CSS, with its kind (`page`/`asset`) and attribute |
| `lib/exhume/rewrite.ts` | pure | `rewriteHtml`, `rewriteCss`, `unwrapWayback`, `stripToolbar`; returns new text + discovered URLs |
| `lib/exhume/queue.ts` | server-only | SQL for sites, jobs, files and events: create, enqueue (with caps), claim, complete, finish |
| `lib/exhume/step.ts` | server-only | `runStep(jobId, deps)`: the budgeted work loop |
| `lib/exhume/start.ts` | server-only | `startExhumation(url)`: snapshot, dedupe, slug, seed |
| `lib/exhume/serve.ts` | server-only | `serveFile(host, slug, path)` → `Response` with content headers |
| `app/api/exhume/route.ts`, `app/api/exhume/step/route.ts` | routes | Validation, rate limits, error mapping (handlers in `lib/exhume/*-api.ts` for testing) |
| `app/r/[slug]/[[...path]]/route.ts` | route | Content origin GET → `serveFile` |
| `proxy.ts` | proxy | Host routing (content origin: `/r/*` only; app origin: never `/r/*`), plus the existing tomb-slug 404 |
| `app/rise/[slug]/page.tsx` | page | Viewer: sandboxed iframe and archive-copy notice |
| `app/takedown/page.tsx` | page | How to request removal |
| `components/ExhumePanel.tsx` | client | Exhume button, step loop, SeanceLog, Candles, result |
| `components/SeanceLog.tsx`, `components/Candle.tsx` | UI | `design-system.md` vocabulary |
| `components/exhume-state.ts` | pure | Reducer for the step loop and milestone selection |
| `scripts/site-remove.mts` | script | Takedown: delete a Site's blobs and rows, mark it `removed` |
| `db/migrations/0003_exhumation.sql` | SQL | New tables |

## Data model (`db/migrations/0003_exhumation.sql`)
Plan section 8 had separate `pages` and `assets` tables. Here they are **one `files` table with `kind`**: the queue, lease and cap logic then lives in one place, and pages and assets share one Local Path namespace. `job_events` replaces the plan's `jobs.log` jsonb, so the log is append-only and pageable by id.

```sql
create table sites (
  id            bigserial primary key,
  slug          text not null unique,                 -- e.g. geocities-com-7q2kx9m4bd3f
  original_url  text not null,                        -- Normalized URL
  snapshot_ts   text not null check (snapshot_ts ~ '^\d{14}$'),
  status        text not null check (status in ('crawling','risen','failed','removed')),
  pages_stored  int not null default 0,
  assets_stored int not null default 0,
  files_missing int not null default 0,
  files_failed  int not null default 0,
  bytes_stored  bigint not null default 0,
  created_at    timestamptz not null default now(),
  risen_at      timestamptz,
  unique (original_url, snapshot_ts)
);

create table jobs (
  id           uuid primary key default gen_random_uuid(),
  site_id      bigint not null references sites(id) on delete cascade,
  phase        text not null check (phase in ('queued','crawling','paused','finishing','done','failed')),
  resume_after timestamptz,
  steps        int not null default 0,
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index jobs_active on jobs (phase) where phase in ('queued','crawling','paused','finishing');

create table files (
  id            bigserial primary key,
  site_id       bigint not null references sites(id) on delete cascade,
  kind          text not null check (kind in ('page','asset')),
  url           text not null,                        -- canonical original URL
  local_path    text not null,                        -- under /r/<slug>, starts with '/'
  depth         int  not null default 0,
  state         text not null check (state in ('queued','working','stored','missing','failed','skipped')),
  attempts      int  not null default 0,
  lease_until   timestamptz,
  source_ts     text,
  content_type  text,
  bytes         int,
  blob_url      text,                                 -- private Blob URL; never sent to a browser
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (site_id, url),
  unique (site_id, local_path)
);
create index files_claim on files (site_id, state, kind, depth, id);

create table job_events (
  id      bigserial primary key,
  job_id  uuid not null references jobs(id) on delete cascade,
  at      timestamptz not null default now(),
  level   text not null check (level in ('info','warn','error')),
  kind    text not null,                              -- file_stored, file_missing, file_failed, phase, paused, risen…
  path    text,                                       -- Local Path, for display
  message text not null
);
```

## Paths and slugs (`lib/exhume/paths.ts`, pure)
- `canonicalUrl(raw, base)`:
  - Resolve against `base`; only `http:`/`https:` pass.
  - Lowercase the host, drop the default port and the fragment, keep the query exactly.
  - Drop `/index.html`? **No**: paths stay as captured. The Archive treats `/` and `/index.html` as different URLs, and so do we.
- `isSameSite(url, site)`: `registrableDomain(host) === registrableDomain(site host)`, from `lib/domain.ts`.
- `localPath(url, site)`, deterministic:
  1. `p` = the URL's pathname. The WHATWG parser has already resolved dot segments and percent-encoded unsafe characters.
  2. Encode the host. On the Site's own host, or its `www.`/non-`www.` twin, the path is used as is. On any other host, prefix `/_h/<host>`.
  3. With a query, append `__q<8 hex>` (SHA-1 of the raw query, truncated) to the last segment, so distinct queries get distinct paths and no `?` reaches the route.
  4. Sanitize:
     - Percent-decode once to test, and reject the path if it holds `..`, `\`, `%2f`, `%5c` or `%00` in any case. A rejected URL gets `/_x/<hash>`.
     - Collapse `//`, and make sure the path starts with `/`.
  5. Return `/r/<slug>` + path.

  Resolving a returned path with `new URL(path, CONTENT_ORIGIN)` always gives a pathname that starts with `/r/<slug>/` (P3).
- `siteSlug(host, random)`: the host with `.` replaced by `-`, cut to 30 characters, then `-` and 12 base32 characters from 60 random bits (`crypto.getRandomValues`). The random source is injected for tests.

## Extraction and rewriting (`lib/exhume/extract.ts`, `rewrite.ts`, pure)
- **Parsing:** HTML is parsed with cheerio (already a dependency), after decoding with `decodeBody` from tombstone-lookup.
- **Extraction:** the attribute table in Requirement 4.1 is a constant, with one row per `(selector, attribute, kind, parser)`. `srcset` is split into candidates and each URL is rewritten while the descriptor is kept. `meta refresh` gets its `url=` part rewritten. CSS uses a small tokenizer for `url(…)` and `@import` (strings, unquoted, escapes), not regex replace on the whole file.
- **`unwrapWayback(u)`:** `^https?://web\.archive\.org/web/\d{1,14}(?:[a-z]{2}_)?/(.+)$` → the inner URL, with a scheme added if it's missing.
- **`classify(u)`:**
  - **Local Path already:** `u` is a Local Path for this Site → keep it. This is what makes the rewriter idempotent.
  - **Kept:** `data:`, `mailto:`, `tel:` and fragments.
  - **`javascript:`** → `#`.
  - **Page:** a same-site navigational URL → its Local Path, and a discovered page.
  - **External page:** another site's navigational URL → `https://web.archive.org/web/<snapshot_ts>/<canonical>`.
  - **Asset:** a resource URL (any host) → its Local Path, and a discovered asset.
  - **Anything unparseable:** a navigational value becomes `#`, a resource value becomes the empty string.
- **Cleanup:**
  - **Toolbar:** remove the comment-delimited Wayback toolbar block, plus `script`/`link` elements whose URL is on `web.archive.org/_static`, `archive.org/includes/` or `analytics.archive.org`.
  - **Meta:** remove `<base>` and `<meta http-equiv=content-security-policy>`. Replace any charset meta with `<meta charset="utf-8">` and add `<meta name="robots" content="noindex">` as the first children of `<head>`, creating `<head>` if needed.
- **Output:** `{ text, discovered: { pages: Url[], assets: Url[] } }`. HTML is serialized by cheerio as UTF-8. CSS keeps its formatting; only URL tokens change.
- **Not rewritten:** JavaScript is stored as is. Old scripts that build URLs at runtime may break, and they run sandboxed (`security.md`).

## Queue (`lib/exhume/queue.ts`)
All statements are tagged templates through `lib/db.ts` (`neon()` over HTTP; each statement is its own transaction).
- **Create** (`startExhumation`):
  - `insert into sites … on conflict (original_url, snapshot_ts) do update set original_url = excluded.original_url returning *`, which gives the existing Site or the new one.
  - Then insert a `jobs` row unless an active Job for the Site exists. That check is one statement using `where not exists`.
- **Enqueue with caps:** one statement locks the Site row so concurrent steps serialize, then inserts only below the cap:
  ```sql
  with s as (select id from sites where id = ${siteId} for update),
       n as (select count(*)::int as c from files where site_id = ${siteId} and kind = ${kind})
  insert into files (site_id, kind, url, local_path, depth, state)
  select ${siteId}, ${kind}, u.url, u.local_path, ${depth}, 'queued'
  from s, n, unnest(${urls}::text[], ${paths}::text[]) as u(url, local_path)
  where n.c < ${cap}
  on conflict do nothing
  ```
  The statement can overshoot by at most one batch, so the caller trims each batch to `cap − c` first. A PGlite test checks the exact cap under concurrent enqueue.
- **Claim:**
  ```sql
  update files set state = 'working', lease_until = now() + interval '90 seconds', attempts = attempts + 1, updated_at = now()
  where id in (
    select id from files
    where site_id = ${siteId}
      and (state = 'queued' or (state = 'working' and lease_until < now()))
      and attempts < 3
    order by (kind = 'asset'), depth, id
    limit ${n}
    for update skip locked)
  returning *
  ```
  Pages come first, breadth-first.
- **Complete:**
  - `update files set state = ${s}, … where id = ${id} and state = 'working'`. It is a no-op if another step already completed the File.
  - Site counters are updated in the same statement through a CTE, so `pages_stored`, `assets_stored` and `bytes_stored` stay exact.
- **Give up:** any File with `attempts >= 3` and an expired lease becomes `failed` at the start of each step.
- **Finish:** when the count of `queued` or `working` Files is 0, set the Job to `finishing`, then `done`, and the Site to `risen` with `risen_at`. Both updates are guarded on the current phase.
- **Events:** `insert into job_events …`. Reads are `where job_id = ${id} and id > ${after} order by id limit 200`.

## Step runner (`lib/exhume/step.ts`)
```ts
interface StepResult {
  phase: JobPhase; position?: number; resumeAfterMs?: number;
  counts: { pagesStored: number; pagesFound: number; assetsStored: number; assetsFound: number; missing: number; failed: number };
  events: JobEvent[]; done: boolean;
}
function runStep(jobId: string, after: number, deps?: StepDeps): Promise<StepResult>;
```
1. Load the Job and Site.
   - If the phase is `done` or `failed`, return its state.
   - If `paused` and `resume_after` is in the future, return `resumeAfterMs`.
   - If `queued`, check the active-Job cap and either return the Job's place in line or move it to `crawling`.
2. Create `createDeadline(STEP_BUDGET_MS)`, and increment `steps`. Past `EXHUME_MAX_STEPS`, finish.
3. Loop while `deadline.canFit(MIN_REQUEST_MS)`:
   1. Claim up to 3 Files (the limiter's concurrency). With none claimed and none working, finish.
   2. Process them concurrently with `Promise.allSettled`:
      - Fetch: `getRawCapture(snapshotTs, file.url, { deadline, maxAttempts: 2 })`.
      - A 404 marks the File `missing`. A body over the size limit marks it `skipped`.
      - HTML or CSS: `rewrite…` it, enqueue the discovered pages (depth + 1, page cap) and assets (asset cap).
      - `putObject("sites/<slug>/<sha>", body)`, then complete the File and append an event.
   3. `RetryLaterError` → set the Job to `paused` with `resume_after`, log it, stop the loop.
   4. Other `ArchiveUnavailableError`s release the lease (`state = 'queued'`) for a later step.
4. Return the counts, the events after `after`, and `done`.

The byte cap is checked before each store using `sites.bytes_stored`. Over the cap, remaining assets are marked `skipped`, with one event.

## API
- **`POST /api/exhume`** `{ url }`:
  - Rate limit: bucket `jobs`, `EXHUME_RATE_LIMIT` per 3600 s. `hit_rate_limit` already takes the window; `hitRateLimit` gains a `windowSeconds` argument.
  - Normalize the URL, then run `startExhumation`.
  - Returns 202 `{ jobId, siteSlug, viewerPath, status }`, or 200 when the Site is already `risen`.
  - Errors: 400 / 404 `NO_REMAINS` / 429 / 503 `ARCHIVE_UNAVAILABLE` or `CRYPT_FULL` / 500.
- **`POST /api/exhume/step`** `{ jobId, after }`:
  - `jobId` must be a UUID and `after` a non-negative integer. Then `runStep`.
  - `maxDuration = 60`, with `STEP_BUDGET_MS` 20000 by default.
  - No per-IP rate limit, because steps are bounded per Job (`EXHUME_MAX_STEPS`), not per caller.
- Both read the request before any `try`, because of the Cache Components prerender bail-out (see tombstone-lookup task 17). Both send `Cache-Control: no-store`.

## Serving (`proxy.ts`, `app/r/[slug]/[[...path]]/route.ts`, `lib/exhume/serve.ts`)
- **`proxy.ts` matcher:** every path except `/_next/static`, `/_next/image` and `/favicon.ico`.
  - **Content host** (the host of `CONTENT_ORIGIN`): anything outside `/r/*` → plain 404. `/r/*` → `next()`.
  - **Any other host:** `/r/*` → 404. `/tomb/:slug` keeps the existing `decodeSlug` check.
- **`serveFile`:**
  - Join the Site (`status <> 'removed'`) with the File (`state = 'stored'` and `local_path` = the request path). The path comes from the URL, is compared as an exact string, and is never used as a Blob key (`security.md`).
  - Read the body with `getObject(blob_url)` and respond with the stored `content_type`.
- **Headers:** a constant built from `CONTENT_ORIGIN` and `NEXT_PUBLIC_APP_URL`:
  - the `security.md` CSP plus `sandbox allow-scripts`;
  - `X-Robots-Tag`, `nosniff`, `Referrer-Policy: no-referrer`, `Access-Control-Allow-Origin: *`;
  - `Cache-Control: public, max-age=300`.

  The app-wide headers in `next.config.ts` already exclude `/r/*`, so the two CSPs never combine.
- **404 body:** a small inline HTML page ("This bone wasn't recovered from the archive"), sent with the same headers.
- **Local dev:** app at `http://localhost:3000`, content at `http://127.0.0.1:3000`, one `next dev`. The Host header tells them apart.
- **Previews:** per-deployment URLs count as app hosts, and `CONTENT_ORIGIN` (Preview) points at the production content domain. This works because both use the same Neon and Blob.

## Viewer and takedown
- **`/rise/[slug]`** (server):
  - Await `params` inside `<Suspense>`. Load the Site; a missing or `removed` Site is a 404.
  - A Site that isn't `risen` shows a link to its tomb.
  - A `risen` Site shows:
    - a heading with the original host and the snapshot date;
    - a notice that this is an archive copy rebuilt from the Internet Archive, and not the owner's site;
    - links back to the tomb and to Takedown;
    - the iframe: `src={CONTENT_ORIGIN}/r/<slug>/`, `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`, `title="Resurrected copy of <host>"`, `loading="lazy"`. It fills the viewport minus the chrome.
  - Metadata: `robots: noindex`.
- **`/takedown`:** plain instructions and `TAKEDOWN_EMAIL`.
- **`scripts/site-remove.mts <slug>`:** deletes every `blob_url` of the Site with `deleteObject`, deletes the `files` and `job_events` rows, and sets the Site to `removed` (the row is kept so the slug stays dead). The content route then 404s within the 300 s cache.

## UI (`ExhumePanel`, `SeanceLog`, `Candle`)
- **`ExhumePanel`** is rendered by `TombView` under the timeline when `archive` is `ok`/`stale` and `bestSnapshotTs` is set.
  - Its state machine (`exhume-state.ts`, pure): `idle → starting → stepping ⇄ waiting(paused/queued) → done | failed`.
  - Steps run one after another, never in parallel from one tab. A failed step is retried after 2 s, up to 3 times, before the panel shows an error.
- **`SeanceLog`:**
  - An `<ol role="log" aria-live="off">` in mono type. Each line has a `<time>`, a level icon with its label, and the message.
  - It auto-scrolls unless the user has scrolled up, and keeps at most 200 lines.
- **Milestones:** one sr-only `role="status"` line. `milestone(prev, next)` in `exhume-state.ts` decides when it changes: start, every 5 pages stored, phase changes, pause or resume, and the result.
- **`Candle`:** a `<label>` and `<progress value max>` with visible "14 / 22". The flame is an `aria-hidden` SVG that flickers under `motion-safe` and stays static under reduced motion. The three phases are **Bones** (pages), **Organs** (assets) and **Rise** (finishing). The design system's Harvest, Reborn and Score candles belong to later specs.
- **Result:** "Risen: 22 bones and 87 organs recovered, 4 missing", with a primary link to the Viewer.

## New env vars (`.env.example`)
- `STEP_BUDGET_MS=20000`: already listed.
- `EXHUME_MAX_PAGES=25`, `EXHUME_MAX_ASSETS=150`.
- `EXHUME_MAX_ASSET_BYTES=3145728`, `EXHUME_MAX_SITE_BYTES=26214400`.
- `EXHUME_MAX_ACTIVE_JOBS=2`, `EXHUME_MAX_STEPS=80`.
- `EXHUME_RATE_LIMIT=3` (per hour per IP).
- `STORAGE_BUDGET_BYTES=838860800` (about 800 MB of the free 1 GB Blob tier).
- `TAKEDOWN_EMAIL=`.

## Error handling
| Situation | Result |
|---|---|
| No Last Good Snapshot | 404 `NO_REMAINS`; the button explains |
| Archive down when starting, nothing cached | 503 `ARCHIVE_UNAVAILABLE`, Retry |
| `RetryLaterError` during a step | Job `paused` until `resume_after`; the log says so; the client waits |
| Function killed mid-step | Leases expire after 90 s; the next step reclaims |
| File 404 in the Archive | `missing`, with an event; it doesn't fail the Job |
| A File fails 3 times | `failed`, with an event; the crawl continues |
| Byte cap reached | Remaining assets `skipped`, one event |
| Storage budget reached | New exhumations get 503 `CRYPT_FULL` |
| Unknown `/r` path | 404 with content headers |
| `/r/*` on the app host | 404 from `proxy.ts` |

## Correctness properties (fast-check)
| # | Property | Requirement |
|---|---|---|
| P1 | `rewriteHtml(rewriteHtml(h)) == rewriteHtml(h)`; same for CSS | 4.9 |
| P2 | Every resource URL in the output is a Local Path of this Site or `data:` | 4.11 |
| P3 | Every Local Path resolved against the Content Origin has a pathname starting with `/r/<slug>/`, and holds no `..`, `\` or encoded separator | 4.10 |
| P4 | Every navigational URL is a Local Path, `https://web.archive.org/web/…`, `mailto:`/`tel:`, or `#…` | 4.4, 4.5 |
| P5 | No output URL has the original live host as its host | 4.11, 3.5 |
| P6 | `localPath` is deterministic. Distinct canonical URLs on the same host give distinct paths: equal paths imply equal URLs, except for SHA-1-prefix collisions | 4.8 |
| P7 | The discovered pages are exactly the same-site navigational URLs, and each one's Local Path matches the rewritten attribute | 4.4 |

**Generators:** HTML documents built from the attribute table, with random tags, attributes, nesting and whitespace. Each URL comes from a mix of relative paths, `../` chains, percent-encoded traversal (`%2e%2e%2f`, `..%5c`), backslashes, protocol-relative, other hosts, the live host, Wayback-wrapped forms, `javascript:` with odd casing, `data:`, `srcset` lists and CSS `url()` with every quoting style.

## Testing strategy
- **Pure:** `tests/lib/exhume/{paths,extract,rewrite}.test.ts`, plus `rewrite.property.test.ts` and `paths.property.test.ts` (P1–P7).
- **Queue:** `tests/lib/exhume/queue.test.ts` against PGlite, with the migration applied.
  - Claim uses `SKIP LOCKED`: two concurrent claims never share a row.
  - The page cap is exact under two concurrent enqueues.
  - Enqueue and completion are idempotent, and an expired lease is reclaimed.
  - Finishing computes the counts.
- **Runner:** `tests/lib/exhume/step.test.ts`, with a fixture site (`tests/fixtures/exhume/site-a/*`: 6 pages, frames, CSS with `url()`, a missing image, an external link) behind a fake `getRawCapture`, a fake Blob and PGlite.
  - Covers: the budget, a pause on `RetryLaterError`, retries, 404 → missing, the step cap and a full crawl to `risen`.
- **Serving:** `tests/lib/exhume/serve.test.ts` checks the headers, the stored content type, the 404s and a `removed` Site. `tests/app/proxy.test.ts` gains host-routing cases.
- **Browser:** `scripts/a11y-e2e.mts` gains an exhumation check, with `/api/exhume*` routed to recorded responses.
  - The panel works by keyboard, the log is `role="log"` with `aria-live="off"`, and the milestones are announced.
  - The Viewer iframe has `sandbox="allow-scripts"` and no `allow-same-origin`.
  - axe passes.
- **Manual:** one real small dead site, exhumed on production and logged in `KIRO_USAGE.md`.
