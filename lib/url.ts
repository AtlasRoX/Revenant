/**
 * URL normalization, SSRF target blocking and slugs.
 *
 * Pure and client-safe: no Node APIs, no secrets, no `server-only`.
 * The browser uses it to validate input before navigating; the server uses it
 * at every trust boundary (API input, redirect hops, safe-fetch).
 */

export type NormalizeErrorCode = "INVALID_URL" | "UNSUPPORTED_SCHEME" | "BLOCKED_TARGET";

export type NormalizeResult =
  | { ok: true; url: string }
  | { ok: false; code: NormalizeErrorCode; message: string };

export const MAX_URL_LENGTH = 2048;

/** Exact tracking parameter names (matched case-insensitively), plus any `utm_*`. */
export const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
  "_ga",
  "_gl",
]);

export function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("utm_") || TRACKING_PARAMS.has(n);
}

// ---------------------------------------------------------------------------
// IP parsing and blocked ranges (security.md)
// ---------------------------------------------------------------------------

/** Parses canonical dotted-decimal IPv4 into a 32-bit unsigned number. */
export function parseIPv4(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

/** Parses an IPv6 address (optionally bracketed, with optional zone and trailing dotted IPv4) into 8 groups. */
export function parseIPv6(text: string): number[] | null {
  let s = text.trim().toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  if (!s.includes(":")) return null;

  // A trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) supplies the last two groups.
  let tail: number[] = [];
  const lastColon = s.lastIndexOf(":");
  const last = s.slice(lastColon + 1);
  if (last.includes(".")) {
    const v4addr = parseIPv4(last);
    if (v4addr === null) return null;
    tail = [Math.floor(v4addr / 65536), v4addr % 65536];
    s = s.slice(0, lastColon + 1);
    if (!s.endsWith("::")) s = s.slice(0, -1);
  }

  const halves = s.split("::");
  if (halves.length > 2) return null;
  const parseGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  const head = parseGroups(halves[0] ?? "");
  const rest = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];
  if (head === null || rest === null) return null;

  const explicit = head.length + rest.length + tail.length;
  if (halves.length === 1) {
    if (explicit !== 8) return null;
    return [...head, ...tail];
  }
  if (explicit > 7) return null;
  return [...head, ...new Array<number>(8 - explicit).fill(0), ...rest, ...tail];
}

interface V4Range {
  base: number;
  bits: number;
}

function v4(cidr: string): V4Range {
  const [addr, bits] = cidr.split("/");
  const base = parseIPv4(addr ?? "");
  if (base === null || bits === undefined) throw new Error(`bad CIDR ${cidr}`);
  return { base, bits: Number(bits) };
}

/** Private, loopback, link-local, shared, multicast, reserved and documentation IPv4 ranges. */
export const BLOCKED_IPV4_CIDRS: readonly string[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16", // cloud metadata
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4", // includes 255.255.255.255
];

const BLOCKED_V4: readonly V4Range[] = BLOCKED_IPV4_CIDRS.map(v4);

function inV4Range(ip: number, range: V4Range): boolean {
  const size = 2 ** (32 - range.bits);
  return Math.floor(ip / size) === Math.floor(range.base / size);
}

export function isBlockedIPv4(ip: number): boolean {
  return BLOCKED_V4.some((r) => inV4Range(ip, r));
}

/** Checks the first `bits` bits of `groups` against `prefix` (given as 8 groups). */
function inV6Prefix(groups: number[], prefix: number[], bits: number): boolean {
  let remaining = bits;
  for (let i = 0; i < 8 && remaining > 0; i++) {
    const take = Math.min(16, remaining);
    const mask = take === 16 ? 0xffff : (0xffff << (16 - take)) & 0xffff;
    if (((groups[i] ?? 0) & mask) !== ((prefix[i] ?? 0) & mask)) return false;
    remaining -= take;
  }
  return true;
}

const P = (...g: number[]) => [...g, ...new Array<number>(8 - g.length).fill(0)];

export function isBlockedIPv6(groups: number[]): boolean {
  const embeddedV4 = () => (groups[6] ?? 0) * 65536 + (groups[7] ?? 0);
  const allZero = groups.every((g) => g === 0);
  if (allZero) return true; // ::
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true; // ::1
  if (inV6Prefix(groups, P(0, 0, 0, 0, 0, 0xffff), 96)) return isBlockedIPv4(embeddedV4()); // IPv4-mapped
  if (inV6Prefix(groups, P(0x64, 0xff9b), 96)) return isBlockedIPv4(embeddedV4()); // NAT64
  if (inV6Prefix(groups, P(), 96)) return true; // deprecated IPv4-compatible ::a.b.c.d
  if (inV6Prefix(groups, P(0xfc00), 7)) return true; // unique local
  if (inV6Prefix(groups, P(0xfe80), 10)) return true; // link-local
  if (inV6Prefix(groups, P(0xfec0), 10)) return true; // site-local (deprecated)
  if (inV6Prefix(groups, P(0xff00), 8)) return true; // multicast
  if (inV6Prefix(groups, P(0x2001, 0x0db8), 32)) return true; // documentation
  if (inV6Prefix(groups, P(0x0100), 64)) return true; // discard-only
  return false;
}

/**
 * True when `ip` is an IPv4 or IPv6 literal in a blocked range. Expects the
 * canonical forms produced by DNS or the WHATWG URL parser; anything that is
 * not an IP literal returns false.
 */
export function isBlockedIp(ip: string): boolean {
  const v4addr = parseIPv4(ip.trim());
  if (v4addr !== null) return isBlockedIPv4(v4addr);
  const v6 = parseIPv6(ip);
  if (v6 !== null) return isBlockedIPv6(v6);
  return false;
}

/** Hostname as returned by the WHATWG URL parser (lowercase, punycode, IPv6 in brackets). */
export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "") return true;
  if (host.startsWith("[")) return isBlockedIp(host);
  if (parseIPv4(host) !== null) return isBlockedIp(host);
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (!host.includes(".")) return true; // single label: intranet names
  return false;
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):([\s\S]*)$/;
const LOOKS_LIKE_PORT = /^\d+(?:[/?#]|$)/;

function fail(code: NormalizeErrorCode, message: string): NormalizeResult {
  return { ok: false, code, message };
}

function decodeName(raw: string): string {
  const plus = raw.replace(/\+/g, " ");
  try {
    return decodeURIComponent(plus);
  } catch {
    return plus;
  }
}

/** Removes tracking params and empty segments, keeping the raw encoding and order of the rest. */
function cleanQuery(search: string): string {
  if (search === "" || search === "?") return "";
  const kept = search
    .slice(1)
    .split("&")
    .filter((segment) => segment !== "")
    .filter((segment) => {
      const eq = segment.indexOf("=");
      const name = decodeName(eq === -1 ? segment : segment.slice(0, eq));
      return !isTrackingParam(name);
    });
  return kept.length > 0 ? `?${kept.join("&")}` : "";
}

/**
 * Turns user input into a canonical http(s) URL, or explains why it can't.
 * See requirements 1 and 2 and the design's normalization steps. Idempotent.
 */
export function normalizeUrl(input: string): NormalizeResult {
  const trimmed = input.trim();
  if (trimmed === "") return fail("INVALID_URL", "Enter a website address.");
  if (trimmed.length > MAX_URL_LENGTH) return fail("INVALID_URL", "That address is too long.");

  let candidate = trimmed;
  if (candidate.startsWith("//")) {
    candidate = `http:${candidate}`;
  } else {
    const m = SCHEME.exec(candidate);
    const isScheme = m !== null && !LOOKS_LIKE_PORT.test(m[2] ?? "");
    if (!isScheme) {
      candidate = `http://${candidate}`;
    } else {
      const scheme = (m[1] ?? "").toLowerCase();
      if (scheme !== "http" && scheme !== "https") {
        return fail("UNSUPPORTED_SCHEME", "Only http and https addresses can be looked up.");
      }
    }
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return fail("INVALID_URL", "That doesn't look like a website address.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return fail("UNSUPPORTED_SCHEME", "Only http and https addresses can be looked up.");
  }
  if (url.username !== "" || url.password !== "") {
    return fail("INVALID_URL", "Addresses with a username or password aren't supported.");
  }
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    return fail("BLOCKED_TARGET", "Only the standard web ports (80 and 443) are allowed.");
  }

  const host = url.hostname.replace(/\.+$/, "");
  if (host === "") return fail("INVALID_URL", "That address has no domain name.");
  if (host !== url.hostname) url.hostname = host;

  if (isBlockedHost(url.hostname)) {
    return fail("BLOCKED_TARGET", "That address points to a private or local network, which Revenant can't visit.");
  }

  url.hash = "";
  url.search = cleanQuery(url.search);

  const path = url.pathname === "" ? "/" : url.pathname;
  const trimmedPath = path === "/" ? "/" : path.replace(/\/+$/, "") || "/";
  if (trimmedPath !== url.pathname) url.pathname = trimmedPath;

  const out = url.toString();
  if (out.length > MAX_URL_LENGTH) return fail("INVALID_URL", "That address is too long.");
  return { ok: true, url: out };
}

/**
 * Validates a URL as a fetch target against Requirement 2 without rewriting it
 * (no tracking-param or trailing-slash changes), dropping only the fragment.
 * Used for every redirect hop: normalizing hops would turn a `/dir` → `/dir/`
 * redirect into a loop.
 */
export function checkFetchTarget(raw: string): NormalizeResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("INVALID_URL", "That doesn't look like a website address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return fail("UNSUPPORTED_SCHEME", "Only http and https addresses can be fetched.");
  }
  if (url.username !== "" || url.password !== "") {
    return fail("INVALID_URL", "Addresses with a username or password aren't supported.");
  }
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    return fail("BLOCKED_TARGET", "Only the standard web ports (80 and 443) are allowed.");
  }
  const host = url.hostname.replace(/\.+$/, "");
  if (host === "") return fail("INVALID_URL", "That address has no domain name.");
  if (host !== url.hostname) url.hostname = host;
  if (isBlockedHost(url.hostname)) {
    return fail("BLOCKED_TARGET", "That address points to a private or local network, which Revenant can't visit.");
  }
  url.hash = "";
  const out = url.toString();
  if (out.length > MAX_URL_LENGTH) return fail("INVALID_URL", "That address is too long.");
  return { ok: true, url: out };
}

// ---------------------------------------------------------------------------
// Wayback CDX query (Requirement 6.1, wayback-etiquette.md)
// ---------------------------------------------------------------------------

export const CDX_ENDPOINT = "https://web.archive.org/cdx/search/cdx";
export const CDX_FIELDS = "timestamp,original,statuscode,mimetype,digest";

/** host + path + query, without the scheme (CDX matching ignores the scheme). */
export function cdxTarget(normalizedUrl: string, withTrailingSlash = false): string {
  const u = new URL(normalizedUrl);
  const path = withTrailingSlash && u.pathname !== "/" && !u.pathname.endsWith("/") ? `${u.pathname}/` : u.pathname;
  return `${u.host}${path === "/" ? "" : path}${u.search}`;
}

/**
 * Builds the CDX query for one URL. Always bounded: a positive limit returns
 * the oldest rows, a negative limit the newest (e.g. -50).
 */
export function cdxQueryUrl(normalizedUrl: string, opts: { limit: number; withTrailingSlash?: boolean }): string {
  if (!Number.isInteger(opts.limit) || opts.limit === 0) throw new RangeError("CDX limit must be a non-zero integer");
  const params = [
    `url=${encodeURIComponent(cdxTarget(normalizedUrl, opts.withTrailingSlash))}`,
    "matchType=exact",
    "output=json",
    `fl=${CDX_FIELDS}`,
    "filter=statuscode:200",
    "collapse=digest",
    `limit=${opts.limit}`,
  ];
  return `${CDX_ENDPOINT}?${params.join("&")}`;
}

/**
 * The newest HTML 200 captures, fast: `fastLatest=true` reads from the end of the
 * index instead of scanning it (≈1.4 s vs ≈9 s for geocities.com). Used to start
 * the Last Good Snapshot fetch while the full CDX query is still running.
 */
export function cdxLatestQueryUrl(normalizedUrl: string, count: number): string {
  if (!Number.isInteger(count) || count < 1) throw new RangeError("count must be a positive integer");
  const params = [
    `url=${encodeURIComponent(cdxTarget(normalizedUrl))}`,
    "matchType=exact",
    "output=json",
    `fl=${CDX_FIELDS}`,
    "filter=statuscode:200",
    "filter=mimetype:text/html",
    "fastLatest=true",
    `limit=-${count}`,
  ];
  return `${CDX_ENDPOINT}?${params.join("&")}`;
}

/** Raw capture URL: the original bytes, without the Wayback toolbar or link rewriting. */
export function rawCaptureUrl(timestamp: string, originalUrl: string): string {
  if (!/^\d{1,14}$/.test(timestamp)) throw new RangeError(`bad Wayback timestamp ${timestamp}`);
  return `https://web.archive.org/web/${timestamp}id_/${originalUrl}`;
}

// ---------------------------------------------------------------------------
// Slugs for /tomb/[slug] (Requirement 3)
// ---------------------------------------------------------------------------

const READABLE_HOST = /^[a-z0-9.-]+$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const MAX_SLUG_LENGTH = 4096;

function toBase64Url(ascii: string): string {
  return btoa(ascii).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string | null {
  if (!BASE64URL.test(text)) return null;
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  try {
    return atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  } catch {
    return null;
  }
}

/**
 * Deterministic, reversible, route-segment-safe slug for a Normalized URL.
 * Plain http root URLs use the host itself (`geocities.com`); everything else is
 * `~` + base64url(url). The normalized URL is ASCII, so btoa/atob are safe.
 */
export function encodeSlug(normalizedUrl: string): string {
  const u = new URL(normalizedUrl);
  if (u.protocol === "http:" && u.pathname === "/" && u.search === "" && READABLE_HOST.test(u.hostname)) {
    return u.hostname;
  }
  return `~${toBase64Url(normalizedUrl)}`;
}

/**
 * Returns the Normalized URL for a slug, or null when the slug is invalid,
 * tampered with, not in canonical form, or points at a blocked target.
 */
export function decodeSlug(slug: string): string | null {
  if (slug === "" || slug.length > MAX_SLUG_LENGTH) return null;
  let candidate: string | null;
  if (slug.startsWith("~")) {
    candidate = fromBase64Url(slug.slice(1));
  } else {
    candidate = READABLE_HOST.test(slug) ? `http://${slug}/` : null;
  }
  if (candidate === null) return null;
  const r = normalizeUrl(candidate);
  if (!r.ok || r.url !== candidate) return null;
  // Reject non-canonical spellings (e.g. a base64 slug for a URL that has a readable form).
  return encodeSlug(candidate) === slug ? candidate : null;
}
