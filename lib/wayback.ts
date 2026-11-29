import "server-only";

import { createHash } from "node:crypto";
import pLimit from "p-limit";
import { Agent, fetch as undiciFetch } from "undici";
import { scheduleAfterResponse, type Schedule } from "./background";
import { getCacheRow, getSql, upsertCacheRow, type Sql } from "./db";
import type { Deadline } from "./deadline";
import { env } from "./env";
import { mergeCaptures, parseCdxBody, type Capture } from "./cdx";
import { getObject, putObject, vercelBlob, type BlobClient } from "./storage";
import { BodyTooLargeError, declaredTooLarge, readLimited } from "./stream";
import { cdxLatestQueryUrl, cdxQueryUrl, rawCaptureUrl } from "./url";

/**
 * The only module that talks to archive.org (wayback-etiquette.md):
 * host allowlist, cache first, ≤ 3 concurrent requests spaced ≥ 1 s apart per
 * slot, descriptive User-Agent, retries with backoff and Retry-After, stale
 * cache when the Archive is down. Cache writes never block the caller.
 */

export const ARCHIVE_HOSTS: ReadonlySet<string> = new Set(["web.archive.org", "archive.org"]);
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_REQUEST_MS = 1_500;
export const MAX_REQUEST_MS = 20_000;
export const MAX_REDIRECTS = 5;
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

export type Source = "network" | "cache" | "stale";
export type Ttl = "7d" | "forever";

export interface WaybackResponse {
  status: number;
  /** Where the Archive finally answered from (gives the real timestamp for id_ captures). */
  finalUrl: string;
  contentType: string | null;
  body: Uint8Array;
  source: Source;
}

export interface WaybackOptions {
  ttl: Ttl;
  deadline?: Deadline;
  /** 4 by default; a lookup passes 2 (one retry). */
  maxAttempts?: number;
}

export class ArchiveUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ArchiveUnavailableError";
  }
}

/**
 * The Archive asked us to come back later (Retry-After) for longer than we may
 * wait: more than MAX_WAIT_MS, or past the caller's deadline. A job runner
 * pauses the job and resumes after `retryAfterMs`; a lookup treats it like any
 * other ArchiveUnavailableError (it is a subclass).
 */
export class RetryLaterError extends ArchiveUnavailableError {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number, options?: { cause?: unknown }) {
    super(`The Internet Archive asked us to retry in ${Math.ceil(retryAfterMs / 1000)} s`, options);
    this.name = "RetryLaterError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** Longest single wait inside one call, deadline or not (serverless functions get killed). */
export const MAX_WAIT_MS = 30_000;

// ---------------------------------------------------------------------------
// Cache store (Neon row + private Blob body)
// ---------------------------------------------------------------------------

export interface CacheEntry {
  key: string;
  requestUrl: string;
  status: number;
  contentType: string | null;
  finalUrl: string;
  body: Uint8Array;
  fetchedAt: Date;
}

export interface CacheStore {
  read(key: string): Promise<CacheEntry | null>;
  write(entry: Omit<CacheEntry, "fetchedAt">): Promise<void>;
}

export function createCacheStore(sql: Sql, blob: BlobClient = vercelBlob): CacheStore {
  return {
    async read(key) {
      const row = await getCacheRow(sql, key);
      if (!row) return null;
      const body = await getObject(row.bodyRef, blob);
      if (body === null) return null; // row points at a deleted blob: treat as a miss
      return {
        key: row.key,
        requestUrl: row.requestUrl,
        status: row.status,
        contentType: row.contentType,
        finalUrl: row.finalUrl,
        body,
        fetchedAt: row.fetchedAt,
      };
    },
    async write(entry) {
      // Body first, so a row never points at a missing blob.
      const { url } = await putObject(`wayback/${entry.key}`, entry.body, blob);
      await upsertCacheRow(sql, {
        key: entry.key,
        requestUrl: entry.requestUrl,
        status: entry.status,
        contentType: entry.contentType,
        finalUrl: entry.finalUrl,
        bodyRef: url,
      });
    },
  };
}

/** The real cache, or null when Neon or Blob isn't configured (development only). */
export function defaultCacheStore(): CacheStore | null {
  if (!env.blobEnabled()) return null;
  const sql = getSql();
  return sql ? createCacheStore(sql) : null;
}

export function cacheKey(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export function isFresh(fetchedAt: Date, ttl: Ttl, now: number): boolean {
  return ttl === "forever" || now - fetchedAt.getTime() < SEVEN_DAYS_MS;
}

// ---------------------------------------------------------------------------
// Limiter: ≤ N in flight, and ≥ minDelay between request starts on each slot
// ---------------------------------------------------------------------------

export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

export function createLimiter(
  concurrency: number,
  minDelayMs: number,
  sleep: (ms: number) => Promise<void>,
  now: () => number,
): Limiter {
  const limit = pLimit(concurrency);
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      void limit(async () => {
        const start = now();
        try {
          resolve(await task());
        } catch (err) {
          reject(err);
        }
        // Hold the slot (not the caller) until the spacing has passed.
        const wait = minDelayMs - (now() - start);
        if (wait > 0) await sleep(wait);
      });
    });
}

const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

let sharedLimiter: Limiter | undefined;
function getSharedLimiter(): Limiter {
  if (!sharedLimiter) {
    const c = env.config();
    sharedLimiter = createLimiter(c.waybackMaxConcurrency, c.waybackMinDelayMs, (ms) => realSleep(ms), Date.now);
  }
  return sharedLimiter;
}

let archiveAgent: Agent | undefined;
const getArchiveAgent = () => (archiveAgent ??= new Agent({ connect: { timeout: 10_000 } }));

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export type FetchLike = (url: string, init: { method: "GET"; redirect: "manual"; signal: AbortSignal; headers: Record<string, string>; dispatcher?: unknown }) => Promise<Response>;

export interface WaybackDeps {
  fetch?: FetchLike;
  /** null disables the cache. Defaults to defaultCacheStore(). */
  cache?: CacheStore | null;
  schedule?: Schedule;
  limiter?: Limiter;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  userAgent?: string;
  warn?: (message: string, err?: unknown) => void;
  /** Defaults to MAX_BODY_BYTES. */
  maxBodyBytes?: number;
}

export function assertArchiveUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`not a URL: ${url}`);
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !ARCHIVE_HOSTS.has(u.hostname) || u.port !== "") {
    throw new Error(`not an Internet Archive URL: ${u.origin}`);
  }
  return u;
}

export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export function backoffMs(attempt: number, random: () => number): number {
  return Math.min(30_000, 2_000 * 2 ** attempt) * (0.5 + random() * 0.5);
}

interface Attempt {
  status: number;
  finalUrl: string;
  contentType: string | null;
  body: Uint8Array;
  retryAfterMs: number | null;
}

class RetryableError extends Error {}
/** Failures that another attempt can't fix: off-Archive redirect, oversized body, redirect loop. */
class NonRetryableError extends Error {}

async function fetchFollowingRedirects(
  url: string,
  doFetch: FetchLike,
  signal: AbortSignal,
  userAgent: string,
  now: number,
  maxBodyBytes: number,
): Promise<Attempt> {
  let current = url;
  for (let hop = 0; ; hop++) {
    const res = await doFetch(current, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "user-agent": userAgent },
      dispatcher: getArchiveAgentIfReal(doFetch),
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {});
      if (hop >= MAX_REDIRECTS) throw new NonRetryableError("too many Archive redirects");
      const next = new URL(location, current).toString();
      try {
        assertArchiveUrl(next); // never follow a redirect off the Archive
      } catch (err) {
        throw new NonRetryableError(err instanceof Error ? err.message : String(err));
      }
      current = next;
      continue;
    }
    if (declaredTooLarge(res.headers, maxBodyBytes)) {
      await res.body?.cancel().catch(() => {});
      throw new NonRetryableError("Archive response too large");
    }
    let body: Uint8Array;
    try {
      // Stream with a byte cap: chunked responses carry no Content-Length.
      body = await readLimited(res.body, maxBodyBytes);
    } catch (err) {
      if (err instanceof BodyTooLargeError) throw new NonRetryableError("Archive response too large");
      throw err;
    }
    return {
      status: res.status,
      finalUrl: current,
      contentType: res.headers.get("content-type"),
      body,
      retryAfterMs: parseRetryAfter(res.headers.get("retry-after"), now),
    };
  }
}

const realFetch: FetchLike = (url, init) => undiciFetch(url, init as never) as unknown as Promise<Response>;
function getArchiveAgentIfReal(doFetch: FetchLike): unknown {
  return doFetch === realFetch ? getArchiveAgent() : undefined;
}

/**
 * GET an archive.org URL politely, with cache-first lookups and stale fallback.
 * Throws ArchiveUnavailableError when nothing usable came back and nothing is cached.
 */
export async function waybackGet(url: string, opts: WaybackOptions, deps: WaybackDeps = {}): Promise<WaybackResponse> {
  assertArchiveUrl(url);
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? realSleep;
  const random = deps.random ?? Math.random;
  const warn = deps.warn ?? ((m: string, e?: unknown) => console.warn(m, e ?? ""));
  const doFetch = deps.fetch ?? realFetch;
  const limiter = deps.limiter ?? getSharedLimiter();
  const schedule = deps.schedule ?? scheduleAfterResponse;
  const userAgent = deps.userAgent ?? env.config().userAgent;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 4);
  const maxBodyBytes = deps.maxBodyBytes ?? MAX_BODY_BYTES;
  const deadline = opts.deadline;

  let cache: CacheStore | null;
  try {
    cache = deps.cache === undefined ? defaultCacheStore() : deps.cache;
  } catch (err) {
    if (env.isProduction()) throw err;
    warn("[wayback] cache unavailable", err);
    cache = null;
  }

  const key = cacheKey(url);
  let cached: CacheEntry | null = null;
  if (cache) {
    try {
      cached = await cache.read(key);
    } catch (err) {
      warn("[wayback] cache read failed; continuing without cache", err);
    }
  }
  if (cached && isFresh(cached.fetchedAt, opts.ttl, now())) {
    return { status: cached.status, finalUrl: cached.finalUrl, contentType: cached.contentType, body: cached.body, source: "cache" };
  }

  let lastError: unknown;
  let retryLaterMs: number | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (deadline && !deadline.canFit(MIN_REQUEST_MS)) break;
    const timeout = deadline ? Math.min(MAX_REQUEST_MS, deadline.remaining()) : MAX_REQUEST_MS;
    const signal = deadline ? AbortSignal.any([AbortSignal.timeout(timeout), deadline.signal]) : AbortSignal.timeout(timeout);

    let result: Attempt | null = null;
    let retryAfterMs: number | null = null;
    try {
      result = await limiter(async () => {
        if (deadline?.signal.aborted) throw new Error("deadline reached while queued");
        return fetchFollowingRedirects(url, doFetch, signal, userAgent, now(), maxBodyBytes);
      });
    } catch (err) {
      if (err instanceof NonRetryableError) {
        lastError = err;
        break; // another attempt can't fix it
      }
      lastError = new RetryableError(err instanceof Error ? err.message : String(err), { cause: err });
    }

    if (result) {
      const { status } = result;
      if ((status >= 200 && status < 300) || status === 404) {
        if (cache) {
          const store = cache;
          const entry = { key, requestUrl: url, status, contentType: result.contentType, finalUrl: result.finalUrl, body: result.body };
          schedule(`wayback cache write ${key.slice(0, 12)}`, () => store.write(entry));
        }
        return { status, finalUrl: result.finalUrl, contentType: result.contentType, body: result.body, source: "network" };
      }
      if (status !== 429 && status < 500) {
        // Definitive non-cacheable answer (e.g. 403 for an excluded site).
        return { status, finalUrl: result.finalUrl, contentType: result.contentType, body: result.body, source: "network" };
      }
      lastError = new RetryableError(`Archive answered ${status}`);
      retryAfterMs = result.retryAfterMs;
    }

    if (retryAfterMs !== null) {
      // Retry-After is the Archive's explicit request; never wait longer than
      // MAX_WAIT_MS or past the deadline. Tell the caller when to come back instead.
      const tooLong = retryAfterMs > MAX_WAIT_MS || (deadline !== undefined && !deadline.canFit(retryAfterMs + MIN_REQUEST_MS));
      if (tooLong || attempt === maxAttempts - 1) {
        retryLaterMs = retryAfterMs;
        break;
      }
    }
    if (attempt === maxAttempts - 1) break;
    const wait = Math.min(MAX_WAIT_MS, retryAfterMs ?? backoffMs(attempt, random));
    if (deadline && !deadline.canFit(wait + MIN_REQUEST_MS)) break;
    try {
      await sleep(wait, deadline?.signal);
    } catch {
      break; // deadline fired while waiting
    }
  }

  if (cached) {
    return { status: cached.status, finalUrl: cached.finalUrl, contentType: cached.contentType, body: cached.body, source: "stale" };
  }
  if (retryLaterMs !== null) throw new RetryLaterError(retryLaterMs, { cause: lastError });
  throw new ArchiveUnavailableError("The Internet Archive isn't responding", { cause: lastError });
}

// ---------------------------------------------------------------------------
// Capture history (Requirement 6)
// ---------------------------------------------------------------------------

export interface CaptureHistory {
  captures: Capture[];
  /** True when the main query hit the row cap; counts then cover only part of the history. */
  truncated: boolean;
  source: Source;
}

export interface CaptureOptions extends Omit<WaybackOptions, "ttl"> {
  /** CDX_MAX_ROWS; defaults to env.config().cdxMaxRows. */
  maxRows?: number;
}

export const LATEST_ROWS = 50;

async function cdx(normalizedUrl: string, limit: number, withTrailingSlash: boolean, opts: CaptureOptions, deps?: WaybackDeps) {
  const res = await waybackGet(cdxQueryUrl(normalizedUrl, { limit, withTrailingSlash }), { ...opts, ttl: "7d" }, deps);
  // 404 and other definitive 4xx (e.g. 403 for an excluded site) mean "no captures".
  const captures = res.status === 200 ? parseCdxBody(res.body) : [];
  return { captures, source: res.source };
}

/**
 * Bounded capture history for one URL:
 * 1. the main query (oldest `maxRows` rows);
 * 2. if empty and the path isn't root, the trailing-slash variant;
 * 3. if the cap was hit, one more query for the latest 50 rows, so `died` is exact.
 * Optional steps are skipped when they don't fit the deadline. Throws
 * ArchiveUnavailableError only when the main query fails with nothing cached.
 */
export async function getCaptures(normalizedUrl: string, opts: CaptureOptions = {}, deps?: WaybackDeps): Promise<CaptureHistory> {
  const maxRows = opts.maxRows ?? env.config().cdxMaxRows;
  const canTry = () => !opts.deadline || opts.deadline.canFit(MIN_REQUEST_MS);

  const main = await cdx(normalizedUrl, maxRows, false, opts, deps);
  let { captures } = main;

  if (captures.length === 0 && new URL(normalizedUrl).pathname !== "/" && canTry()) {
    try {
      captures = (await cdx(normalizedUrl, maxRows, true, opts, deps)).captures;
    } catch (err) {
      if (!(err instanceof ArchiveUnavailableError)) throw err;
    }
  }

  let truncated = false;
  if (captures.length >= maxRows) {
    truncated = true;
    if (canTry()) {
      try {
        const latest = await cdx(normalizedUrl, -LATEST_ROWS, false, opts, deps);
        captures = mergeCaptures(captures, latest.captures);
      } catch (err) {
        if (!(err instanceof ArchiveUnavailableError)) throw err;
        // Keep the first batch; `truncated` already says the counts are partial.
      }
    }
  }

  return { captures, truncated, source: main.source };
}

/** Newest HTML 200 captures via `fastLatest`, newest first. Throws ArchiveUnavailableError like waybackGet. */
export async function getLatestHtmlCaptures(normalizedUrl: string, count: number, opts: Omit<WaybackOptions, "ttl">, deps?: WaybackDeps): Promise<Capture[]> {
  const res = await waybackGet(cdxLatestQueryUrl(normalizedUrl, count), { ...opts, ttl: "7d" }, deps);
  const captures = res.status === 200 ? parseCdxBody(res.body) : [];
  return captures.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
}

/** Raw capture (`id_`). A full 14-digit timestamp never changes, so it's cached forever. */
export function getRawCapture(timestamp: string, originalUrl: string, opts: Omit<WaybackOptions, "ttl">, deps?: WaybackDeps) {
  const ttl: Ttl = /^\d{14}$/.test(timestamp) ? "forever" : "7d";
  return waybackGet(rawCaptureUrl(timestamp, originalUrl), { ...opts, ttl }, deps);
}
