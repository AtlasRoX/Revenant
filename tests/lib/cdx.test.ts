import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeLifespan, isWaybackTimestamp, mergeCaptures, parseCdx, parseCdxBody, tsToIso, type Capture } from "@/lib/cdx";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/wayback/${name}`, import.meta.url), "utf8"));

const cap = (timestamp: string, mimetype = "text/html", digest = timestamp): Capture => ({
  timestamp,
  original: "http://example.com/",
  statuscode: "200",
  mimetype,
  digest,
});

describe("parseCdx", () => {
  it("maps columns through the header row", () => {
    const rows = parseCdx(fixture("cdx-gap-years.json"));
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({
      timestamp: "20040312101530",
      original: "http://www.example-dead-site.com:80/",
      statuscode: "200",
      mimetype: "text/html",
      digest: "2S4Q3JY6XKQZ5D3HN3T4WOC5BWBB4TLV",
    });
  });

  it("follows the header when columns are reordered", () => {
    const rows = parseCdx(fixture("cdx-reordered.json"));
    expect(rows.map((r) => [r.timestamp, r.digest])).toEqual([
      ["19990505050505", "ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"],
      ["20011010101010", "YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY"],
    ]);
  });

  it("skips malformed rows and keeps the valid ones", () => {
    const rows = parseCdx(fixture("cdx-malformed.json"));
    expect(rows.map((r) => r.timestamp)).toEqual(["20060101000000", "20060404000000"]);
  });

  it("treats empty, header-only and non-CDX input as no captures", () => {
    expect(parseCdx(fixture("cdx-header-only.json"))).toEqual([]);
    expect(parseCdx([])).toEqual([]);
    expect(parseCdx({})).toEqual([]);
    expect(parseCdx([["timestamp", "original"]])).toEqual([]); // missing required columns
    expect(parseCdx(null)).toEqual([]);
  });

  it("parseCdxBody handles empty and invalid JSON", () => {
    expect(parseCdxBody(new Uint8Array())).toEqual([]);
    expect(parseCdxBody(new TextEncoder().encode("<html>error</html>"))).toEqual([]);
    expect(parseCdxBody(new TextEncoder().encode(JSON.stringify(fixture("cdx-gap-years.json"))))).toHaveLength(6);
  });
});

describe("timestamps", () => {
  it("converts to ISO 8601 UTC", () => {
    expect(tsToIso("20080615120000")).toBe("2008-06-15T12:00:00Z");
  });

  it.each(["2008", "20081315000000", "20080230000000", "20080615250000", "2008061512000a"])("rejects %s", (ts) => {
    expect(isWaybackTimestamp(ts)).toBe(false);
    expect(() => tsToIso(ts)).toThrow(RangeError);
  });

  it("accepts leap days", () => {
    expect(isWaybackTimestamp("20040229000000")).toBe(true);
    expect(isWaybackTimestamp("20050229000000")).toBe(false);
  });
});

describe("computeLifespan", () => {
  it("computes born, prime, gap-filled counts and HTML candidates from the fixture", () => {
    const life = computeLifespan(parseCdx(fixture("cdx-gap-years.json")));
    expect(life.born).toBe("20040312101530");
    expect(life.countsByYear).toEqual({ "2004": 1, "2005": 3, "2006": 0, "2007": 0, "2008": 2 });
    expect(life.prime).toBe(2005);
    expect(life.total).toBe(6);
    // text/plain is not a candidate; newest first
    expect(life.latestHtml.map((c) => c.timestamp)).toEqual(["20080415000000", "20051130120000", "20050611194512", "20050102083000", "20040312101530"]);
  });

  it("returns nulls for no captures", () => {
    expect(computeLifespan([])).toEqual({ born: null, latestHtml: [], countsByYear: {}, prime: null, total: 0 });
  });

  it("gives a prime tie to the earliest year", () => {
    const life = computeLifespan([cap("20100101000000"), cap("20100601000000"), cap("20120101000000"), cap("20120601000000")]);
    expect(life.prime).toBe(2010);
  });

  it("does not depend on input order", () => {
    const life = computeLifespan([cap("20120101000000"), cap("19990101000000")]);
    expect(life.born).toBe("19990101000000");
    expect(Object.keys(life.countsByYear)).toHaveLength(14);
  });

  it("accepts XHTML and mimetypes with parameters as HTML", () => {
    const life = computeLifespan([cap("20010101000000", "application/xhtml+xml"), cap("20020101000000", "text/html; charset=utf-8"), cap("20030101000000", "image/png")]);
    expect(life.latestHtml.map((c) => c.timestamp)).toEqual(["20020101000000", "20010101000000"]);
  });
});

describe("mergeCaptures", () => {
  it("dedupes by timestamp and digest and sorts oldest first", () => {
    const merged = mergeCaptures([cap("20020101000000"), cap("20010101000000")], [cap("20020101000000"), cap("20030101000000")]);
    expect(merged.map((c) => c.timestamp)).toEqual(["20010101000000", "20020101000000", "20030101000000"]);
  });
});
