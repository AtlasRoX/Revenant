import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Capture } from "@/lib/cdx";
import type { LiveObservation } from "@/lib/classify";
import { createDeadline, type Deadline } from "@/lib/deadline";
import { visibleText } from "@/lib/html-text";
import { lookup, LAST_GOOD_MAX_CHECKS, type LookupDeps } from "@/lib/lookup";
import { ArchiveUnavailableError, RetryLaterError, type CaptureHistory, type WaybackResponse } from "@/lib/wayback";

const read = (p: string) => readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8");
const NORMAL = read("wayback/id-normal.html");
const PARKED = read("wayback/id-parked.html");
const URL_ = "http://example-dead-site.com/";
const CONFIG = { lookupDeadlineMs: 20_000, possessedThreshold: 0.25, cdxMaxRows: 10_000 };

const cap = (timestamp: string, mimetype = "text/html"): Capture => ({
  timestamp,
  original: "http://www.example-dead-site.com:80/",
  statuscode: "200",
  mimetype,
  digest: `D${timestamp}`,
});

const CAPTURES = [cap("20040312101530"), cap("20050102083000"), cap("20050611194512"), cap("20080415000000"), cap("20091201000000")];

const liveDead: LiveObservation = { kind: "error", code: "DNS_FAILURE" };
const raw = (html: string, status = 200): WaybackResponse => ({
  status,
  finalUrl: "https://web.archive.org/web/x",
  contentType: "text/html",
  body: new TextEncoder().encode(html),
  source: "network",
});

function deps(over: Partial<LookupDeps> & { history?: CaptureHistory | Error; rawFor?: (ts: string) => WaybackResponse | Error } = {}): LookupDeps & { rawCalls: string[] } {
  const rawCalls: string[] = [];
  const history = over.history ?? { captures: CAPTURES, truncated: false, source: "network" as const };
  return {
    config: CONFIG,
    checkLive: async () => liveDead,
    getLatestHtmlCaptures: async () => [], // no prefetch unless a test opts in
    getCaptures: async () => {
      if (history instanceof Error) throw history;
      return history;
    },
    getRawCapture: async (ts) => {
      rawCalls.push(ts);
      const r = over.rawFor ? over.rawFor(ts) : raw(NORMAL);
      if (r instanceof Error) throw r;
      return r;
    },
    ...over,
    rawCalls,
  };
}

describe("lookup: full result", () => {
  it("returns the whole tombstone", async () => {
    const d = deps();
    const r = await lookup(URL_, d);
    expect(r).toEqual({
      normalizedUrl: URL_,
      slug: "example-dead-site.com",
      status: "buried",
      statusReason: "Domain not found",
      similarity: null,
      born: "2004-03-12T10:15:30Z",
      died: "2009-12-01T00:00:00Z",
      prime: 2005,
      captureCountsByYear: { "2004": 1, "2005": 2, "2006": 0, "2007": 0, "2008": 1, "2009": 1 },
      countsTruncated: false,
      bestSnapshotTs: "20091201000000",
      archive: "ok",
    });
    expect(d.rawCalls).toEqual(["20091201000000"]);
  });

  it("compares a live 200 page with the Last Good Snapshot", async () => {
    const alive = await lookup(URL_, deps({ checkLive: async () => ({ kind: "response", status: 200, requestedUrl: URL_, finalUrl: URL_, contentType: "text/html", text: visibleText(NORMAL), nameservers: [] }) }));
    expect(alive).toMatchObject({ status: "alive", similarity: 1 });
    const possessed = await lookup(URL_, deps({ checkLive: async () => ({ kind: "response", status: 200, requestedUrl: URL_, finalUrl: URL_, contentType: "text/html", text: visibleText(read("live/possessed.html")), nameservers: [] }) }));
    expect(possessed.status).toBe("possessed");
  });

  it("sets countsTruncated from the capture history", async () => {
    expect((await lookup(URL_, deps({ history: { captures: CAPTURES, truncated: true, source: "network" } }))).countsTruncated).toBe(true);
  });
});

describe("lookup: archive state (9.4, 9.5)", () => {
  it("ok with no captures: null history, live status present", async () => {
    const r = await lookup(URL_, deps({ history: { captures: [], truncated: false, source: "network" } }));
    expect(r).toMatchObject({ archive: "ok", born: null, died: null, prime: null, bestSnapshotTs: null, captureCountsByYear: {}, status: "buried" });
  });

  it("stale when the history came from stale cache", async () => {
    const r = await lookup(URL_, deps({ history: { captures: CAPTURES, truncated: false, source: "stale" } }));
    expect(r.archive).toBe("stale");
    expect(r.born).not.toBeNull();
  });

  it.each([new ArchiveUnavailableError("down"), new RetryLaterError(60_000)])("unavailable when the Archive is down (%s)", async (error) => {
    const d = deps({ history: error });
    const r = await lookup(URL_, d);
    expect(r).toMatchObject({ archive: "unavailable", born: null, died: null, prime: null, bestSnapshotTs: null, captureCountsByYear: {}, countsTruncated: false });
    expect(r.status).toBe("buried");
    expect(d.rawCalls).toEqual([]);
  });

  it("rethrows errors that aren't about the Archive", async () => {
    await expect(lookup(URL_, deps({ history: new TypeError("bug") }))).rejects.toThrow("bug");
  });

  it("still returns a status if the live check itself rejects", async () => {
    const r = await lookup(URL_, deps({ checkLive: async () => { throw new Error("?"); } }));
    expect(r.status).toBe("buried");
  });
});

describe("lookup: Last Good Snapshot (7.2, 7.3)", () => {
  it("steps back past a parked capture", async () => {
    const d = deps({ rawFor: (ts) => raw(ts === "20091201000000" ? PARKED : NORMAL) });
    const r = await lookup(URL_, d);
    expect(r.bestSnapshotTs).toBe("20080415000000");
    expect(r.died).toBe("2008-04-15T00:00:00Z");
    expect(d.rawCalls).toEqual(["20091201000000", "20080415000000"]);
  });

  it(`checks at most ${LAST_GOOD_MAX_CHECKS} captures, then falls back to the latest`, async () => {
    const d = deps({ rawFor: () => raw(PARKED) });
    const r = await lookup(URL_, d);
    expect(d.rawCalls).toHaveLength(LAST_GOOD_MAX_CHECKS);
    expect(r.bestSnapshotTs).toBe("20091201000000");
    expect(r.similarity).toBeNull();
  });

  it("accepts a capture unverified when its fetch fails", async () => {
    const d = deps({ rawFor: () => new ArchiveUnavailableError("down") });
    const r = await lookup(URL_, d);
    expect(r.bestSnapshotTs).toBe("20091201000000");
    expect(d.rawCalls).toHaveLength(1);
  });

  it("accepts a capture unverified when the raw capture is missing (404)", async () => {
    const r = await lookup(URL_, deps({ rawFor: () => raw("", 404) }));
    expect(r.bestSnapshotTs).toBe("20091201000000");
  });

  it("ignores non-HTML captures as candidates, but still dates a URL that has only those", async () => {
    const pdfOnly = { captures: [cap("20030101000000", "application/pdf"), cap("20060101000000", "application/pdf")], truncated: false, source: "network" as const };
    const r = await lookup("http://example-dead-site.com/file.pdf", deps({ history: pdfOnly, rawFor: () => raw("%PDF") }));
    expect(r.died).toBe("2006-01-01T00:00:00Z");
    expect(r.born).toBe("2003-01-01T00:00:00Z");
  });
});

describe("lookup: Last Good Snapshot prefetch", () => {
  const newestFirst = [...CAPTURES].reverse();

  it("starts the snapshot fetch before the full CDX query finishes, and reuses it", async () => {
    const order: string[] = [];
    let releaseCdx!: () => void;
    const cdxGate = new Promise<void>((r) => (releaseCdx = r));
    const d = deps({
      getLatestHtmlCaptures: async () => {
        order.push("latest");
        return newestFirst;
      },
      getCaptures: async () => {
        order.push("cdx:start");
        await cdxGate;
        order.push("cdx:end");
        return { captures: CAPTURES, truncated: false, source: "network" };
      },
    });
    const wrappedRaw = d.getRawCapture!;
    d.getRawCapture = async (ts, original, opts) => {
      order.push(`raw:${ts}`);
      releaseCdx(); // the raw fetch is under way while CDX is still pending
      return wrappedRaw(ts, original, opts);
    };
    const r = await lookup(URL_, d);
    expect(order.indexOf("raw:20091201000000")).toBeLessThan(order.indexOf("cdx:end"));
    expect(d.rawCalls).toEqual(["20091201000000"]); // fetched once, by the prefetch
    expect(r.bestSnapshotTs).toBe("20091201000000");
  });

  it("falls back to fetching the capture CDX chose when the prefetch picked a different one", async () => {
    const d = deps({ getLatestHtmlCaptures: async () => [cap("20200101000000")] });
    const r = await lookup(URL_, d);
    expect(d.rawCalls).toEqual(["20200101000000", "20091201000000"]);
    expect(r.bestSnapshotTs).toBe("20091201000000");
  });

  it("ignores a failed prefetch query", async () => {
    const d = deps({ getLatestHtmlCaptures: async () => { throw new ArchiveUnavailableError("down"); } });
    const r = await lookup(URL_, d);
    expect(d.rawCalls).toEqual(["20091201000000"]);
    expect(r.bestSnapshotTs).toBe("20091201000000");
  });

  it("steps back normally when the prefetched capture is a parking page", async () => {
    const d = deps({ getLatestHtmlCaptures: async () => newestFirst, rawFor: (ts) => raw(ts === "20091201000000" ? PARKED : NORMAL) });
    const r = await lookup(URL_, d);
    expect(d.rawCalls).toEqual(["20091201000000", "20080415000000"]);
    expect(r.bestSnapshotTs).toBe("20080415000000");
  });

  it("accepts the capture unverified when the prefetched fetch failed", async () => {
    const d = deps({ getLatestHtmlCaptures: async () => newestFirst, rawFor: () => new ArchiveUnavailableError("down") });
    const r = await lookup(URL_, d);
    expect(d.rawCalls).toEqual(["20091201000000"]);
    expect(r).toMatchObject({ bestSnapshotTs: "20091201000000", similarity: null });
  });
});

describe("lookup: deadline (9.6–9.8)", () => {
  function fakeDeadline(ms: number) {
    let t = 0;
    const deadline: Deadline = createDeadline(ms, { now: () => t, setTimer: () => ({ clear() {} }) });
    return { deadline, advance: (by: number) => (t += by) };
  }

  it("returns the live status with unavailable history when the deadline fires mid-CDX", async () => {
    const { deadline, advance } = fakeDeadline(20_000);
    const r = await lookup(URL_, {
      ...deps(),
      deadline,
      getCaptures: async () => {
        advance(20_000);
        throw new ArchiveUnavailableError("deadline");
      },
    });
    expect(r).toMatchObject({ archive: "unavailable", status: "buried", statusReason: "Domain not found" });
  });

  it("skips snapshot checks that no longer fit and uses the latest HTML capture", async () => {
    const { deadline, advance } = fakeDeadline(20_000);
    const d = deps();
    const r = await lookup(URL_, {
      ...d,
      deadline,
      getCaptures: async () => {
        advance(19_000); // only 1 s left: a snapshot fetch (1.5 s) doesn't fit
        return { captures: CAPTURES, truncated: false, source: "network" };
      },
    });
    expect(d.rawCalls).toEqual([]);
    expect(r).toMatchObject({ archive: "ok", bestSnapshotTs: "20091201000000", similarity: null });
  });

  it("passes the deadline and one-retry limit to every Wayback call", async () => {
    const seen: unknown[] = [];
    const d = deps();
    await lookup(URL_, {
      ...d,
      getCaptures: async (_u, opts) => {
        seen.push(opts);
        return { captures: CAPTURES, truncated: false, source: "network" };
      },
      getRawCapture: async (_ts, _o, opts) => {
        seen.push(opts);
        return raw(NORMAL);
      },
    });
    for (const opts of seen) expect(opts).toMatchObject({ maxAttempts: 2, deadline: expect.any(Object) });
    expect(seen[0]).toMatchObject({ maxRows: 10_000 });
  });

  it("disposes its own deadline timer", async () => {
    const clear = vi.spyOn(globalThis, "clearTimeout");
    await lookup(URL_, deps());
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });
});
