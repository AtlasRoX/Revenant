# Design: Tombstone Lookup

## Overview
The lookup has three parts:
1. **Pure logic** that runs anywhere: URL normalization, slug encoding, CDX parsing, life-span maths, text similarity, status classification.
2. **I/O services** that are server-only: an SSRF-guarded fetch, a polite cached Wayback client, the live checker, and the lookup orchestrator.
3. **UI**: the home search, `/tomb/[slug]`, and the `Tombstone` and `Timeline` components.

I/O functions take their dependencies (`fetch`, DNS, cache, clock, sleep) as a `deps` argument, so unit tests pass fakes instead of mocking modules.

The lookup never fails because of time or the Archive. It has a 20-second deadline. The live check always finishes within that time, and capture history comes from the Archive, from cache, or is reported as unavailable through the `archive` field.

This is the first feature, so it also sets up the project base: Next.js scaffold, `lib/env.ts`, theme tokens and fonts, security headers, the Neon migrations and `npm run db:migrate`, and the test setup.

## Architecture

```mermaid
sequenceDiagram
  participant U as Browser
  participant P as /tomb/[slug]
  participant A as GET /api/lookup
  participant L as lib/lookup.ts
  participant S as lib/status.ts
  participant W as lib/wayback.ts
  participant C as wayback_cache (Neon) + Blob (private)
  U->>P: navigate (slug)
  P->>P: decodeSlug → notFound() if invalid
  P->>A: fetch ?url=normalizedUrl (client)
  A->>A: rate limit (rate_limits table), normalize
  A->>L: lookup(url) with 20 s deadline
  par live check (≤ 10 s)
    L->>S: checkLive(url) via safe-fetch (undici, pinned DNS) + resolveNs
  and capture history
    L->>W: getCaptures(url)
    W->>C: cached row? (load body up front)
    W-->>L: network, cache or stale, or unavailable
  end
  L->>W: last good snapshot (≤ 2 id_ fetches, sequential, deadline-aware)
  L->>L: classify(live, snapshotText)
  L-->>A: LookupResult (archive: ok | stale | unavailable)
  A-->>P: 200 JSON
```

### Modules
| File | Kind | Responsibility |
|---|---|---|
| `lib/url.ts` | pure, client-safe | `normalizeUrl`, `isBlockedHost`, `isBlockedIp`, `encodeSlug`, `decodeSlug`, `cdxQueryUrl` |
| `lib/html-text.ts` | pure | `decodeBody` (charset), `visibleText`, `tokenize` |
| `lib/similarity.ts` | pure | `similarity(a, b)` |
| `lib/parking.ts` | pure | Parking nameservers, hosts and text markers; `isParkingText`, `isParkingNs`, `isParkingHost` |
| `lib/cdx.ts` | pure | `parseCdx`, `computeLifespan`, `tsToIso` |
| `lib/classify.ts` | pure | `classify(observation, snapshotText, threshold)` |
| `lib/deadline.ts` | pure | `Deadline` helper: remaining time, `canFit(ms)`, `signal` |
| `lib/safe-fetch.ts` | server-only | SSRF-guarded GET: undici `Agent` with pinned DNS, manual redirects, limits |
| `lib/wayback.ts` | server-only | Polite, cached, deadline-aware client for archive.org |
| `lib/background.ts` | server-only | `runAfterResponse(label, task)`: schedules work after the response with `after()` from `next/server` |
| `lib/status.ts` | server-only | `checkLive(url)` → `LiveObservation` |
| `lib/lookup.ts` | server-only | `lookup(url)` orchestration and partial results |
| `lib/rate-limit.ts` | server-only | `hitRateLimit(ip, bucket, limit)` via `select * from hit_rate_limit(...)` on Neon |
| `lib/db.ts` | server-only | One lazy Neon client (`neon(DATABASE_URL)`), typed query helpers, snake_case → camelCase mapping |
| `lib/storage.ts` | server-only | `putObject`, `getObject`, `deleteObject` over `@vercel/blob`, private access only |
| `lib/env.ts` | server-only | Validated env, lazy getters for the database, Blob and the rate-limit secret |
| `scripts/db-migrate.mts` | script | `npm run db:migrate`: applies `db/migrations/*.sql`, recorded in `schema_migrations` |
| `app/api/lookup/route.ts` | route | Validation, rate limit, error mapping |
| `app/page.tsx` + `components/SearchForm.tsx` | UI | Home search |
| `app/tomb/[slug]/page.tsx` + `components/TombView.tsx` | UI | Slug decode, metadata, client fetch and states |
| `components/Tombstone.tsx`, `components/Timeline.tsx`, `components/status-meta.ts` | UI | Card, chart, status → label/icon/color |

`lib/url.ts` is the one `lib/` module the browser may import. It must stay free of Node APIs and secrets, and it does not import `server-only`.

## Components and interfaces

### URL normalization (`lib/url.ts`)
```ts
type NormalizeErrorCode = "INVALID_URL" | "UNSUPPORTED_SCHEME" | "BLOCKED_TARGET";
type NormalizeResult =
  | { ok: true; url: string }
  | { ok: false; code: NormalizeErrorCode; message: string };
function normalizeUrl(input: string): NormalizeResult;
```
Steps, in order:
1. Trim. Reject if empty or longer than 2048 characters.
2. If there is no `scheme:` prefix, prepend `http://`. A prefix counts as a scheme when it matches `^[a-z][a-z0-9+.-]*:` and is not followed by digits only, so `example.com:80` is read as a host with a port.
3. Parse with `new URL()`. A throw gives `INVALID_URL`. The WHATWG parser already lowercases the scheme and host, applies punycode, canonicalizes decimal, octal and hex IPv4, and drops default ports.
4. Reject a non-http(s) protocol (`UNSUPPORTED_SCHEME`), user info (`INVALID_URL`), and a port other than empty, 80 or 443 (`BLOCKED_TARGET`).
5. Strip one trailing `.` from the hostname.
6. Return `BLOCKED_TARGET` when `isBlockedHost(hostname)` matches: `localhost`, `*.localhost`, `*.local`, `*.internal`, a single label, or an IP literal for which `isBlockedIp` is true.
7. Clear `hash`. Remove tracking parameters from `searchParams` by iterating the entries and rebuilding, so order is kept. Clear `search` if nothing remains.
8. Set an empty path to `/`. Strip trailing `/` from non-root paths.
9. Return `url.toString()`.

Idempotence holds because every step's output is a fixed point of every step: the WHATWG serialization is stable when parsed again, and steps 5–8 only remove things.

`isBlockedIp(ip: string): boolean` parses IPv4 and IPv6 (including the IPv4-mapped form `::ffff:a.b.c.d` and bracketed literals) into numeric ranges and checks the CIDR list from `security.md`. It is shared with `safe-fetch`.

### Slug (`lib/url.ts`)
```ts
function encodeSlug(normalizedUrl: string): string;
function decodeSlug(slug: string): string | null; // null = invalid
```
- **Readable form:** if the scheme is `http`, the path is `/` and there is no query, the slug is the host (e.g. `geocities.com`). Hosts only contain `[a-z0-9.-]`.
- **Encoded form:** in every other case, the slug is `~` followed by the base64url-encoded Normalized URL. The Normalized URL is ASCII after serialization, so `btoa`/`atob` work in both browser and Node.
- **Decoding:** produce a candidate URL (`http://{slug}/`, or the base64url-decoded value). Return it only if `normalizeUrl(candidate)` succeeds and equals the candidate. This rejects tampered, non-normalized or blocked slugs.
- All slug characters are URL-unreserved, so Next.js never has to percent-decode route params.

### Deadline (`lib/deadline.ts`)
```ts
interface Deadline { readonly signal: AbortSignal; remaining(): number; canFit(ms: number): boolean }
function createDeadline(ms: number, now?: () => number): Deadline;
```
One `Deadline` is created per lookup and passed to every I/O call. `canFit(ms)` returns `remaining() - ms >= SAFETY_MARGIN_MS` (500 ms), which keeps time to build and send the response. Tests use a fake `now`.

### SSRF-guarded fetch (`lib/safe-fetch.ts`)
```ts
interface SafeFetchOptions { timeoutMs?: number; maxBytes?: number; maxRedirects?: number; signal?: AbortSignal }
interface SafeResponse { status: number; finalUrl: string; headers: Headers; body: Uint8Array }
type SafeFetchErrorCode = "BLOCKED_TARGET" | "DNS_FAILURE" | "CONNECTION_REFUSED" | "CONNECTION_RESET"
  | "TLS_FAILURE" | "TIMEOUT" | "TOO_MANY_REDIRECTS" | "TOO_LARGE";
function guardedLookup(hostname: string, options: LookupOptions, callback: LookupCallback, deps?: { lookup: typeof dns.lookup }): void;
function safeFetch(url: string, opts?: SafeFetchOptions, deps?: SafeFetchDeps): Promise<SafeResponse>; // throws SafeFetchError
```
- **DNS pinning:** a module-level `new Agent({ connect: { lookup: guardedLookup, timeout: 10_000 } })` from `undici`, passed as `dispatcher` to `fetch` imported from the same `undici` package. `guardedLookup`:
  - Calls `dns.lookup(hostname, { all: true, verbatim: true })`, filtered by `options.family` if set.
  - Fails with `ENOTFOUND` on an empty result. Fails with a `BLOCKED_TARGET` error if **any** address is blocked.
  - Otherwise returns the checked addresses in the shape the caller asked for: an array when `options.all` is set, which Node's happy-eyeballs connect uses, or a single `(address, family)` pair.
  - The socket can only connect to an address the guard approved, so DNS rebinding can't swap in a private IP after the check. Pooled connections were all checked when they opened. TLS still verifies against the hostname.
- **Redirects:** `redirect: "manual"`; at most 5 hops. Each `Location` is resolved against the current URL and checked with `checkFetchTarget` (in `lib/url.ts`) before the next request. That function applies every rejection rule from Requirement 2, but doesn't rewrite the path or query. Normalizing hops would strip the trailing slash from a `/dir` → `/dir/` redirect and loop.
- **Limits:** the timeout is `AbortSignal.any([AbortSignal.timeout(10_000), opts.signal])` and covers headers and body. The body stream is read with a byte counter and cancelled above 5 MB (`TOO_LARGE`). undici decodes `gzip`, `deflate` and `br` itself.
- **Headers:** the Revenant User-Agent, `Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.8`, no cookies or auth headers.
- **Error mapping:** undici throws `TypeError("fetch failed")` with a `cause`, which maps as follows:
  - `ENOTFOUND`, `EAI_AGAIN` → `DNS_FAILURE`
  - `ECONNREFUSED` → `CONNECTION_REFUSED`
  - `ECONNRESET`, `UND_ERR_SOCKET` → `CONNECTION_RESET`
  - `ERR_TLS_*`, `CERT_*`, `*_SELF_SIGNED_*`, `UNABLE_TO_VERIFY_*` → `TLS_FAILURE`
  - `UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_BODY_TIMEOUT`, `AbortError`, `TimeoutError` → `TIMEOUT`
  - The guard's own error → `BLOCKED_TARGET`

### Wayback client (`lib/wayback.ts`)
```ts
type Source = "network" | "cache" | "stale";
interface WaybackResponse { status: number; finalUrl: string; contentType: string | null; body: Uint8Array; source: Source }
interface WaybackOptions { ttl: "7d" | "forever"; deadline?: Deadline; maxAttempts?: number } // default maxAttempts 4
function waybackGet(url: string, opts: WaybackOptions, deps?: WaybackDeps): Promise<WaybackResponse>; // throws ArchiveUnavailableError
function getCaptures(normalizedUrl: string, opts: WaybackOptions, deps?): Promise<{ captures: Capture[]; truncated: boolean; source: Source }>;
function getRawCapture(ts: string, originalUrl: string, opts: WaybackOptions, deps?): Promise<WaybackResponse>; // id_
```
- **HTTP client:** undici `fetch` with a plain shared `Agent`. Next.js's patched global `fetch` is avoided, so no framework caching applies. Only `web.archive.org` and `archive.org` are allowed; any other host throws.
- **Cache first:**
  - Read the `wayback_cache` row for `sha256(url)`.
  - If the row is within its TTL, load the body and return it with `source: "cache"`.
  - If the row is stale, load its body anyway before going to the network. That way the fallback needs no more I/O after a failure or deadline.
- **Limiter:** one module-level `p-limit(WAYBACK_MAX_CONCURRENCY)`.
  - Inside each slot, after the request finishes, wait until `WAYBACK_MIN_DELAY_MS` has passed since the request started, then release the slot. The caller gets its response without waiting for this.
  - A queued task checks `deadline.signal.aborted` when it starts and gives up at once if set.
  - The limit applies per server instance. The per-IP rate limit bounds the total across instances.
- **Attempts:** `maxAttempts` is 4 by default and **2 inside a lookup** (one retry). Retries happen on 429, 5xx and network errors.
  - Wait = `Retry-After` if present, otherwise min(30 s, 2 s × 2^attempt) × random(0.5–1).
  - Before each request or wait, `deadline.canFit(...)` is checked. A request needs at least 1.5 s; a wait needs its own length. If it doesn't fit, the client stops trying.
  - Each request's timeout is min(20 s, `deadline.remaining()`).
- **Wait cap:** no wait is longer than `MAX_WAIT_MS` (30 s). If `Retry-After` exceeds that or the deadline, the client stops: it returns stale cache if there is one, and otherwise throws `RetryLaterError { retryAfterMs }`, a subclass of `ArchiveUnavailableError`, so the lookup's handling doesn't change. The final attempt's `Retry-After` is reported the same way.
- **Body size:** read as a stream with a byte cap via `readLimited` (`lib/stream.ts`, shared with `safe-fetch`), 25 MB for the Archive. An oversized body is not retried.
- **Redirects:** `redirect: "manual"`, at most 5 hops, each hop must stay on an allowlisted host. `finalUrl` records where the client ended up, which gives the real timestamp for `id_` captures.
- **Store (never blocks the response):** on 2xx or 404, `waybackGet` returns the response right away. It then hands the cache write to `deps.schedule`, which by default is `runAfterResponse` from `lib/background.ts`. The write first uploads the body with `putObject("wayback/{key}", body)`, which is private and uses `addRandomSuffix: true` and `application/octet-stream`. It then upserts the `wayback_cache` row with the returned Blob URL as `body_ref`, so a row never points at a missing body. A failure in either step is caught and logged with the cache key, and is never thrown.
- **Fallback:** when attempts end without a usable response, return the preloaded stale body with `source: "stale"`. With no row, throw `ArchiveUnavailableError`.
- **Cache outage:** if Neon or Blob is unreachable, or the cache is disabled in development, log a warning and continue without the cache.
- **CDX URL:** `cdxQueryUrl(normalizedUrl, { limit })` builds the query from Requirement 6.1. The `url` parameter is host + path + query without the scheme, encoded with `encodeURIComponent`.
- **`getCaptures`:**
  1. Run the main query.
  2. If it returns 0 rows and the path is not root, retry once with a trailing `/`, if `canFit`.
  3. If the row count equals `CDX_MAX_ROWS`, run one more query with `limit=-50`, if `canFit`. Merge by timestamp and set `truncated: true`.
  4. If the extra query fails or doesn't fit, keep the first batch; `truncated` stays `true`.
  5. `source` is the main query's source.

### Background work (`lib/background.ts`)
```ts
function runAfterResponse(label: string, task: () => Promise<void>): void;
```
- Wraps `task` so that a rejection is caught and logged as `console.warn("[background]", label, err)`.
- Schedules the wrapped task with `after()` from `next/server`. On Vercel, `after()` keeps the function alive until the task finishes, using `waitUntil`, without delaying the response.
- `after()` throws when called outside a request scope, for example in a script. In that case `runAfterResponse` falls back to `void wrapped()` (fire-and-forget).
- Unit tests never import this module. They inject a fake `schedule` that collects tasks, so a test can check that the response came back before any write ran, and then run the collected tasks itself.

### Live checker (`lib/status.ts`)
```ts
type LiveObservation =
  | { kind: "error"; code: SafeFetchErrorCode }
  | { kind: "response"; status: number; finalUrl: string; contentType: string | null; text: string | null; nameservers: string[] };
function checkLive(url: string, deps?): Promise<LiveObservation>;
```
- Runs `safeFetch(url)` (10 s) and `resolveNs(registrableDomain(host))` concurrently. The live check never exceeds about 10 s, well inside the 20 s deadline.
  - `registrableDomain` uses `getDomain()` from `tldts`, which reads the Public Suffix List: `www.foo.co.uk` → `foo.co.uk`.
  - The nameserver query runs once, on that domain only, with a `dns.promises.Resolver({ timeout: 3000, tries: 1 })`. It returns `[]` on failure.
  - *Optional (bug-bash day):* if the registrable domain has no NS answer, walk parent domains.
- `text` is `visibleText(decodeBody(body, contentType))` when the content type is HTML or text; otherwise `null`.
- When `safeFetch` throws `TOO_MANY_REDIRECTS`, the observation is `{ kind: "response", status: 310 }` with a synthetic code, so rule 5.4 applies (Dead, "Too many redirects").

### Text extraction and similarity
- `decodeBody(bytes, contentType)` takes the charset from `Content-Type`, then from `<meta charset>` or `http-equiv` in the first 1024 bytes, and falls back to UTF-8. Decoding uses `TextDecoder`; Node ships full ICU, so `windows-1252` and `shift_jis` work.
- `visibleText(html)` uses cheerio. It removes `script`, `style`, `noscript`, `template`, `svg` and `iframe`, takes the text of `title` and `body`, collapses whitespace and lowercases it.
- `tokenize(text)` splits on non-letter and non-digit characters (Unicode-aware), keeps tokens of 3 or more characters, and drops a small built-in English stopword list.
- `similarity(a, b)` is the Jaccard index of the two token sets. It returns `null` when both sets are empty.

### Parking detection (`lib/parking.ts`)
Constants are kept as editable lists, with a fixture-backed test per entry. The lists were written from memory and should be checked against real parked domains while building the fixtures.
- **Nameserver suffixes:** `sedoparking.com`, `bodis.com`, `parkingcrew.net`, `above.com`, `dan.com`, `afternic.com`, `hugedomains.com`, `parklogic.com`.
- **Final-URL hosts:** `sedo.com`, `dan.com`, `afternic.com`, `hugedomains.com`, `bodis.com`, `parkingcrew.net`, `buydomains.com`, `undeveloped.com`, `domainmarket.com`.
- **Text markers** (case-insensitive regexes over visible text): `domain (name )?(is |may be )?for sale`, `buy this domain`, `this domain (is|has been) parked`, `parked (free|domain)`, `inquire about this domain`, `make an offer on this domain`.

### Classification (`lib/classify.ts`)
```ts
type SiteStatus = "alive" | "dead" | "buried" | "parked" | "possessed";
interface Classification { status: SiteStatus; reason: string; similarity: number | null }
function classify(obs: LiveObservation, snapshotText: string | null, threshold: number): Classification;
```
This is a pure function that applies the rules of Requirement 5 in order. The `reason` strings are fixed templates, for example "Domain not found", "Connection refused", "Resolves to a private address", "HTTP 404", "Parked by sedoparking.com", "Content differs from the last archived version: 8% similar", "Now redirects to www.yahoo.com".
- `LiveObservation` carries `requestedUrl` as well as `finalUrl`. `isCrossSite` (`lib/domain.ts`, tldts) compares their registrable domains, so `www.` and `http → https` hops don't count as a move.
- An HTML page with no tokens is Alive with similarity `null` (Requirement 5.9), never "0% similar".

### CDX parsing and life span (`lib/cdx.ts`)
```ts
interface Capture { timestamp: string; original: string; statuscode: string; mimetype: string; digest: string }
function parseCdx(json: unknown): Capture[];
interface Lifespan { born: string | null; latestHtml: Capture[]; countsByYear: Record<string, number>; prime: number | null }
function computeLifespan(captures: Capture[]): Lifespan;
function tsToIso(ts: string): string; // "20080615120000" → "2008-06-15T12:00:00Z"
```
- **`parseCdx`:**
  - The input must be an array whose first element is an array of strings (the header).
  - Rows are mapped through the header indexes.
  - A row is dropped when it is not an array of strings, its timestamp doesn't match `^\d{14}$`, or a required field is missing.
- **`computeLifespan`:**
  - `born` is the minimum timestamp.
  - `latestHtml` holds the `text/html` and `application/xhtml+xml` captures, sorted newest first.
  - `countsByYear` fills every year from the first capture year to the last, with zeros where there are no captures.
  - `prime` is the earliest year with the highest count.

### Lookup orchestration (`lib/lookup.ts`)
```ts
type ArchiveState = "ok" | "stale" | "unavailable";
interface LookupResult {
  normalizedUrl: string; slug: string; status: SiteStatus; statusReason: string; similarity: number | null;
  born: string | null; died: string | null; prime: number | null;
  captureCountsByYear: Record<string, number>; countsTruncated: boolean; bestSnapshotTs: string | null;
  archive: ArchiveState;
}
function lookup(normalizedUrl: string, deps?): Promise<LookupResult>; // never throws for Archive or deadline reasons
```
1. `const deadline = createDeadline(LOOKUP_DEADLINE_MS)` (default 20000). Every Wayback call gets `{ deadline, maxAttempts: 2 }`.
2. `Promise.allSettled([checkLive(url), getCaptures(url, …)])`.
   - **Captures fulfilled:** `archive` = `"ok"` when the source is `network` or `cache`, `"stale"` when it is `stale`.
   - **Captures rejected** (`ArchiveUnavailableError` or deadline): `archive = "unavailable"`, with empty history.
3. `computeLifespan(captures)`.
4. **Last Good Snapshot:**
   - Check `latestHtml[0..1]` one at a time with `getRawCapture`.
   - Before each check, confirm `deadline.canFit(1500)`.
   - Skip a capture whose `visibleText` matches a parking marker, and stop at the first capture that is not parked.
   - If a fetch fails, the deadline is near, or both checked captures are parked, use `latestHtml[0]` with no snapshot text.
   - **Prefetch:** before the live check and the full CDX query start, a fast query (`fastLatest=true&limit=-2`, HTML 200 only, about 1.4 s for geocities.com instead of about 9 s) names the newest HTML capture, and its `id_` is fetched straight away. Both go through the shared limiter and cache like any Wayback request.
   - If the full CDX query picks the same capture as Last Good candidate #1, the prefetched body is reused. Otherwise it is ignored and the normal fetch runs. A failed prefetch never fails the lookup.
5. `classify(live, snapshotText, POSSESSED_THRESHOLD)`. With no snapshot text, a 2xx site is Alive with similarity `null`.
6. Assemble the `LookupResult`. `died` and `bestSnapshotTs` come from the Last Good Snapshot. With `archive = "unavailable"`, every history field is `null`, `{}` or `false`.

`checkLive` has its own 10 s limit, so the status is always present when the deadline arrives.

### Next.js 16 Cache Components
The scaffold enables `cacheComponents: true` and `partialPrefetching: true`. Per the bundled docs (`node_modules/next/dist/docs/01-app/02-guides/migrating-to-cache-components.md`):
- **Route handlers:** no `runtime` export (Node.js is the only runtime), and no `dynamic` export. A `GET` that reads the request (`request.url`, headers) is dynamic automatically.
- **Dynamic pages:** `/tomb/[slug]` passes the `params` promise into a `<Suspense>` child and awaits it there. That way the layout shell still prerenders.
- **404 for bad slugs:** under PPR the 200 status goes out with the static shell, before `notFound()` inside `<Suspense>` can run. `proxy.ts` (matcher `/tomb/:slug`) therefore runs `decodeSlug` first and rewrites invalid slugs to `/_revenant/no-grave`. App Router ignores `_` folders, so nothing matches that path, and `app/not-found.tsx` is served with a real 404.
- **Metadata:** `generateMetadata` reads `params`, so the page renders a dynamic marker: a `<Suspense>` holding a component that awaits `connection()`.
- **Static helpers:** none of the lookup's I/O uses `use cache`. Caching is done by `wayback_cache`.

### API route (`app/api/lookup/route.ts`)
- `export const maxDuration = 30;` and nothing else from the segment config (see Cache Components above). The 20 s deadline plus the time for rate limiting and normalization fits inside the limit.
- Steps:
  1. Run `hitRateLimit(clientIp, "lookup", LOOKUP_RATE_LIMIT)`. `clientIp` is the first entry of `x-forwarded-for`, falling back to `x-real-ip`.
  2. Normalize the `url` query parameter.
  3. Call `lookup`.
  4. Return 200 JSON with `Cache-Control: no-store`.
- Errors:
  - Missing `url` → 400 `INVALID_URL`. A rejected URL → 400 with its normalize code.
  - Rate limit exceeded → 429 `RATE_LIMITED` with `Retry-After`.
  - An unexpected exception → 500 `INTERNAL` with a generic message. Details are logged server-side only and never echoed to the client.
  - Archive problems never cause an error status; they show up as `archive: "unavailable"`.

### Rate limiting (`lib/rate-limit.ts`)
- **Table:** `rate_limits (ip text, bucket text, window_start timestamptz, count int, primary key (ip, bucket, window_start))`. `bucket` is the limit name (`"lookup"`, later `"jobs"` and `"seance"`). Windows are fixed at 60 s.
- **IP hashing:** `ip` = HMAC-SHA-256 of the client IP, keyed with `RATE_LIMIT_SECRET`, as hex. A plain SHA-256 of an IPv4 address can be reversed by trying all 2^32 addresses; the key prevents that. The raw IP never leaves the function.
- **Function:** `hit_rate_limit(p_ip, p_bucket, p_limit, p_window_seconds)` is a plpgsql function, called with ``sql`select * from hit_rate_limit(${ip}, ${bucket}, ${limit}, 60)` ``. It upserts the current window, increments `count` atomically, deletes that IP and bucket's windows older than 1 day, and returns `allowed` and `retry_after_seconds`. There's no `security definer`: without RLS, the app role owns the tables.
- **No in-memory state.** If Neon errors, or `DATABASE_URL` is missing in development, the limiter fails open and logs a warning, so a limiter outage doesn't take the demo down.

### Database (`lib/db.ts`)
```ts
type Sql = ReturnType<typeof neon>;
function getSql(): Sql | null;   // lazy neon(DATABASE_URL); null when the db is disabled in development
interface WaybackCacheRow { key: string; requestUrl: string; status: number; contentType: string | null; finalUrl: string; bodyRef: string; fetchedAt: Date }
function getCacheRow(sql: Sql, key: string): Promise<WaybackCacheRow | null>;
function upsertCacheRow(sql: Sql, row: Omit<WaybackCacheRow, "fetchedAt">): Promise<void>;
```
- One client per process, created on first use with `neon(env.databaseUrl())` (HTTP, no connection to manage).
- All queries are tagged templates; values are always `${…}` parameters.
- Rows are mapped from snake_case to camelCase here and nowhere else.

### Blob storage (`lib/storage.ts`)
```ts
function putObject(pathname: string, body: Uint8Array, deps?): Promise<{ url: string }>;
function getObject(url: string, deps?): Promise<Uint8Array | null>;  // null when the blob is gone (get() returns null on 404)
function deleteObject(url: string, deps?): Promise<void>;
```
- `putObject` always calls `put(pathname, body, { access: "private", addRandomSuffix: true, contentType: "application/octet-stream" })`. The real media type is stored in the database row and sent by our own routes.
- `getObject` calls `get(url, { access: "private" })` and reads `result.stream` into bytes when `statusCode === 200`.
- **Credentials:** the SDK resolves them itself, in this order: an explicit `token`, then OIDC (`VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID`), then `BLOB_READ_WRITE_TOKEN`. `env.blobConfigured()` is true when either OIDC pair or the token is set. We never read or pass `VERCEL_OIDC_TOKEN` ourselves, because the SDK refreshes it.
- Returned Blob URLs are stored only in database rows and are never put in an API response.

### Migrations (`scripts/db-migrate.mts`, `npm run db:migrate`)
- Reads `DATABASE_URL` and lists `db/migrations/*.sql` sorted by filename.
- Opens one `Client` from `@neondatabase/serverless` over WebSockets. Node ≥ 22 has a global `WebSocket`, so no `ws` package is needed. The WebSocket `Client` is used because a migration file holds several statements, including a `$$`-quoted function body, and the HTTP `neon()` path runs one statement at a time.
- Creates `schema_migrations (filename text primary key, applied_at timestamptz not null default now())` if it's missing.
- For each file not yet recorded: `BEGIN`, run the file text, `insert into schema_migrations (filename) values ($1)`, `COMMIT`. A failure triggers `ROLLBACK` and stops with a non-zero exit code.
- Prints each applied or skipped file. `npm run db:migrate` runs `node --env-file-if-exists=.env.local scripts/db-migrate.mts`. Node 24 strips TypeScript types natively, so the script avoids syntax that needs transforming (such as parameter properties).
- **Tests** use `@electric-sql/pglite` (Postgres compiled to WASM, a dev dependency) to run the real migration files and `hit_rate_limit` in-process. A fake client covers ordering, skipping and rollback.

### UI
- **`app/layout.tsx`:**
  - Loads Cinzel, Inter and JetBrains Mono with `next/font/google` and sets `lang="en"`.
  - Adds a skip link to `#main` and wraps the page in `<main id="main">`.
  - Draws the static background. Fog effects are out of scope here.
- **`app/globals.css`:** the token table from `design-system.md` in Tailwind v4 `@theme`, the focus-ring utility, and a global `prefers-reduced-motion` rule that disables animations and transitions.
- **`SearchForm` (client):**
  - A labelled input ("Website address", placeholder `example.com`) and a submit button ("Find its grave").
  - On submit it calls `normalizeUrl`. An error shows inline with `aria-describedby` and `aria-invalid`; focus stays on the input.
  - On success it runs `router.push("/tomb/" + encodeSlug(url))`.
- **`app/tomb/[slug]/page.tsx` (server):**
  - Awaits `params` (Next 16), runs `decodeSlug`, and calls `notFound()` on `null`.
  - `generateMetadata` sets the title to `"{host} · Revenant"`.
  - Renders `<TombView url={normalizedUrl} />`.
- **`TombView` (client):** fetches `/api/lookup?url=` with an `AbortController`. A pure reducer drives these states:
  - `loading`: `<Tombstone variant="placeholder" />` and a `role="status"` region saying "Searching the archive…".
  - `ready`: chosen by `archive`:
    - `"ok"` with captures: full tombstone and timeline.
    - `"ok"` with no captures: "No remains found" with the live status and suggestions.
    - `"stale"`: full tombstone and timeline, plus the note "History from an earlier visit to the Archive."
    - `"unavailable"`: tombstone with the live status and "The Internet Archive isn't responding, so this site's history is missing", plus a Retry button.
  - `error`: a 400 shows the message and a link to search; a 429 shows "Try again in N seconds"; anything else shows a generic message and Retry.
- **`Tombstone`:**
  - An `<article aria-labelledby>` with an arched top, `h1` = host, and the status row (icon, label, `status-meta` color token).
  - Shows the reason, the epitaph (Requirement 11), `<time dateTime>` born and died when present, and the capture count.
  - The `placeholder` variant pulses only under `motion-safe:`.
- **`Timeline`:**
  - A `<figure>` with a `<figcaption>` summary.
  - Bars are a flex row of `<div>`s with heights in percent of the maximum and `aria-hidden`. The prime bar uses `candle` and a "Prime" label.
  - Year labels appear every Nth year so they fit.
  - *Optional (bug-bash day):* a `<details><summary>Show as table</summary>` holding a real `<table>`. Until then, the figcaption summary plus a visually hidden list of "year: count" items give screen readers the data.
  - The bar row sits in a horizontally scrollable region with `tabIndex=0`, `role="region"` and `aria-label` when it overflows at 320px.
- **`status-meta.ts`:** maps each status to `{ label, icon, colorClass }`, using the mapping in `design-system.md`. The icons are small inline SVG components, with no icon library.

### App security headers (`next.config.ts`)
All app routes get:
- `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src {CONTENT_ORIGIN}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. Development adds `'unsafe-eval'` to `script-src` for React dev tooling.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.

These are left to later specs: host routing in `proxy.ts` (Next ≥ 16, confirmed from `package.json` after scaffolding), the content-origin headers, and `Access-Control-Allow-Origin: *` on content assets. They're needed once `/r/*` exists.

## Data models

### `db/migrations/0001_wayback_cache.sql`
```sql
create table if not exists wayback_cache (
  key          text primary key,          -- sha256(request url), hex
  request_url  text not null,
  status       int  not null,             -- 2xx or 404
  content_type text,                      -- real media type; the blob itself is octet-stream
  final_url    text not null,             -- after archive.org redirects
  body_ref     text not null,             -- private Vercel Blob URL; never sent to the browser
  fetched_at   timestamptz not null default now()
);
```
Plan section 8 lists only `key, body_ref, fetched_at`. The columns `request_url`, `status`, `content_type` and `final_url` are added so a cached response can be replayed exactly, including the 404s and redirects the etiquette rules need.

### `db/migrations/0002_rate_limits.sql`
```sql
create table if not exists rate_limits (
  ip           text not null,               -- HMAC-SHA-256 of client IP (RATE_LIMIT_SECRET), hex
  bucket       text not null,               -- 'lookup', 'jobs', 'seance', 'mcp'
  window_start timestamptz not null,
  count        int  not null default 0,
  primary key (ip, bucket, window_start)
);
-- create or replace function hit_rate_limit(p_ip text, p_bucket text, p_limit int, p_window_seconds int)
--   returns table (allowed boolean, retry_after_seconds int) language plpgsql
-- No security definer and no RLS: only server code holds DATABASE_URL.
```

`schema_migrations` is created by the migration runner itself, not by a migration file.

### New dependencies
These are beyond what the scaffold installs, so `tech.md` requires a reason for each:
- `undici`: DNS pinning for SSRF (see `security.md`), and a `fetch` that Next.js doesn't patch.
- `tldts`: registrable domain via the Public Suffix List, for the nameserver lookup. The crawler spec will reuse it for same-domain checks.
- `p-limit`: the Wayback concurrency limit.
- `cheerio`: visible-text extraction.
- `@neondatabase/serverless`: Postgres on Neon (`neon()` over HTTP in the app, `Client` over WebSockets in the migration runner).
- `@vercel/blob`: private Blob storage (`put`, `get`, `del`).
- `server-only`: makes a client import of a server module fail the build.
- Dev only: `vitest`, `fast-check`, `@electric-sql/pglite` (runs the real SQL migrations and the `hit_rate_limit` function in tests without a network database). Vite 8 resolves tsconfig paths natively, so no paths plugin is needed.

### New env vars (added to `.env.example`)
- `CDX_MAX_ROWS=10000`: row limit for the main CDX query.
- `POSSESSED_THRESHOLD=0.25`: similarity below this means Possessed.
- `LOOKUP_RATE_LIMIT=10`: lookups allowed per minute per IP.
- `LOOKUP_DEADLINE_MS=20000`: total time budget for one lookup.
- `RATE_LIMIT_SECRET`: the HMAC key for IP hashing. It is required; generate it with `openssl rand -hex 32`.

- `DATABASE_URL`: the Neon connection string. It's added by Vercel → Storage → Neon and copied locally with `vercel env pull .env.local`.
- `BLOB_READ_WRITE_TOKEN`: optional when Vercel OIDC is present. On Vercel, connecting the private store sets `BLOB_STORE_ID`, and Vercel provides `VERCEL_OIDC_TOKEN`; `vercel env pull` writes both locally.

**Dev fallback:** in development, a missing `DATABASE_URL` or missing Blob credentials disable the cache and the rate limiter, with one warning each. In production, either one missing makes the app throw on first use.

## Error handling
| Situation | Where | Result |
|---|---|---|
| Invalid, unsupported or blocked input | `normalizeUrl` | 400 with code; inline error on home; error state on tomb page |
| Invalid or tampered slug | `decodeSlug` | Next.js `notFound()` |
| Host resolves to a private address | `guardedLookup` | Buried, "Resolves to a private address"; archive data still shown |
| Live fetch fails or times out | `checkLive` | Buried with mapped reason; lookup continues |
| Archive 429/5xx | `waybackGet` | One retry if it fits the deadline; then stale cache; then `archive: "unavailable"` |
| Deadline reached during CDX | `getCaptures` | Stale cache if loaded, else `archive: "unavailable"`; 200 |
| Deadline reached during snapshot checks | `lookup` | `died` = latest HTML capture; similarity `null` |
| Neon or Blob down, or disabled in development (cache) | `wayback.ts` | Continue without cache, log warning |
| Neon down, or disabled in development (rate limit) | `rate-limit.ts` | Fail open, log warning |
| Migration file fails | `db-migrate.mts` | `ROLLBACK` that file, stop, exit 1 |
| Unexpected exception | route | 500 `INTERNAL`, generic message, details logged server-side |

## Correctness properties
These are checked with fast-check (`*.property.test.ts`).

| # | Property | Requirement |
|---|---|---|
| P1 | `normalize(normalize(x)) == normalize(x)` for every input that normalizes successfully | 1.9 |
| P2 | Every successful result has protocol `http:` or `https:` | 1.10 |
| P3 | No successful result contains `#` | 1.5, 1.10 |
| P4 | No successful result contains a tracking parameter; other parameters keep their relative order | 1.6 |
| P5 | Every generated blocked IP, rendered as dotted, decimal, octal, hex, IPv6 or IPv4-mapped IPv6, is rejected with `BLOCKED_TARGET`, by both `normalizeUrl` and `guardedLookup` | 2.6, 2.7 |
| P6 | `decodeSlug(encodeSlug(u)) == u` for every normalized `u`; slugs match `^[A-Za-z0-9._~-]+$` | 3.2, 3.3 |
| P7 | For any generated capture list: `born` ≤ last good timestamp; `prime` lies within the first and last capture years; the counts sum to the capture count; every year in range is present | 7.5–7.7 |
| P8 | `similarity(a, a) == 1` for non-empty token sets; `similarity(a, b) == similarity(b, a)`; the result is in [0, 1] | 5.5 |
| P9 | `parseCdx` never throws on arbitrary JSON and returns only rows with 14-digit timestamps | 6.2 |
| P10 *(optional)* | For any generated sequence of Wayback outcomes (status, latency, `Retry-After`), a lookup makes at most 2 attempts per request and never finishes after the deadline. Example-based deadline tests cover 9.6–9.7 in the meantime | 9.6, 9.7 |

**Generators:**
- **Messy inputs:** `fc.webUrl({ withFragments: true, withQueryParameters: true })` decorated with mixed-case hosts, a missing scheme, surrounding whitespace, inserted tracking parameters, trailing slashes and default ports.
- **Blocked IPs:** a random address inside each blocked CIDR, rendered in a random notation.
- **Wayback outcomes:** sequences of `{ status, latencyMs, retryAfter? }` replayed by a fake fetch on a fake clock.

## Testing strategy
- **Vitest** with `environment: "node"` and path aliases matching `tsconfig`. Test files mirror the source: `tests/lib/url.test.ts`, `url.property.test.ts`, `cdx.test.ts`, `cdx.property.test.ts`, `classify.test.ts`, `similarity.property.test.ts`, `parking.test.ts`, `html-text.test.ts`, `deadline.test.ts`, `safe-fetch.test.ts`, `wayback.test.ts`, `wayback.property.test.ts`, `status.test.ts`, `lookup.test.ts`, `rate-limit.test.ts`, `tests/app/api/lookup.test.ts`.
- **Fakes through `deps`:** `fetch`, `dns.lookup`, the `Resolver`, a fake **db** (an in-memory `sql` tagged-template stub that records query text and params), a fake **storage** (in-memory `put`/`get`/`del` that records options), `now` and `sleep`. With fake `sleep` and clock, backoff, delay and deadline tests run instantly and can assert the exact wait times.
- **db/storage tests:**
  - Every query is a tagged template whose values arrive as parameters, never inside the SQL text.
  - Rows map from snake_case to camelCase.
  - `putObject` always passes `access: "private"`, `addRandomSuffix: true` and `contentType: "application/octet-stream"`.
  - `getObject` returns `null` when the blob is missing.
  - `env.blobConfigured()` is true with the token alone, true with the OIDC pair alone, and false with neither.
- **Migration runner tests:** with a fake `Client`, it creates `schema_migrations`, applies only unrecorded files in filename order, runs each in its own transaction, and rolls back and stops on a failure.
- **safe-fetch:**
  - `guardedLookup` is tested directly with fake DNS: a blocked address, mixed public and private results, `all: true` versus single-address callbacks, and family filtering.
  - Redirect, size and error mapping are tested with a fake `fetch`.
  - One loopback test starts a local HTTP server on `127.0.0.1`. Fake DNS maps `public.test` to it, and the test asserts the server receives **zero** connections. This uses no external network.
- **Fixtures** in `tests/fixtures/wayback/`: a CDX response with gap years, a header-only response, malformed rows, a truncated response, `id_` HTML for a normal page and for a parked page, and live HTML for a parked page and a possessed page. *Optional:* a windows-1252 page to test charset decoding. Until it exists, a small inline byte array covers the meta-charset path.
- **Classification tests:** one test per rule, plus ordering tests (a parked 404 is Parked; a private-resolving host is Buried; non-HTML 2xx is Alive).
- **Wayback client tests:**
  - Cache and TTL: a cache hit skips the fetch; the TTLs are honored; a 404 is cached; a stale body is preloaded and returned on failure.
  - Deferred writes: `waybackGet` resolves before any Blob or database write runs (checked with a fake `schedule`); running the scheduled task uploads the body before upserting the row; a failing upload or upsert is logged and never rejects; a Blob URL never appears in a returned value that could reach a response.
  - Retries: `maxAttempts` defaults to 4 and is 2 in a lookup; a `Retry-After` longer than the remaining time is not waited for.
  - Limits: never more than 3 requests in flight; the delay between starts on each slot.
  - Other: the host allowlist; the User-Agent header.
- **Lookup tests:**
  - Partial results: `archive` is `"ok"`, `"stale"` and `"unavailable"` in the matching cases; when the deadline fires mid-CDX, the live status is still returned.
  - The last-good-snapshot check stops after 2 captures.
- **Route tests:** call the exported `GET` with a `Request` and stubbed `lookup` and `hitRateLimit`. They cover the 200 (including `archive: "unavailable"`), 400, 429 and 500 response shapes.
- **Components:** reviewed by the `a11y-on-component-save` hook. Pure helpers (epitaph text, timeline summary, view reducer) get unit tests. Component render tests are left out to avoid adding jsdom.
- **No external network** in any test.
