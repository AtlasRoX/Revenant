import { describe, expect, it, vi } from "vitest";
import { SafeFetchError, type SafeResponse } from "@/lib/safe-fetch";
import { checkLive, lookupNameservers, registrableDomain } from "@/lib/status";
import { TOO_MANY_REDIRECTS_STATUS } from "@/lib/classify";

const html = (body: string, headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }, status = 200): SafeResponse => ({
  status,
  finalUrl: "http://example.com/",
  headers: new Headers(headers),
  body: new TextEncoder().encode(body),
});

const ns = (list: string[]) => vi.fn(async () => list);

describe("registrableDomain", () => {
  it.each([
    ["www.foo.co.uk", "foo.co.uk"],
    ["foo.co.uk", "foo.co.uk"],
    ["a.b.example.com", "example.com"],
    ["xn--bcher-kva.de", "xn--bcher-kva.de"],
  ])("%s → %s", (host, domain) => {
    expect(registrableDomain(host)).toBe(domain);
  });

  it("returns null for IP literals", () => {
    expect(registrableDomain("8.8.8.8")).toBeNull();
    expect(registrableDomain("[2606:4700::1111]")).toBeNull();
  });
});

describe("lookupNameservers", () => {
  it("queries only the registrable domain, once", async () => {
    const resolve = ns(["NS1.SEDOPARKING.COM"]);
    expect(await lookupNameservers("www.foo.co.uk", resolve)).toEqual(["ns1.sedoparking.com"]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("foo.co.uk");
  });

  it("returns [] when the resolver fails or the host is an IP", async () => {
    expect(await lookupNameservers("example.com", vi.fn(async () => { throw new Error("ESERVFAIL"); }))).toEqual([]);
    const resolve = ns(["x"]);
    expect(await lookupNameservers("8.8.8.8", resolve)).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("checkLive", () => {
  it("returns status, final URL, visible text and nameservers for an HTML page", async () => {
    const obs = await checkLive("http://example.com/", {
      safeFetch: async () => html("<title>Hi</title><p>Garden <script>x()</script>club</p>"),
      resolveNs: ns(["ns1.cloudflare.com"]),
    });
    expect(obs).toEqual({
      kind: "response",
      status: 200,
      requestedUrl: "http://example.com/",
      finalUrl: "http://example.com/",
      contentType: "text/html; charset=utf-8",
      text: "hi garden club",
      nameservers: ["ns1.cloudflare.com"],
    });
  });

  it("decodes legacy charsets before extracting text", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("<p>caf"), 0xe9, ...new TextEncoder().encode("</p>")]);
    const obs = await checkLive("http://example.com/", {
      safeFetch: async () => ({ ...html(""), headers: new Headers({ "content-type": "text/html; charset=windows-1252" }), body: bytes }),
      resolveNs: ns([]),
    });
    expect(obs.kind === "response" && obs.text).toBe("café");
  });

  it("sets text to null for non-HTML content", async () => {
    const obs = await checkLive("http://example.com/file.pdf", {
      safeFetch: async () => html("%PDF-1.4", { "content-type": "application/pdf" }),
      resolveNs: ns([]),
    });
    expect(obs.kind === "response" && obs.text).toBeNull();
  });

  it("keeps the status for non-2xx pages so classification can see parked 404s", async () => {
    const obs = await checkLive("http://example.com/", { safeFetch: async () => html("Not found", undefined, 404), resolveNs: ns([]) });
    expect(obs.kind === "response" && obs.status).toBe(404);
  });

  it.each(["DNS_FAILURE", "CONNECTION_REFUSED", "CONNECTION_RESET", "TLS_FAILURE", "TIMEOUT", "BLOCKED_TARGET", "TOO_LARGE"] as const)(
    "maps a %s fetch error to an error observation",
    async (code) => {
      const obs = await checkLive("http://example.com/", {
        safeFetch: async () => {
          throw new SafeFetchError(code, "x");
        },
        resolveNs: ns([]),
      });
      expect(obs).toEqual({ kind: "error", code });
    },
  );

  it("turns too many redirects into a synthetic 310 response, keeping nameservers", async () => {
    const obs = await checkLive("http://example.com/", {
      safeFetch: async () => {
        throw new SafeFetchError("TOO_MANY_REDIRECTS", "loop");
      },
      resolveNs: ns(["ns1.bodis.com"]),
    });
    expect(obs).toEqual({ kind: "response", status: TOO_MANY_REDIRECTS_STATUS, requestedUrl: "http://example.com/", finalUrl: "http://example.com/", contentType: null, text: null, nameservers: ["ns1.bodis.com"] });
  });

  it("maps unexpected errors to NETWORK_ERROR", async () => {
    const obs = await checkLive("http://example.com/", { safeFetch: async () => { throw new Error("?"); }, resolveNs: ns([]) });
    expect(obs).toEqual({ kind: "error", code: "NETWORK_ERROR" });
  });

  it("runs the page fetch and the nameserver lookup concurrently", async () => {
    const order: string[] = [];
    let releaseFetch!: () => void;
    const fetchDone = new Promise<void>((r) => (releaseFetch = r));
    const pending = checkLive("http://example.com/", {
      safeFetch: async () => {
        order.push("fetch:start");
        await fetchDone;
        return html("<p>x</p>");
      },
      resolveNs: async () => {
        order.push("ns");
        return [];
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["fetch:start", "ns"]); // ns ran while the fetch was still pending
    releaseFetch();
    await pending;
  });
});
