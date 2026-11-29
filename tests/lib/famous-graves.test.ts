import { describe, expect, it } from "vitest";
import { FAMOUS_GRAVES } from "@/lib/famous-graves";
import { decodeSlug, encodeSlug, normalizeUrl } from "@/lib/url";

describe("famous graves", () => {
  it("has the six requested sites, each once", () => {
    expect(FAMOUS_GRAVES.map((g) => g.address)).toEqual([
      "reader.google.com",
      "geocities.com",
      "plus.google.com",
      "megaupload.com",
      "path.com",
      "altavista.com",
    ]);
  });

  it.each(FAMOUS_GRAVES.map((g) => [g.name, g] as const))("%s normalizes and its slug decodes back", (_name, g) => {
    const r = normalizeUrl(g.address);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const slug = encodeSlug(r.url);
    expect(decodeSlug(slug)).toBe(r.url);
    expect(slug).toBe(g.address); // plain http root URLs get the readable slug
  });

  it("has sane years and a short epitaph", () => {
    for (const g of FAMOUS_GRAVES) {
      expect(g.born).toBeGreaterThanOrEqual(1990);
      expect(g.died).toBeGreaterThan(g.born);
      expect(g.died).toBeLessThanOrEqual(2026);
      expect(g.epitaph.length).toBeGreaterThan(10);
      expect(g.epitaph.length).toBeLessThanOrEqual(60);
    }
  });
});
