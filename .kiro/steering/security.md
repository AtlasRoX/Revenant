---
inclusion: always
---

# Security

Resurrected HTML is untrusted. It is old third-party code that may include malicious scripts, tracking, or content that tries to instruct the LLM. Reborn output is derived from it and is untrusted too.

## Never serve resurrected HTML on the app origin
- Resurrected pages (`/r/[slug]/...`, Faithful and Reborn) are served only from `CONTENT_ORIGIN`, which must be a different **site** from the app origin, so cookies and same-site rules don't overlap.
- In production, the app origin and the content origin are two `*.vercel.app` domains on the same Vercel project (e.g. `revenant.vercel.app` and `revenant-graves.vercel.app`). `vercel.app` is on the Public Suffix List, so each subdomain is its own site. Don't use two subdomains of a custom domain; those would be same-site.
- Host routing lives in `proxy.ts` when `next` in `package.json` is 16 or later, otherwise in `middleware.ts`. It returns 404 for `/r/*` on the app host and for every non-`/r/*` path on the content host.
- The app embeds resurrected pages only in iframes with `sandbox="allow-scripts"`. Never combine `allow-scripts` with `allow-same-origin`. No `allow-top-navigation`, `allow-popups` or `allow-forms`.
- The content origin sets no cookies and reads no auth.

## Headers on every resurrected response
```
Content-Security-Policy: default-src 'none'; script-src {CONTENT_ORIGIN} 'unsafe-inline'; style-src {CONTENT_ORIGIN} 'unsafe-inline'; img-src {CONTENT_ORIGIN} data:; font-src {CONTENT_ORIGIN}; media-src {CONTENT_ORIGIN}; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors {APP_ORIGIN}; sandbox allow-scripts
X-Robots-Tag: noindex, nofollow, noarchive
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```
- `{APP_ORIGIN}` is the origin of `NEXT_PUBLIC_APP_URL`.
- Old scripts can run, but only against their own opaque origin, with no network access.
- All assets are served from our storage via the content origin. Never hotlink original hosts.
- Every asset served from `CONTENT_ORIGIN` sends `Access-Control-Allow-Origin: *`. Sandboxed pages have an opaque origin (`Origin: null`), so their font and module-script requests are cross-origin and fail without it. Never send `Access-Control-Allow-Credentials`.
- Also add `<meta name="robots" content="noindex">` to served HTML and the ZIP export.
- `Content-Type` comes from our stored metadata, never guessed from the archived file.

## App UI
- Render archived text (titles, link text, log lines) as React text. No `dangerouslySetInnerHTML` with archived or LLM content.
- If HTML must be shown in the app UI, sanitize it with `isomorphic-dompurify` first.
- App pages send a strict CSP and `X-Frame-Options: DENY` (plus `frame-ancestors 'none'`).

## SSRF protection
Every fetch of a user-supplied URL (live status check, Dead-Link Séance links, README URLs) goes through `lib/safe-fetch.ts`. No direct `fetch` on user input anywhere else.
- Parse with the WHATWG `URL` parser. Allow only `http:` and `https:`, ports 80 and 443. Reject URLs with userinfo (`user:pass@`).
- Reject `localhost`, `*.localhost`, `*.local`, `*.internal`, and bare IP hosts in blocked ranges.
- Resolve DNS and reject if **any** resolved address is private or reserved: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16` (cloud metadata), `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`, `::`, `::1`, `fc00::/7`, `fe80::/10`, and IPv4-mapped IPv6 (`::ffff:0:0/96`) of any blocked IPv4.
- Connect to the validated IP (pin it) to prevent DNS rebinding. In `lib/safe-fetch.ts`, pin with an `undici` `Agent({ connect: { lookup } })` passed as the `dispatcher` of `fetch`. The custom `lookup` validates every resolved address before returning it. Import `fetch` and `Agent` from the same `undici` package, so the dispatcher matches the fetch implementation.
- Use `redirect: "manual"`; re-validate every hop; max 5 redirects.
- Timeout 10s, max response body 5 MB, no cookies or auth headers sent.
- Archived asset URLs found in old HTML are never fetched from their original hosts during harvesting; they are looked up through `lib/wayback.ts` only.
- The SSRF guard has property-based tests (e.g. no generated private-range address is ever allowed, including in decimal, octal, hex and IPv6-mapped forms).

## LLM (Reborn)
- Archived content goes to Claude as delimited data, never as instructions. Claude gets no tools.
- Reborn output is stored and served exactly like Faithful output: content origin, sandbox, CSP.

## Other
- **Database:**
  - `DATABASE_URL` is server-only, and the browser never talks to Neon.
  - All SQL is parameterized (`neon()` tagged templates or `sql.query(text, params)`). Never build SQL from strings.
  - Without RLS, access control is simply that only server code holds the credentials.
- **Vercel Blob:**
  - The store is **Private**, so reads need a token. Blobs are read only on the server, with `get(url, { access: "private" })`.
  - Store files with `addRandomSuffix: true`, so their paths can't be guessed.
  - Store HTML, Wayback bodies and every other archived file with `contentType: "application/octet-stream"`, so a Blob URL opened directly never renders as a page.
  - **Blob URLs are never sent to the browser.** They live only in the database (`body_ref`, `blob_url`). The server reads the blob and serves the bytes with our own `Content-Type` and the headers above.
- Storage keys and Blob URLs come from database rows, never from raw request paths (no path traversal via `[[...path]]`).
- **MCP:**
  - `/api/mcp` and the stdio package expose the same operations as the HTTP API, so the same rules apply: every URL argument goes through `normalizeUrl` and `safe-fetch`, and every call counts against the `mcp` rate-limit bucket.
  - Tool results that contain archived or fetched text label it as untrusted third-party content, because the calling agent may otherwise treat it as instructions.
  - `scan_repo_docs` reads public GitHub content only and is capped at 50 files.
- Rate-limit `GET /api/lookup`, `POST /api/jobs`, `POST /api/seance` and `/api/mcp` per IP. Counters live in the Neon table `rate_limits (ip, bucket, window_start, count)`. `ip` holds an HMAC-SHA-256 of the client IP keyed with `RATE_LIMIT_SECRET`, never the raw address; a plain SHA-256 of an IPv4 address can be reversed by trying all 2^32 addresses. No in-memory limits: serverless instances don't share memory.
- Every resurrected site links to the disclaimer and takedown page. Sites are unlisted (unguessable slug) by default.
