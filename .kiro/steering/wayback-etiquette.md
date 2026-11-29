---
inclusion: always
---

# Wayback etiquette

The Internet Archive is a nonprofit serving free data. Never hammer it. All Wayback traffic goes through `lib/wayback.ts`; no other module calls archive.org directly.

## Endpoints
Timestamps are 14 digits, `YYYYMMDDhhmmss`; prefixes such as `2013` or `20130615` are allowed.

**CDX API** (capture index):
```
https://web.archive.org/cdx/search/cdx?url={url}&output=json&fl=timestamp,original,statuscode,mimetype,digest&filter=statuscode:200&collapse=digest
```
- Useful params: `matchType=exact|prefix|host|domain`, `from` / `to` (timestamps), `limit` (negative = last N), `filter=field:regex` (`!` negates), `collapse=digest` (drop duplicate content), `closest={ts}&sort=closest&limit=1` (nearest capture of one asset).
- With `output=json` the first row is the field header. Parse by header, not by position.
- Always set `limit`. Never request an unbounded domain-wide listing.

**Availability API** (closest snapshot to a date):
```
https://archive.org/wayback/available?url={url}&timestamp=YYYYMMDD
```
Returns `archived_snapshots.closest` with `available`, `url`, `timestamp`, `status`, or an empty `archived_snapshots` object if nothing exists.

**Raw capture** (original bytes, no Wayback toolbar or rewriting):
```
https://web.archive.org/web/{timestamp}id_/{url}
```
- If no capture exists at that exact timestamp, Wayback redirects to the nearest one. Follow redirects only within `web.archive.org` and record the final timestamp as `source_ts`.
- Original response headers appear as `X-Archive-Orig-*`.

## Limits
- **Max 3 concurrent requests** to archive.org across the whole process: one shared `p-limit` instance (`WAYBACK_MAX_CONCURRENCY`, default 3, never higher).
- **Delay between requests**: at least `WAYBACK_MIN_DELAY_MS` (default 1000ms) between request starts on each concurrency slot.
- Request timeout 20s.
- Crawl cap ~25 pages per site; asset harvesting counts against the same limiter.

## User-Agent
Every request sends:
```
User-Agent: Revenant/0.1 (+https://github.com/AtlasRoX/Revenant)
```
Build it from `REVENANT_REPO_URL` (default `https://github.com/AtlasRoX/Revenant`). Do not spoof a browser UA.

## Caching
- Check `wayback_cache` before every request. Store every successful response (and definitive 404s) after it.
- `key` = SHA-256 of the normalized request URL. `body_ref` is the URL of the body in the private Vercel Blob store (stored as `application/octet-stream`, read server-side only). `fetched_at` records when.
- Raw `id_` captures with a full 14-digit timestamp are immutable: cache forever.
- CDX and Availability responses: reuse for 7 days.
- If the Archive is down or rate-limiting, serve stale cache rather than fail. Demo sites are pre-warmed into the cache.

## Retries
- Retry on 429, 5xx and network timeouts. Do not retry other 4xx.
- Exponential backoff with jitter: base 2s, ×2 each attempt, max 4 attempts, cap 30s.
- Honor `Retry-After` when present, even if longer than the backoff.
- Requests made while a user waits (e.g. the tombstone lookup) retry at most once and never wait past the caller's deadline. They fall back to cache instead.
- **No single wait inside one call is longer than 30 s**, with or without a deadline, because serverless functions get killed. If the Archive's `Retry-After` is longer than 30 s, or longer than the deadline allows, stop retrying:
  - If there's a stale cache entry, return it as `stale`.
  - Otherwise throw `RetryLaterError { retryAfterMs }`, a subclass of `ArchiveUnavailableError`. A job runner pauses the job, writes a plain message to the SeanceLog, and resumes after `retryAfterMs`. It never sleeps in-process.
- Bodies are read as a stream with a byte cap (`lib/stream.ts`, 25 MB for the Archive). Chunked responses have no `Content-Length`, so a size check after a full read is too late.
- After 3 consecutive failures in a job, pause the job, write a plain message to the SeanceLog, and let the next step resume later. Do not keep firing requests.

## Tests
Unit tests never call archive.org. Use fixtures in `tests/fixtures/wayback/`.
