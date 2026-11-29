# Requirements: Tombstone Lookup

## Introduction
A user enters any URL on the home page and sees a "tombstone" for that site: its live status today, when the Internet Archive first and last saw it alive, and how often it was captured each year. This is the entry point of the Revenant flow (Search → Tombstone) and the first feature built. It follows `.kiro/steering/wayback-etiquette.md`, `security.md` and `design-system.md`.

## Glossary
- **Normalizer**: the pure function that turns user input into a canonical URL (`lib/url.ts`).
- **Normalized URL**: the Normalizer's output.
- **Slug**: a URL-safe string that encodes a Normalized URL and is used in `/tomb/[slug]`.
- **Live Checker**: the component that fetches the original URL today (`lib/status.ts`, via `lib/safe-fetch.ts`).
- **Capture**: one row of the Wayback CDX API for the URL.
- **Good Capture**: a capture with status code 200 and MIME type `text/html` whose content is not a parked-domain page.
- **Last Good Snapshot**: the most recent Good Capture.
- **Similarity**: a score from 0 to 1 comparing the visible text of the live page with the Last Good Snapshot.
- **Lookup Service**: the server code that combines the live check and capture history (`lib/lookup.ts`).
- **Blocked Target**: a host that `security.md` forbids fetching (localhost, private and reserved IP ranges, internal names).

## Requirement 1: URL normalization
**User story:** As a user, I want to paste a URL in any common form, so that I get the same tombstone for the same site.

1. WHEN the Normalizer receives input, THE Normalizer SHALL trim leading and trailing whitespace.
2. IF the input has no scheme, THEN THE Normalizer SHALL prefix `http://`.
3. THE Normalizer SHALL lowercase the scheme and host, convert internationalized hosts to punycode, and remove a trailing dot from the host.
4. THE Normalizer SHALL remove the port when it is the default for the scheme (80 for http, 443 for https).
5. THE Normalizer SHALL remove the fragment (`#...`).
6. THE Normalizer SHALL remove tracking query parameters, matched case-insensitively: any name starting with `utm_`, plus `fbclid`, `gclid`, `dclid`, `gbraid`, `wbraid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`, `yclid`, `_ga`, `_gl`. It SHALL keep the remaining parameters in their original order and SHALL remove the `?` when no parameters remain.
7. IF the path is empty, THEN THE Normalizer SHALL set it to `/`.
8. IF a non-root path ends in one or more `/`, THEN THE Normalizer SHALL remove them.
9. THE Normalizer SHALL be idempotent: `normalize(normalize(x))` equals `normalize(x)` for every input that normalizes successfully.
10. THE Normalizer SHALL only return URLs whose scheme is `http` or `https` and that contain no fragment.

## Requirement 2: Input rejection and SSRF protection
**User story:** As the operator, I want unsafe or invalid targets rejected, so that Revenant can't be used to reach internal systems.

1. IF the input cannot be parsed as a URL, has no host, or is longer than 2048 characters, THEN THE Normalizer SHALL reject it with code `INVALID_URL`.
2. IF the scheme is not `http` or `https` (e.g. `ftp:`, `file:`, `javascript:`, `data:`), THEN THE Normalizer SHALL reject it with code `UNSUPPORTED_SCHEME`.
3. IF the URL contains user info (`user:pass@`), THEN THE Normalizer SHALL reject it with code `INVALID_URL`.
4. IF the port is not 80 or 443, THEN THE Normalizer SHALL reject it with code `BLOCKED_TARGET`.
5. IF the host is `localhost`, ends in `.localhost`, `.local` or `.internal`, or is a single label with no dot, THEN THE Normalizer SHALL reject it with code `BLOCKED_TARGET`.
6. IF the host is an IP literal in any blocked range from `security.md`, in any notation the WHATWG URL parser accepts (dotted, decimal, octal, hex, IPv6, IPv4-mapped IPv6), THEN THE Normalizer SHALL reject it with code `BLOCKED_TARGET`.
7. WHEN the Live Checker resolves the host, IF any resolved address is in a blocked range, THEN THE Live Checker SHALL NOT connect, and SHALL classify the site as Buried with the reason "Resolves to a private address".
8. THE Live Checker SHALL fetch only through `lib/safe-fetch.ts`.

## Requirement 3: Slug
**User story:** As a user, I want a stable, shareable tombstone link for a site.

1. THE system SHALL derive the Slug from the Normalized URL deterministically.
2. THE system SHALL make the Slug reversible: decoding the Slug of a Normalized URL returns that exact Normalized URL.
3. THE Slug SHALL contain only characters that are safe in a single Next.js route segment.
4. WHEN `/tomb/[slug]` receives a Slug that does not decode to a valid Normalized URL, THE system SHALL show the "not found" state.

## Requirement 4: Live status check
**User story:** As a user, I want to know whether the original site is still online today.

1. WHEN a lookup runs, THE Live Checker SHALL send a GET request to the Normalized URL with a 10-second timeout, the Revenant User-Agent, at most 5 redirects (each hop re-validated against Requirement 2), and a 5 MB response limit.
2. WHEN a lookup runs, THE Lookup Service SHALL run the live check and the CDX query concurrently.
3. THE Live Checker SHALL NOT store live responses in `wayback_cache`.

## Requirement 5: Status classification
**User story:** As a user, I want a clear status label that says what happened to the site.

Rules are evaluated in this order; the first match wins.

1. IF DNS resolution fails (e.g. `ENOTFOUND`), the connection is refused or reset, the TLS handshake fails, or no response headers arrive before the timeout, THEN THE Live Checker SHALL classify the site as **Buried**.
2. WHEN a response is received, IF the domain's nameservers match a known parking service, OR the final URL's host is a known parking host, OR the visible text contains a parking marker (e.g. "domain for sale", "buy this domain"), THEN THE Live Checker SHALL classify the site as **Parked**.
3. IF the final response status is 404, 410 or 5xx, THEN THE Live Checker SHALL classify the site as **Dead**.
4. IF the final response status is any other non-2xx code, or the redirect limit is exceeded, THEN THE Live Checker SHALL classify the site as **Dead**, with the code in the reason.
5. WHEN the final response is 2xx HTML and a Last Good Snapshot exists, THE Live Checker SHALL compute the Similarity, and SHALL classify the site as **Alive** if Similarity ≥ `POSSESSED_THRESHOLD` and as **Possessed** otherwise.
6. IF the final response is 2xx and there is no Last Good Snapshot, the response is not HTML, or the snapshot could not be fetched, THEN THE Live Checker SHALL classify the site as **Alive** with Similarity `null`.
7. THE Live Checker SHALL return a short plain-language reason with every status (e.g. "HTTP 404", "Domain not found", "Content differs from the last archived version: 8% similar").
8. WHEN the site is classified as Possessed AND the final URL is on a different registrable domain than the Normalized URL, THE Live Checker SHALL give the reason "Now redirects to {final host}" (e.g. geocities.com → "Now redirects to www.yahoo.com"). An Alive site that moved name the new host the same way ("Moved to {final host} and matches…").
9. IF a 2xx HTML page has no readable text (no tokens, e.g. a script-only page or an empty consent wall), THEN THE Live Checker SHALL classify it as Alive with Similarity `null` and the reason "…the page has no readable text to compare", rather than reporting 0% similarity.

## Requirement 6: Capture history
**User story:** As a user, I want to see when the Archive captured the site.

1. WHEN a lookup runs, THE Lookup Service SHALL query the Wayback CDX API for the Normalized URL with `matchType=exact`, `output=json`, `fl=timestamp,original,statuscode,mimetype,digest`, `filter=statuscode:200`, `collapse=digest`, and `limit=CDX_MAX_ROWS` (default 10000).
2. THE CDX parser SHALL map columns using the header row, SHALL skip malformed rows, and SHALL treat an empty response or a header-only response as "no captures".
3. IF the number of rows equals `CDX_MAX_ROWS`, THEN THE Lookup Service SHALL issue one more CDX query for the latest 50 captures and SHALL set `countsTruncated` to `true`.

## Requirement 7: Born, died, prime and best snapshot
**User story:** As a user, I want the site's "life span" and "prime" at a glance.

1. THE Lookup Service SHALL set `born` to the timestamp of the earliest capture.
2. THE Lookup Service SHALL find the Last Good Snapshot by starting at the latest `text/html` capture, fetching its raw content (`id_`), and stepping back to earlier captures while the content contains parking markers, checking at most 2 captures.
3. IF none of the checked captures passes, or the lookup deadline is reached during the check, THEN THE Lookup Service SHALL use the latest `text/html` capture as the Last Good Snapshot.
4. THE Lookup Service SHALL set `died` and `bestSnapshotTs` to the Last Good Snapshot's timestamp.
5. THE Lookup Service SHALL count captures per calendar year (UTC), including every year from the first to the last capture year, with 0 for years that have no captures.
6. THE Lookup Service SHALL set `prime` to the year with the most captures; on a tie, the earliest of those years.
7. THE Lookup Service SHALL guarantee `born` ≤ `died` and that `prime` lies between the years of `born` and the last capture.

## Requirement 8: Wayback caching and etiquette
**User story:** As the operator, I want Revenant to be kind to the Internet Archive and keep working when it is slow.

1. THE system SHALL send all Wayback requests through `lib/wayback.ts`.
2. WHEN a Wayback request is about to be sent, THE system SHALL first check `wayback_cache` and SHALL use a valid cached entry instead of sending the request.
3. WHEN a Wayback request succeeds or returns a definitive 404, THE system SHALL store the response in `wayback_cache` in Neon (key = SHA-256 of the request URL), with the body in the private Vercel Blob store.
4. THE system SHALL treat cached CDX responses as valid for 7 days and cached `id_` captures with a 14-digit timestamp as valid forever.
5. THE system SHALL apply the concurrency, delay, User-Agent, timeout and retry rules in `wayback-etiquette.md`.
6. IF the Archive fails after retries and a stale cached entry exists, THEN THE system SHALL use the stale entry.

## Requirement 9: Lookup API
**User story:** As a frontend or MCP client, I want one endpoint that returns the whole tombstone.

1. WHEN `GET /api/lookup?url=<input>` succeeds, THE API SHALL return 200 with JSON:
   `{ normalizedUrl, slug, status, statusReason, similarity, born, died, prime, captureCountsByYear, countsTruncated, bestSnapshotTs, archive }`
   - `status`: `"alive" | "dead" | "buried" | "parked" | "possessed"`
   - `archive`: `"ok"` (fresh Archive response or valid cache), `"stale"` (stale cache used), or `"unavailable"` (no capture history could be obtained)
   - `born`, `died`: ISO 8601 UTC strings or `null`
   - `prime`: year number or `null`
   - `captureCountsByYear`: object mapping year string to count (`{}` when there are no captures)
   - `similarity`: number from 0 to 1, or `null`
   - `bestSnapshotTs`: 14-digit Wayback timestamp or `null`
2. IF `url` is missing or rejected by the Normalizer, THEN THE API SHALL return 400 with `{ error: { code, message } }`, using the codes from Requirement 2.
3. IF a client exceeds `LOOKUP_RATE_LIMIT` requests per minute (default 10) from one IP, THEN THE API SHALL return 429 with a `Retry-After` header. THE API SHALL store rate-limit counters in the Neon table `rate_limits (ip, bucket, window_start, count)`, with `ip` holding an HMAC-SHA-256 of the client IP keyed with `RATE_LIMIT_SECRET`. THE API SHALL NOT keep rate-limit state in memory.
4. IF the Archive is unreachable after the allowed retry and no cached history exists, THEN THE API SHALL return 200 with `born`, `died`, `prime` and `bestSnapshotTs` set to `null`, `captureCountsByYear` set to `{}`, `archive` set to `"unavailable"`, and the live status filled in.
5. WHEN the Archive answers and there are no captures, THE API SHALL return 200 with `born`, `died`, `prime` and `bestSnapshotTs` set to `null`, `archive` set to `"ok"`, and the live status filled in.
6. THE Lookup Service SHALL finish within a total deadline of 20 seconds (`LOOKUP_DEADLINE_MS`).
7. WHILE a lookup is running, THE system SHALL retry each Wayback request at most once, and SHALL NOT start a request, retry or backoff wait that would end after the deadline.
8. IF the deadline is reached before all work finishes, THEN THE Lookup Service SHALL return what is available instead of failing: the status from the live check (which always finishes within its own 10-second timeout), and the capture history from `wayback_cache` (fresh or stale) or `null` history fields when nothing is cached.

## Requirement 10: Home page search
**User story:** As a user, I want to type a URL and go straight to its tombstone.

1. THE home page SHALL show a text input with a visible label and a submit button; pressing Enter SHALL submit.
2. IF the input fails normalization, THEN THE home page SHALL show an inline error linked to the input with `aria-describedby`, and SHALL NOT navigate.
3. WHEN the input normalizes successfully, THE home page SHALL navigate to `/tomb/[slug]`.

## Requirement 11: Tombstone card
**User story:** As a user, I want a tombstone that tells me at a glance what happened to the site.

1. WHEN the lookup completes, THE tomb page SHALL show a Tombstone card with the host, the status (icon + text label + status color from `design-system.md`), the status reason, born and died dates in `<time datetime>` elements, and the capture count.
2. WHERE the status is Dead, Buried, Parked or Possessed, THE card SHALL show the epitaph "Here lies {host}, {bornYear}–{diedYear}". For Possessed it SHALL add "Something else lives here now."
3. WHERE the status is Alive, THE card SHALL show the epitaph "{host} still walks among the living (archived since {bornYear})."
4. THE tomb page SHALL set the document title to "{host} · Revenant".

## Requirement 12: Timeline
**User story:** As a user, I want to see how active the site was over the years.

1. WHEN captures exist, THE tomb page SHALL show a Timeline with one bar per year from `captureCountsByYear`, with the `prime` year visually highlighted and labelled "Prime".
2. THE Timeline SHALL provide a text summary for screen readers (e.g. "1,204 captures from 2004 to 2013, peaking in 2008") and the per-year counts in a form screen readers can read. A visible "Show as table" view is optional.
3. WHERE `countsTruncated` is true, THE Timeline SHALL state that counts cover only the first `CDX_MAX_ROWS` captures.
4. THE Timeline SHALL be usable at 320px wide.
5. WHILE `prefers-reduced-motion: reduce` is set, THE Timeline SHALL NOT animate.

## Requirement 13: Loading, empty and error states
**User story:** As a user, I want to know what's happening while I wait and when something goes wrong.

1. WHILE the lookup is in progress, THE tomb page SHALL show a placeholder tombstone and announce "Searching the archive…" in a polite live region.
2. WHEN `archive` is `"ok"` and there are no captures, THE tomb page SHALL show a "No remains found" state with the live status and a suggestion to try the domain root or the form with or without `www.`.
3. IF the API returns 400 or the Slug is invalid, THEN THE tomb page SHALL show what was wrong and a link back to search.
4. WHEN `archive` is `"unavailable"`, THE tomb page SHALL show the Tombstone with the live status, say the Internet Archive isn't responding so the history is missing, and offer a Retry button. It SHALL NOT show "No remains found".
5. WHEN `archive` is `"stale"`, THE tomb page SHALL show the full tombstone with a short note that the history comes from an earlier visit to the Archive.
6. IF the API returns 429, THEN THE tomb page SHALL say how long to wait.
7. IF any other error occurs, THEN THE tomb page SHALL show a generic error message with a Retry button.
8. All states SHALL meet the contrast, focus and keyboard rules in `design-system.md`.

## Requirement 14: Testing
**User story:** As the developer, I want the URL and status logic proven by tests.

1. Property-based tests (fast-check) SHALL verify, for generated inputs:
   - normalization is idempotent;
   - every successful result uses `http` or `https`;
   - no successful result contains a fragment;
   - no successful result contains a tracking parameter from Requirement 1.6;
   - every generated private, loopback, link-local or reserved IP (in every notation from Requirement 2.6) is rejected;
   - decoding the Slug of a Normalized URL returns it unchanged.
2. Unit tests with mocked `fetch` and DNS SHALL cover every classification rule in Requirement 5, including rule order (e.g. a parked page that returns 404 is Parked).
3. Unit tests SHALL cover CDX parsing (header mapping, malformed rows, empty and header-only responses) and born/died/prime/counts computation, including ties, gap years and truncation.
4. A property-based test SHALL verify `born` ≤ `died` and that `prime` lies in range for generated capture lists.
5. Tests SHALL NOT make network calls; Wayback responses come from `tests/fixtures/wayback/`.
6. Unit tests with a fake clock SHALL cover the deadline: at most one retry per Wayback request, no wait that crosses the deadline, and partial results with `archive` set to `"ok"`, `"stale"` and `"unavailable"`.

## Out of scope
- The "Resurrect" action and job creation (exhumation-crawler spec).
- Picking a snapshot from the Timeline.
- Creating `sites` rows. The lookup writes only to `wayback_cache` and `rate_limits`.
- Host routing in `proxy.ts` and the content origin. They are needed only once `/r/*` exists (exhumation-crawler spec).
- Finding a live successor page.

## Assumptions
- A missing scheme defaults to `http://`, since most target sites predate HTTPS. Redirects to HTTPS are followed.
- Non-root trailing slashes are removed. If the exact CDX query finds nothing, the design may retry with the slash variant.
- 401, 403 and 429 responses count as Dead, with the code shown in the reason.
- Similarity uses visible text only, so a heavily redesigned site may show as Possessed. `POSSESSED_THRESHOLD` (default 0.25) is configurable.
