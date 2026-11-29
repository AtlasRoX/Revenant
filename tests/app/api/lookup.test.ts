import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { LookupResult } from "@/lib/lookup";
import { handleLookupRequest, type LookupApiDeps } from "@/lib/lookup-api";

const RESULT: LookupResult = {
  normalizedUrl: "http://geocities.com/",
  slug: "geocities.com",
  status: "dead",
  statusReason: "HTTP 404",
  similarity: null,
  born: "1996-10-20T00:00:00Z",
  died: "2009-10-26T00:00:00Z",
  prime: 2001,
  captureCountsByYear: { "1996": 1 },
  countsTruncated: false,
  bestSnapshotTs: "20091026000000",
  archive: "ok",
};

const req = (query: string, headers: Record<string, string> = { "x-forwarded-for": "203.0.113.7" }) =>
  new Request(`http://localhost:3000/api/lookup${query}`, { headers });

function deps(over: LookupApiDeps = {}) {
  const lookup = vi.fn(async () => RESULT);
  const hitRateLimit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0, enforced: true }));
  const logError = vi.fn();
  return { lookup, hitRateLimit, logError, rateLimit: 10, ...over };
}

describe("GET /api/lookup", () => {
  it("200: returns the lookup result for the normalized URL, uncached", async () => {
    const d = deps();
    const res = await handleLookupRequest(req("?url=GeoCities.com/?utm_source=x"), d);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(RESULT);
    expect(d.lookup).toHaveBeenCalledWith("http://geocities.com/");
    expect(d.hitRateLimit).toHaveBeenCalledWith("203.0.113.7", 10);
  });

  it("200 with archive unavailable is still a success", async () => {
    const unavailable = { ...RESULT, archive: "unavailable" as const, born: null, died: null, prime: null, captureCountsByYear: {}, bestSnapshotTs: null };
    const res = await handleLookupRequest(req("?url=geocities.com"), deps({ lookup: async () => unavailable }));
    expect(res.status).toBe(200);
    expect((await res.json()).archive).toBe("unavailable");
  });

  it.each([
    ["", "INVALID_URL"],
    ["?url=", "INVALID_URL"],
    ["?url=%20%20", "INVALID_URL"],
    ["?url=ftp://example.com", "UNSUPPORTED_SCHEME"],
    ["?url=javascript:alert(1)", "UNSUPPORTED_SCHEME"],
    ["?url=http://127.0.0.1/", "BLOCKED_TARGET"],
    ["?url=localhost:3000", "BLOCKED_TARGET"],
    ["?url=http://user:pw@example.com/", "INVALID_URL"],
  ])("400 for %s → %s, without running a lookup", async (query, code) => {
    const d = deps();
    const res = await handleLookupRequest(req(query), d);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe("string");
    expect(d.lookup).not.toHaveBeenCalled();
  });

  it("429 with Retry-After when rate limited, without running a lookup", async () => {
    const d = deps({ hitRateLimit: async () => ({ allowed: false, retryAfterSeconds: 42, enforced: true }) });
    const res = await handleLookupRequest(req("?url=geocities.com"), d);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect((await res.json()).error).toEqual({ code: "RATE_LIMITED", message: "Too many lookups. Try again in 42 seconds." });
    expect(d.lookup).not.toHaveBeenCalled();
  });

  it("500 with a generic message; the internal error is logged, not echoed", async () => {
    const d = deps({ lookup: async () => { throw new Error("connection string postgresql://secret@host leaked?"); } });
    const res = await handleLookupRequest(req("?url=geocities.com"), d);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("postgresql");
    expect(JSON.parse(text).error.code).toBe("INTERNAL");
    expect(d.logError).toHaveBeenCalledTimes(1);
  });

  it("a rate limiter crash is a 500, not a bypass", async () => {
    const res = await handleLookupRequest(req("?url=geocities.com"), deps({ hitRateLimit: async () => { throw new Error("x"); } }));
    expect(res.status).toBe(500);
  });

  it("uses x-real-ip when x-forwarded-for is absent", async () => {
    const d = deps();
    await handleLookupRequest(req("?url=geocities.com", { "x-real-ip": "198.51.100.2" }), d);
    expect(d.hitRateLimit).toHaveBeenCalledWith("198.51.100.2", 10);
  });
});

describe("app/api/lookup/route.ts", () => {
  it("exports only Next.js route fields and no Cache-Components-incompatible config", () => {
    const source = readFileSync(new URL("../../../app/api/lookup/route.ts", import.meta.url), "utf8");
    const exported = [...source.matchAll(/export\s+(?:async\s+)?(?:const|function)\s+(\w+)/g)].map((m) => m[1]);
    expect(exported.sort()).toEqual(["GET", "maxDuration"]);
    expect(source).not.toMatch(/export\s+const\s+(runtime|dynamic)\b/);
  });
});
