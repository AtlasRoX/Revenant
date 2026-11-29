import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { LookupAddress } from "node:dns";
import fc from "fast-check";
import { fetch as undiciFetch } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BLOCKED_LOOKUP_CODE,
  createGuardedLookup,
  createSafeAgent,
  mapFetchError,
  safeFetch,
  SafeFetchError,
  type ResolveAll,
  type SafeFetchDeps,
} from "@/lib/safe-fetch";
import { BLOCKED_IPV4_CIDRS, parseIPv4 } from "@/lib/url";

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const resolver =
  (table: Record<string, LookupAddress[]>): ResolveAll =>
  async (host) => {
    const hit = table[host];
    if (!hit) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return hit;
  };

type LookupResult = { err: NodeJS.ErrnoException | null; address: unknown; family?: number };

function runLookup(resolveAll: ResolveAll, host: string, options: { all?: boolean; family?: number } = {}) {
  const lookup = createGuardedLookup(resolveAll);
  return new Promise<LookupResult>((resolve) => {
    lookup(host, options as never, ((err: NodeJS.ErrnoException | null, address: unknown, family?: number) =>
      resolve({ err, address, family })) as never);
  });
}

const v4 = (address: string): LookupAddress => ({ address, family: 4 });
const v6 = (address: string): LookupAddress => ({ address, family: 6 });

type FakeFetch = NonNullable<SafeFetchDeps["fetch"]>;

function response(status: number, body = "", headers: Record<string, string> = {}) {
  const nullBody = [101, 204, 205, 304].includes(status);
  return new Response(nullBody ? null : body, { status, headers }) as unknown as Awaited<ReturnType<FakeFetch>>;
}

function fakeFetch(handler: (url: string, init: { headers: Record<string, string> }) => Awaited<ReturnType<FakeFetch>> | Promise<Awaited<ReturnType<FakeFetch>>>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = vi.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    const headers = ((init as { headers?: Record<string, string> } | undefined)?.headers ?? {});
    calls.push({ url, headers });
    return handler(url, { headers });
  });
  return { fetch: fn as unknown as FakeFetch, calls };
}

const deps = (f: FakeFetch): SafeFetchDeps => ({ fetch: f, userAgent: "Revenant/test", dispatcher: undefined as never });

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (err) {
    return err instanceof SafeFetchError ? err.code : `UNEXPECTED ${String(err)}`;
  }
}

// ---------------------------------------------------------------------------
// guardedLookup
// ---------------------------------------------------------------------------

describe("guardedLookup", () => {
  it("returns a single address and family by default", async () => {
    const r = await runLookup(resolver({ "a.test": [v4("93.184.216.34")] }), "a.test");
    expect(r).toEqual({ err: null, address: "93.184.216.34", family: 4 });
  });

  it("returns every checked address when all: true (happy-eyeballs connect)", async () => {
    const r = await runLookup(resolver({ "a.test": [v4("93.184.216.34"), v6("2606:2800:220:1::1")] }), "a.test", { all: true });
    expect(r.err).toBeNull();
    expect(r.address).toEqual([v4("93.184.216.34"), v6("2606:2800:220:1::1")]);
  });

  it("filters by the requested family", async () => {
    const r = await runLookup(resolver({ "a.test": [v4("93.184.216.34"), v6("2606:2800:220:1::1")] }), "a.test", { family: 6 });
    expect(r).toEqual({ err: null, address: "2606:2800:220:1::1", family: 6 });
  });

  it("rejects a host that resolves to a blocked address", async () => {
    const r = await runLookup(resolver({ "evil.test": [v4("169.254.169.254")] }), "evil.test");
    expect(r.err?.code).toBe(BLOCKED_LOOKUP_CODE);
  });

  it("rejects a host when ANY address is blocked, even if a public one comes first", async () => {
    const r = await runLookup(resolver({ "mixed.test": [v4("93.184.216.34"), v4("10.0.0.5")] }), "mixed.test", { all: true });
    expect(r.err?.code).toBe(BLOCKED_LOOKUP_CODE);
  });

  it("rejects when the blocked address is in a family that wasn't requested", async () => {
    const r = await runLookup(resolver({ "mixed.test": [v4("93.184.216.34"), v6("::1")] }), "mixed.test", { family: 4 });
    expect(r.err?.code).toBe(BLOCKED_LOOKUP_CODE);
  });

  it("reports ENOTFOUND for unknown or empty results", async () => {
    expect((await runLookup(resolver({}), "gone.test")).err?.code).toBe("ENOTFOUND");
    expect((await runLookup(resolver({ "empty.test": [] }), "empty.test")).err?.code).toBe("ENOTFOUND");
  });

  it("P5 (DNS layer): any address in a blocked range is rejected", async () => {
    const blockedV4 = fc.constantFrom(...BLOCKED_IPV4_CIDRS).chain((cidr) => {
      const [addr, bits] = cidr.split("/");
      const base = parseIPv4(addr ?? "")!;
      const size = 2 ** (32 - Number(bits));
      return fc.integer({ min: 0, max: size - 1 }).map((o) => {
        const n = Math.floor(base / size) * size + o;
        return v4([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
      });
    });
    const blockedV6 = fc.constantFrom(v6("::1"), v6("::"), v6("fd12:3456::1"), v6("fe80::abcd"), v6("::ffff:127.0.0.1"), v6("::ffff:a00:1"));
    await fc.assert(
      fc.asyncProperty(fc.oneof(blockedV4, blockedV6), fc.boolean(), async (addr, all) => {
        const r = await runLookup(resolver({ "x.test": [addr] }), "x.test", { all });
        expect(r.err?.code).toBe(BLOCKED_LOOKUP_CODE);
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// safeFetch with a fake fetch
// ---------------------------------------------------------------------------

describe("safeFetch", () => {
  it("returns status, final URL and body, and sends only safe headers", async () => {
    const f = fakeFetch(() => response(200, "<p>hi</p>", { "content-type": "text/html" }));
    const res = await safeFetch("http://example.com/page", {}, deps(f.fetch));
    expect(res.status).toBe(200);
    expect(res.finalUrl).toBe("http://example.com/page");
    expect(new TextDecoder().decode(res.body)).toBe("<p>hi</p>");
    const headers = Object.keys(f.calls[0]!.headers).map((h) => h.toLowerCase());
    expect(headers).toContain("user-agent");
    expect(headers).not.toContain("cookie");
    expect(headers).not.toContain("authorization");
    expect(f.calls[0]!.headers["user-agent"]).toBe("Revenant/test");
  });

  it("never calls fetch for a blocked or invalid starting URL", async () => {
    const f = fakeFetch(() => response(200));
    expect(await codeOf(safeFetch("http://127.0.0.1/", {}, deps(f.fetch)))).toBe("BLOCKED_TARGET");
    expect(await codeOf(safeFetch("http://example.com:8080/", {}, deps(f.fetch)))).toBe("BLOCKED_TARGET");
    expect(await codeOf(safeFetch("file:///etc/passwd", {}, deps(f.fetch)))).toBe("INVALID_URL");
    expect(f.calls).toHaveLength(0);
  });

  it("follows relative redirects and re-checks each hop", async () => {
    const f = fakeFetch((url) =>
      url === "http://example.com/old" ? response(301, "", { location: "/new/" }) : response(200, "ok"),
    );
    const res = await safeFetch("http://example.com/old", {}, deps(f.fetch));
    expect(res.finalUrl).toBe("http://example.com/new/");
    expect(f.calls.map((c) => c.url)).toEqual(["http://example.com/old", "http://example.com/new/"]);
  });

  it.each(["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://localhost/", "http://example.com:6379/", "gopher://example.com/"])(
    "rejects a redirect to %s without following it",
    async (target) => {
      const f = fakeFetch(() => response(302, "", { location: target }));
      const code = await codeOf(safeFetch("http://example.com/", {}, deps(f.fetch)));
      expect(["BLOCKED_TARGET", "INVALID_URL"]).toContain(code);
      expect(f.calls).toHaveLength(1);
    },
  );

  it("stops after maxRedirects", async () => {
    let n = 0;
    const f = fakeFetch(() => response(302, "", { location: `/hop${++n}` }));
    expect(await codeOf(safeFetch("http://example.com/", {}, deps(f.fetch)))).toBe("TOO_MANY_REDIRECTS");
    expect(f.calls).toHaveLength(6); // the first request + 5 redirects followed
  });

  it("returns a 3xx without Location as a normal response", async () => {
    const f = fakeFetch(() => response(304));
    expect((await safeFetch("http://example.com/", {}, deps(f.fetch))).status).toBe(304);
  });

  it("rejects bodies over the byte limit, streamed or declared", async () => {
    const big = "x".repeat(2048);
    const streamed = fakeFetch(() => response(200, big));
    expect(await codeOf(safeFetch("http://example.com/", { maxBytes: 1024 }, deps(streamed.fetch)))).toBe("TOO_LARGE");
    const declared = fakeFetch(() => response(200, "small", { "content-length": "999999999" }));
    expect(await codeOf(safeFetch("http://example.com/", {}, deps(declared.fetch)))).toBe("TOO_LARGE");
  });

  it("reports a timeout when the request hangs", async () => {
    const f = fakeFetch(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(new DOMException("aborted", "TimeoutError")), 30)),
    );
    expect(await codeOf(safeFetch("http://example.com/", { timeoutMs: 10 }, deps(f.fetch)))).toBe("TIMEOUT");
  });
});

describe("mapFetchError", () => {
  const failed = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

  it.each([
    [BLOCKED_LOOKUP_CODE, "BLOCKED_TARGET"],
    ["ENOTFOUND", "DNS_FAILURE"],
    ["EAI_AGAIN", "DNS_FAILURE"],
    ["ECONNREFUSED", "CONNECTION_REFUSED"],
    ["ECONNRESET", "CONNECTION_RESET"],
    ["UND_ERR_SOCKET", "CONNECTION_RESET"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "TLS_FAILURE"],
    ["CERT_HAS_EXPIRED", "TLS_FAILURE"],
    ["DEPTH_ZERO_SELF_SIGNED_CERT", "TLS_FAILURE"],
    ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "TLS_FAILURE"],
    ["UND_ERR_CONNECT_TIMEOUT", "TIMEOUT"],
    ["UND_ERR_HEADERS_TIMEOUT", "TIMEOUT"],
    ["UND_ERR_BODY_TIMEOUT", "TIMEOUT"],
    ["SOMETHING_ELSE", "NETWORK_ERROR"],
  ])("maps %s to %s", (cause, expected) => {
    expect(mapFetchError(failed(cause)).code).toBe(expected);
  });

  it("maps nested causes and aborts", () => {
    const nested = new TypeError("fetch failed", { cause: new Error("wrap", { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) }) });
    expect(mapFetchError(nested).code).toBe("CONNECTION_REFUSED");
    expect(mapFetchError(new DOMException("t", "TimeoutError")).code).toBe("TIMEOUT");
    const controller = new AbortController();
    controller.abort();
    expect(mapFetchError(new Error("anything"), controller.signal).code).toBe("TIMEOUT");
  });
});

// ---------------------------------------------------------------------------
// Loopback SSRF test: real sockets, no external network (task 8.5)
// ---------------------------------------------------------------------------

describe("loopback SSRF guard", () => {
  let server: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function startCountingServer() {
    let connections = 0;
    server = createServer((_req, res) => res.end("internal secret"));
    server.on("connection", () => connections++);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { port, connections: () => connections };
  }

  const rebinding = resolver({ "public.test": [v4("127.0.0.1")] });

  it("control: an unguarded lookup to the same name does reach the server", async () => {
    const srv = await startCountingServer();
    const permissive = createSafeAgent(((host: string, options: { all?: boolean }, cb: (...a: unknown[]) => void) => {
      void rebinding(host).then((addrs) => (options.all ? cb(null, addrs) : cb(null, addrs[0]!.address, 4)));
    }) as never);
    const res = await undiciFetch(`http://public.test:${srv.port}/`, { dispatcher: permissive });
    expect(await res.text()).toBe("internal secret");
    expect(srv.connections()).toBe(1);
    await permissive.close();
  });

  it("the guarded agent refuses public.test → 127.0.0.1 and the server sees zero connections", async () => {
    const srv = await startCountingServer();
    const agent = createSafeAgent(createGuardedLookup(rebinding));
    const err = await undiciFetch(`http://public.test:${srv.port}/`, { dispatcher: agent }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(mapFetchError(err).code).toBe("BLOCKED_TARGET");
    expect(srv.connections()).toBe(0);
    await agent.close();
  });

  it("safeFetch end to end: BLOCKED_TARGET, and nothing reaches the server", async () => {
    const srv = await startCountingServer();
    const agent = createSafeAgent(createGuardedLookup(rebinding));
    expect(await codeOf(safeFetch("http://public.test/", {}, { dispatcher: agent, userAgent: "Revenant/test" }))).toBe("BLOCKED_TARGET");
    expect(srv.connections()).toBe(0);
    await agent.close();
  });
});
