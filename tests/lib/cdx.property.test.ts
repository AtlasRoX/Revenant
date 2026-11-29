import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeLifespan, parseCdx, type Capture } from "@/lib/cdx";

const timestamp = fc
  .date({ min: new Date("1996-01-01T00:00:00Z"), max: new Date("2026-11-29T23:59:59Z"), noInvalidDate: true })
  .map((d) => d.toISOString().replace(/[-:T]/g, "").slice(0, 14));

const capture: fc.Arbitrary<Capture> = fc.record({
  timestamp,
  original: fc.constant("http://example.com/"),
  statuscode: fc.constant("200"),
  mimetype: fc.constantFrom("text/html", "application/xhtml+xml", "image/png", "text/plain"),
  digest: fc.stringMatching(/^[A-Z2-7]{32}$/),
});

describe("life span properties", () => {
  it("P7: born ≤ every capture (and the last good one), prime in range, counts complete and summing", () => {
    fc.assert(
      fc.property(fc.array(capture, { minLength: 1, maxLength: 60 }), (captures) => {
        const life = computeLifespan(captures);
        const stamps = captures.map((c) => c.timestamp).sort();
        const firstYear = Number(stamps[0]!.slice(0, 4));
        const lastYear = Number(stamps.at(-1)!.slice(0, 4));

        expect(life.born).toBe(stamps[0]);
        for (const c of captures) expect(life.born! <= c.timestamp).toBe(true);
        if (life.latestHtml[0]) expect(life.born! <= life.latestHtml[0].timestamp).toBe(true);

        expect(life.prime).not.toBeNull();
        expect(life.prime!).toBeGreaterThanOrEqual(firstYear);
        expect(life.prime!).toBeLessThanOrEqual(lastYear);
        const max = Math.max(...Object.values(life.countsByYear));
        expect(life.countsByYear[String(life.prime)]).toBe(max);

        const years = Object.keys(life.countsByYear).map(Number);
        expect(years).toEqual(Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i));
        expect(Object.values(life.countsByYear).reduce((a, b) => a + b, 0)).toBe(captures.length);

        for (let i = 1; i < life.latestHtml.length; i++) {
          expect(life.latestHtml[i - 1]!.timestamp >= life.latestHtml[i]!.timestamp).toBe(true);
        }
      }),
      { numRuns: 400 },
    );
  });
});

describe("parser properties", () => {
  it("P9: parseCdx never throws on arbitrary JSON and returns only 14-digit timestamps", () => {
    const header = fc.constant(["timestamp", "original", "statuscode", "mimetype", "digest"]);
    const looseRow = fc.array(fc.oneof(fc.string(), timestamp, fc.integer(), fc.constant(null)), { maxLength: 6 });
    const cdxLike = fc.tuple(header, fc.array(fc.oneof(looseRow, fc.jsonValue()), { maxLength: 20 })).map(([h, rows]) => [h, ...rows]);
    fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), cdxLike), (json) => {
        const rows = parseCdx(json);
        for (const r of rows) expect(r.timestamp).toMatch(/^\d{14}$/);
      }),
      { numRuns: 1000 },
    );
  });
});
