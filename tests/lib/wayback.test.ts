import { describe, expect, it, vi } from "vitest";
import { createDeadline } from "@/lib/deadline";
import { cdxLatestQueryUrl, cdxQueryUrl, cdxTarget, rawCaptureUrl } from "@/lib/url";
import {
  ArchiveUnavailableError,
  backoffMs,
  cacheKey,
  createCacheStore,
  createLimiter,
  getCaptures,
  getLatestHtmlCaptures,
  getRawCapture,
  MAX_BODY_BYTES,
  parseRetryAfter,
  RetryLaterError,
  SEVEN_DAYS_MS,
  waybackGet,
  type CacheEntry,
  type CacheStore,
  type FetchLike,
  type Limiter,
  type WaybackDeps,
} from "@/lib/wayback";
import { migratedPglite, pgliteSql } from "../helpers/pglite-sql";
import type { BlobClient } from "@/lib/storage";

const CDX = "https://web.archive.org/cdx/search/cdx?url=example.com&limit=10";
const UA = "Revenant/0.1 (+https://github.com/AtlasRoX/Revenant)";

// ---------------------------------------------------------------------------
// Fakes: virtual clock, fetch, cache, scheduler
// ---------------------------------------------------------------------------

function harness(opts: { routes?: (url: string, n: number) => Response | Promise<Response>; cache?: CacheEntry[]; start?: number } = {}) {
  let t = opts.start ?? 1_700_000_000_000;
  const sleeps: number[] = [];
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const writes: Omit<CacheEntry, "fetchedAt">[] = [];
  const scheduled: { label: string; task: () => Promise<void> }[] = [];
  const store = new Map((opts.cache ?? []).map((e) => [e.key, e]));
  let n = 0;

  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return (opts.routes ?? (() => new Response("ok")))(url, ++n);
  };
  const cache: CacheStore = {
    read: async (key) => store.get(key) ?? null,
    write: async (entry) => {
      writes.push(entry);
    },
  };
  const passthrough: Limiter = (task) => task();
  const deps: WaybackDeps = {
    fetch,
    cache,
    limiter: passthrough,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => 1,
    schedule: (label, task) => scheduled.push({ label, task }),
    userAgent: UA,
    warn: () => {},
  };
  return {
    deps,
    calls,
    writes,
    scheduled,
    sleeps,
    advance: (ms: number) => (t += ms),
    now: () => t,
  };
}

const entry = (url: string, fetchedAt: Date, body = "cached"): CacheEntry => ({
  key: cacheKey(url),
  requestUrl: url,
  status: 200,
  contentType: "application/json",
  finalUrl: url,
  body: new TextEncoder().encode(body),
  fetchedAt,
});

const text = (b: Uint8Array) => new TextDecoder().decode(b);

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

describe("CDX and raw capture URLs", () => {
  it("builds the bounded CDX query from Requirement 6.1", () => {
    expect(cdxQueryUrl("http://example.com/", { limit: 10000 })).toBe(
      "https://web.archive.org/cdx/search/cdx?url=example.com&matchType=exact&output=json&fl=timestamp,original,statuscode,mimetype,digest&filter=statuscode:200&collapse=digest&limit=10000",
    );
  });

  it("drops the scheme, keeps path and query, and can add the slash variant", () => {
    expect(cdxTarget("https://example.com/a/b?x=1")).toBe("example.com/a/b?x=1");
    expect(cdxQueryUrl("http://example.com/a?x=1", { limit: -50 })).toContain(`url=${encodeURIComponent("example.com/a?x=1")}`);
    expect(cdxQueryUrl("http://example.com/a", { limit: 5, withTrailingSlash: true })).toContain(`url=${encodeURIComponent("example.com/a/")}`);
    expect(cdxQueryUrl("http://example.com/a", { limit: -50 })).toMatch(/limit=-50$/);
  });

  it("builds the fastLatest query for the newest HTML 200 captures", () => {
    const u = new URL(cdxLatestQueryUrl("http://geocities.com/", 2));
    expect(u.searchParams.get("fastLatest")).toBe("true");
    expect(u.searchParams.get("limit")).toBe("-2");
    expect(u.searchParams.getAll("filter")).toEqual(["statuscode:200", "mimetype:text/html"]);
    expect(() => cdxLatestQueryUrl("http://geocities.com/", 0)).toThrow(RangeError);
  });

  it("never builds an unbounded query", () => {
    expect(() => cdxQueryUrl("http://example.com/", { limit: 0 })).toThrow(RangeError);
  });

  it("builds id_ URLs and rejects bad timestamps", () => {
    expect(rawCaptureUrl("20080615120000", "http://example.com/")).toBe("https://web.archive.org/web/20080615120000id_/http://example.com/");
    expect(() => rawCaptureUrl("2008-06", "http://example.com/")).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// waybackGet
// ---------------------------------------------------------------------------

describe("waybackGet: cache", () => {
  it("returns a fresh cache hit without fetching", async () => {
    const h = harness({ cache: [entry(CDX, new Date(1_700_000_000_000 - 1000))] });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.source).toBe("cache");
    expect(text(r.body)).toBe("cached");
    expect(h.calls).toHaveLength(0);
  });

  it("refetches a 7-day entry once it is older than 7 days", async () => {
    const old = new Date(1_700_000_000_000 - SEVEN_DAYS_MS - 1);
    const h = harness({ cache: [entry(CDX, old)], routes: () => new Response("fresh") });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.source).toBe("network");
    expect(text(r.body)).toBe("fresh");
  });

  it("treats forever entries as always fresh", async () => {
    const h = harness({ cache: [entry(CDX, new Date(0))] });
    expect((await waybackGet(CDX, { ttl: "forever" }, h.deps)).source).toBe("cache");
    expect(h.calls).toHaveLength(0);
  });

  it("returns before any cache write runs, then writes on the scheduled task", async () => {
    const h = harness({ routes: () => new Response("[]", { headers: { "content-type": "application/json" } }) });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.source).toBe("network");
    expect(h.writes).toHaveLength(0); // nothing written yet
    expect(h.scheduled).toHaveLength(1);
    await h.scheduled[0]!.task();
    expect(h.writes).toEqual([
      { key: cacheKey(CDX), requestUrl: CDX, status: 200, contentType: "application/json", finalUrl: CDX, body: new TextEncoder().encode("[]") },
    ]);
  });

  it("caches a definitive 404", async () => {
    const h = harness({ routes: () => new Response("", { status: 404 }) });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.status).toBe(404);
    expect(h.scheduled).toHaveLength(1);
  });

  it("does not cache other 4xx answers but returns them", async () => {
    const h = harness({ routes: () => new Response("Blocked Site Error", { status: 403 }) });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.status).toBe(403);
    expect(h.scheduled).toHaveLength(0);
    expect(h.calls).toHaveLength(1);
  });

  it("keeps working when the cache read fails", async () => {
    const h = harness({ routes: () => new Response("net") });
    const broken: CacheStore = { read: async () => { throw new Error("neon down"); }, write: async () => {} };
    const r = await waybackGet(CDX, { ttl: "7d" }, { ...h.deps, cache: broken });
    expect(r.source).toBe("network");
  });

  it("works with the cache disabled", async () => {
    const h = harness({ routes: () => new Response("net") });
    const r = await waybackGet(CDX, { ttl: "7d" }, { ...h.deps, cache: null });
    expect(r.source).toBe("network");
    expect(h.scheduled).toHaveLength(0);
  });

  it("never exposes a Blob URL in its result", async () => {
    const h = harness({ cache: [entry(CDX, new Date())] });
    const r = await waybackGet(CDX, { ttl: "forever" }, h.deps);
    expect(Object.keys(r).sort()).toEqual(["body", "contentType", "finalUrl", "source", "status"]);
  });
});

describe("waybackGet: retries", () => {
  it("honours Retry-After on 429, then succeeds", async () => {
    const h = harness({ routes: (_u, n) => (n === 1 ? new Response("", { status: 429, headers: { "retry-after": "7" } }) : new Response("ok")) });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.source).toBe("network");
    expect(h.sleeps).toEqual([7000]);
  });

  it("makes at most 4 attempts by default with exponential backoff", async () => {
    const h = harness({ routes: () => new Response("", { status: 503 }) });
    await expect(waybackGet(CDX, { ttl: "7d" }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.calls).toHaveLength(4);
    expect(h.sleeps).toEqual([2000, 4000, 8000]);
  });

  it("makes at most 2 attempts with maxAttempts: 2 (lookup mode)", async () => {
    const h = harness({ routes: () => new Response("", { status: 502 }) });
    await expect(waybackGet(CDX, { ttl: "7d", maxAttempts: 2 }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.calls).toHaveLength(2);
    expect(h.sleeps).toHaveLength(1);
  });

  it("retries network errors too", async () => {
    const h = harness({ routes: (_u, n) => (n === 1 ? Promise.reject(new TypeError("fetch failed")) : new Response("ok")) });
    expect((await waybackGet(CDX, { ttl: "7d" }, h.deps)).source).toBe("network");
    expect(h.calls).toHaveLength(2);
  });

  it("falls back to a stale entry when the Archive keeps failing", async () => {
    const stale = entry(CDX, new Date(0), "old but good");
    const h = harness({ cache: [stale], routes: () => new Response("", { status: 500 }) });
    const r = await waybackGet(CDX, { ttl: "7d", maxAttempts: 2 }, h.deps);
    expect(r.source).toBe("stale");
    expect(text(r.body)).toBe("old but good");
  });

  it("does not wait for a Retry-After that would cross the deadline", async () => {
    const h = harness({ routes: () => new Response("", { status: 429, headers: { "retry-after": "30" } }) });
    const deadline = createDeadline(5_000, { now: h.now, setTimer: () => ({ clear() {} }) });
    await expect(waybackGet(CDX, { ttl: "7d", deadline, maxAttempts: 2 }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.sleeps).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  it("throws RetryLaterError for a Retry-After over 30 s with no deadline, without sleeping", async () => {
    const h = harness({ routes: () => new Response("", { status: 429, headers: { "retry-after": "3600" } }) });
    const err = await waybackGet(CDX, { ttl: "7d" }, h.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RetryLaterError);
    expect(err).toBeInstanceOf(ArchiveUnavailableError); // lookups keep treating it as "unavailable"
    expect((err as RetryLaterError).retryAfterMs).toBe(3_600_000);
    expect(h.sleeps).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  it("returns stale cache instead of RetryLaterError when one exists", async () => {
    const h = harness({ cache: [entry(CDX, new Date(0), "stale copy")], routes: () => new Response("", { status: 429, headers: { "retry-after": "3600" } }) });
    const r = await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(r.source).toBe("stale");
    expect(h.sleeps).toEqual([]);
  });

  it("throws RetryLaterError when a Retry-After would cross the deadline", async () => {
    const h = harness({ routes: () => new Response("", { status: 503, headers: { "retry-after": "10" } }) });
    const deadline = createDeadline(8_000, { now: h.now, setTimer: () => ({ clear() {} }) });
    const err = await waybackGet(CDX, { ttl: "7d", deadline }, h.deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RetryLaterError);
    expect((err as RetryLaterError).retryAfterMs).toBe(10_000);
  });

  it("reports the Retry-After of the final attempt so a job knows when to resume", async () => {
    const h = harness({ routes: () => new Response("", { status: 429, headers: { "retry-after": "20" } }) });
    const err = await waybackGet(CDX, { ttl: "7d", maxAttempts: 1 }, h.deps).catch((e: unknown) => e);
    expect((err as RetryLaterError).retryAfterMs).toBe(20_000);
  });

  it("never sleeps longer than 30 s, whatever the attempt count", async () => {
    const h = harness({ routes: () => new Response("", { status: 503 }) });
    await expect(waybackGet(CDX, { ttl: "7d", maxAttempts: 8 }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.sleeps.length).toBe(7);
    expect(Math.max(...h.sleeps)).toBeLessThanOrEqual(30_000);
  });

  it("does not start a request when the deadline can't fit one", async () => {
    const stale = entry(CDX, new Date(0));
    const h = harness({ cache: [stale] });
    const deadline = createDeadline(1_000, { now: h.now, setTimer: () => ({ clear() {} }) });
    const r = await waybackGet(CDX, { ttl: "7d", deadline }, h.deps);
    expect(r.source).toBe("stale");
    expect(h.calls).toHaveLength(0);
  });
});

describe("waybackGet: hosts, redirects, headers", () => {
  it.each(["https://example.com/", "https://web.archive.org.evil.com/", "https://web.archive.org:8443/", "ftp://web.archive.org/"])(
    "refuses non-Archive URL %s",
    async (url) => {
      const h = harness();
      await expect(waybackGet(url, { ttl: "7d" }, h.deps)).rejects.toThrow(/Internet Archive|URL/);
      expect(h.calls).toHaveLength(0);
    },
  );

  it("follows redirects within the Archive and reports the final URL", async () => {
    const ID = "https://web.archive.org/web/2008id_/http://example.com/";
    const FINAL = "https://web.archive.org/web/20080615120000id_/http://example.com/";
    const h = harness({ routes: (url) => (url === ID ? new Response(null, { status: 302, headers: { location: FINAL } }) : new Response("<html>")) });
    const r = await waybackGet(ID, { ttl: "7d" }, h.deps);
    expect(r.finalUrl).toBe(FINAL);
    expect(h.calls.map((c) => c.url)).toEqual([ID, FINAL]);
  });

  it("never follows a redirect off the Archive", async () => {
    const h = harness({ routes: () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }) });
    await expect(waybackGet(CDX, { ttl: "7d" }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.calls.map((c) => c.url)).toEqual([CDX]);
  });

  it("cuts off a chunked body over MAX_BODY_BYTES that has no Content-Length, without retrying", async () => {
    const CHUNK = new Uint8Array(1024 * 1024); // reused: the test holds references, not copies
    let pulled = 0;
    let cancelled = false;
    const endless = () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += CHUNK.byteLength;
          controller.enqueue(CHUNK);
        },
        cancel() {
          cancelled = true;
        },
      });
    const h = harness({ routes: () => new Response(endless(), { headers: { "content-type": "image/png" } }) });
    await expect(waybackGet(CDX, { ttl: "forever" }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(cancelled).toBe(true);
    expect(pulled).toBeGreaterThan(MAX_BODY_BYTES);
    expect(pulled).toBeLessThanOrEqual(MAX_BODY_BYTES + 3 * CHUNK.byteLength);
    expect(h.calls).toHaveLength(1);
    expect(h.scheduled).toHaveLength(0);
  });

  it("rejects a declared Content-Length over the cap before reading", async () => {
    const h = harness({ routes: () => new Response("tiny", { headers: { "content-length": String(MAX_BODY_BYTES + 1) } }) });
    await expect(waybackGet(CDX, { ttl: "7d" }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
    expect(h.calls).toHaveLength(1);
  });

  it("sends the descriptive Revenant User-Agent", async () => {
    const h = harness();
    await waybackGet(CDX, { ttl: "7d" }, h.deps);
    expect(h.calls[0]!.headers["user-agent"]).toBe(UA);
  });

  it("getRawCapture caches 14-digit timestamps forever", async () => {
    const url = rawCaptureUrl("20080615120000", "http://example.com/");
    const h = harness({ cache: [entry(url, new Date(0), "<html>old</html>")] });
    const r = await getRawCapture("20080615120000", "http://example.com/", {}, h.deps);
    expect(r.source).toBe("cache");
  });
});

// ---------------------------------------------------------------------------
// Limiter
// ---------------------------------------------------------------------------

describe("createLimiter", () => {
  it("never runs more than 3 requests at once", async () => {
    let inFlight = 0;
    let max = 0;
    const limiter = createLimiter(3, 0, async () => {}, Date.now);
    const task = () =>
      limiter(async () => {
        inFlight++;
        max = Math.max(max, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
      });
    await Promise.all(Array.from({ length: 12 }, task));
    expect(max).toBe(3);
  });

  it("spaces request starts on each slot by the minimum delay, without delaying callers", async () => {
    let t = 0;
    const starts: number[] = [];
    const limiter = createLimiter(1, 1000, async (ms) => { t += ms; }, () => t);
    const results = await Promise.all(
      [1, 2, 3].map((i) =>
        limiter(async () => {
          starts.push(t);
          t += 100; // the request itself takes 100 ms
          return i;
        }),
      ),
    );
    expect(results).toEqual([1, 2, 3]);
    expect(starts).toEqual([0, 1000, 2000]);
  });

  it("propagates task errors and keeps the slot usable", async () => {
    const limiter = createLimiter(1, 0, async () => {}, Date.now);
    await expect(limiter(async () => { throw new Error("x"); })).rejects.toThrow("x");
    await expect(limiter(async () => 42)).resolves.toBe(42);
  });
});

describe("helpers", () => {
  it("parses Retry-After seconds and dates", () => {
    expect(parseRetryAfter("5", 0)).toBe(5000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
  });

  it("backs off exponentially with jitter, capped at 30 s", () => {
    expect(backoffMs(0, () => 1)).toBe(2000);
    expect(backoffMs(0, () => 0)).toBe(1000);
    expect(backoffMs(3, () => 1)).toBe(16000);
    expect(backoffMs(10, () => 1)).toBe(30000);
  });
});

// ---------------------------------------------------------------------------
// The real cache store: Neon schema (PGlite) + fake private Blob
// ---------------------------------------------------------------------------

describe("createCacheStore", () => {
  function fakeBlob() {
    const blobs = new Map<string, Uint8Array>();
    const order: string[] = [];
    const client: BlobClient = {
      put: async (pathname, body, options) => {
        order.push("put");
        expect(options).toEqual({ access: "private", addRandomSuffix: true, contentType: "application/octet-stream" });
        const url = `https://s.private.blob.vercel-storage.com/${pathname}-r4nd0m`;
        blobs.set(url, new Uint8Array(body));
        return { url };
      },
      get: async (url) => (blobs.has(url) ? { statusCode: 200, stream: new Response(new Uint8Array(blobs.get(url)!)).body } : null),
      del: async (url) => void blobs.delete(url),
    };
    return { client, blobs, order };
  }

  it("uploads the body before writing the row, and reads both back", async () => {
    const db = await migratedPglite();
    const blob = fakeBlob();
    const sql = pgliteSql(db);
    const orderedSql: typeof sql = (s, ...p) => (blob.order.push("upsert"), sql(s, ...p));
    const store = createCacheStore(orderedSql, blob.client);
    const body = new TextEncoder().encode("[[\"timestamp\"]]");
    await store.write({ key: "k1", requestUrl: CDX, status: 200, contentType: "application/json", finalUrl: CDX, body });
    expect(blob.order).toEqual(["put", "upsert"]);
    const read = await createCacheStore(sql, blob.client).read("k1");
    expect(read).toMatchObject({ key: "k1", status: 200, contentType: "application/json", finalUrl: CDX });
    expect(read?.body).toEqual(body);
  });

  it("treats a row whose blob is gone as a miss", async () => {
    const db = await migratedPglite();
    const blob = fakeBlob();
    const store = createCacheStore(pgliteSql(db), blob.client);
    await store.write({ key: "k2", requestUrl: CDX, status: 200, contentType: null, finalUrl: CDX, body: new Uint8Array([1]) });
    blob.blobs.clear();
    expect(await store.read("k2")).toBeNull();
  });

  it("a failed upload leaves no row behind", async () => {
    const db = await migratedPglite();
    const failing: BlobClient = { ...fakeBlob().client, put: async () => { throw new Error("blob down"); } };
    const store = createCacheStore(pgliteSql(db), failing);
    await expect(store.write({ key: "k3", requestUrl: CDX, status: 200, contentType: null, finalUrl: CDX, body: new Uint8Array([1]) })).rejects.toThrow("blob down");
    expect((await db.query("select 1 from wayback_cache")).rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// getCaptures
// ---------------------------------------------------------------------------

describe("getCaptures", () => {
  const HEADER = ["timestamp", "original", "statuscode", "mimetype", "digest"];
  const rows = (stamps: string[]) => JSON.stringify([HEADER, ...stamps.map((s) => [s, "http://example.com/a", "200", "text/html", `D${s}`])]);
  const params = (url: string) => new URL(url).searchParams;
  const yearly = (from: number, n: number) => Array.from({ length: n }, (_, i) => `${from + i}0101000000`);

  it("returns the parsed main query and its source", async () => {
    const h = harness({ routes: () => new Response(rows(["20040101000000", "20050101000000"])) });
    const r = await getCaptures("http://example.com/", { maxRows: 100 }, h.deps);
    expect(r).toMatchObject({ truncated: false, source: "network" });
    expect(r.captures).toHaveLength(2);
    expect(params(h.calls[0]!.url).get("url")).toBe("example.com");
    expect(params(h.calls[0]!.url).get("limit")).toBe("100");
  });

  it("retries the trailing-slash variant when a non-root path has no captures", async () => {
    const h = harness({
      routes: (url) => (params(url).get("url") === "example.com/a/" ? new Response(rows(["20060101000000"])) : new Response(JSON.stringify([HEADER]))),
    });
    const r = await getCaptures("http://example.com/a", { maxRows: 100 }, h.deps);
    expect(r.captures.map((c) => c.timestamp)).toEqual(["20060101000000"]);
    expect(h.calls.map((c) => params(c.url).get("url"))).toEqual(["example.com/a", "example.com/a/"]);
  });

  it("does not try the slash variant for the root path", async () => {
    const h = harness({ routes: () => new Response(JSON.stringify([HEADER])) });
    const r = await getCaptures("http://example.com/", { maxRows: 100 }, h.deps);
    expect(r.captures).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  it("fetches the latest 50 rows when the cap is hit, merges them, and flags truncation", async () => {
    const h = harness({
      routes: (url) => (params(url).get("limit") === "-50" ? new Response(rows(["20240101000000", "20250101000000"])) : new Response(rows(yearly(1996, 5)))),
    });
    const r = await getCaptures("http://example.com/", { maxRows: 5 }, h.deps);
    expect(r.truncated).toBe(true);
    expect(r.captures.map((c) => c.timestamp.slice(0, 4))).toEqual(["1996", "1997", "1998", "1999", "2000", "2024", "2025"]);
    expect(h.calls.map((c) => params(c.url).get("limit"))).toEqual(["5", "-50"]);
  });

  it("skips the extra query when it doesn't fit the deadline but keeps the truncation flag", async () => {
    const h = harness({ routes: () => new Response(rows(yearly(1996, 5))) });
    let calls = 0;
    const deadline = { signal: new AbortController().signal, remaining: () => 1_000_000, canFit: () => calls++ === 0, expired: () => false, dispose() {} };
    const r = await getCaptures("http://example.com/", { maxRows: 5, deadline }, h.deps);
    expect(r.truncated).toBe(true);
    expect(h.calls).toHaveLength(1);
  });

  it("keeps the first batch when the extra query fails", async () => {
    const h = harness({
      routes: (url) => (params(url).get("limit") === "-50" ? new Response("", { status: 503 }) : new Response(rows(yearly(1996, 5)))),
    });
    const r = await getCaptures("http://example.com/", { maxRows: 5, maxAttempts: 1 }, h.deps);
    expect(r.truncated).toBe(true);
    expect(r.captures).toHaveLength(5);
  });

  it("treats a 403 (excluded site) and a 404 as no captures", async () => {
    for (const status of [403, 404]) {
      const h = harness({ routes: () => new Response("Blocked", { status }) });
      expect((await getCaptures("http://example.com/", { maxRows: 100 }, h.deps)).captures).toEqual([]);
    }
  });

  it("passes the Archive being down through as ArchiveUnavailableError", async () => {
    const h = harness({ routes: () => new Response("", { status: 503 }) });
    await expect(getCaptures("http://example.com/", { maxRows: 100, maxAttempts: 2 }, h.deps)).rejects.toBeInstanceOf(ArchiveUnavailableError);
  });

  it("reports a stale source when the main query came from stale cache", async () => {
    const url = cdxQueryUrl("http://example.com/", { limit: 100 });
    const h = harness({ cache: [{ ...entry(url, new Date(0)), body: new TextEncoder().encode(rows(["20040101000000"])) }], routes: () => new Response("", { status: 500 }) });
    const r = await getCaptures("http://example.com/", { maxRows: 100, maxAttempts: 1 }, h.deps);
    expect(r.source).toBe("stale");
    expect(r.captures).toHaveLength(1);
  });
});

describe("getLatestHtmlCaptures", () => {
  it("returns parsed captures newest first, through the same cached client", async () => {
    const HEADER = ["timestamp", "original", "statuscode", "mimetype", "digest"];
    const body = JSON.stringify([HEADER, ["20190609224014", "http://geocities.com/", "200", "text/html", "A"], ["20190613084634", "http://www.geocities.com:80/", "200", "text/html", "B"]]);
    const h = harness({ routes: () => new Response(body) });
    const caps = await getLatestHtmlCaptures("http://geocities.com/", 2, { maxAttempts: 2 }, h.deps);
    expect(caps.map((c) => c.timestamp)).toEqual(["20190613084634", "20190609224014"]);
    expect(h.calls[0]!.url).toContain("fastLatest=true");
    expect(h.scheduled).toHaveLength(1); // cached like any CDX response
  });

  it("returns [] for a 403/404 answer", async () => {
    const h = harness({ routes: () => new Response("Blocked", { status: 403 }) });
    expect(await getLatestHtmlCaptures("http://geocities.com/", 2, {}, h.deps)).toEqual([]);
  });
});

describe("defaults", () => {
  it("a cache outage at the store level is logged by the scheduler, not thrown to the caller", async () => {
    const warn = vi.fn();
    const h = harness({ routes: () => new Response("ok") });
    const store: CacheStore = { read: async () => null, write: async () => { throw new Error("blob down"); } };
    const { runAfterResponse } = await import("@/lib/background");
    const r = await waybackGet(CDX, { ttl: "7d" }, { ...h.deps, cache: store, schedule: (label, task) => runAfterResponse(label, task, { after: () => { throw new Error("no scope"); }, warn }) });
    expect(r.source).toBe("network");
    await new Promise((res) => setTimeout(res, 0));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
