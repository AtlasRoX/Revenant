import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { tokenize, visibleText } from "@/lib/html-text";
import { similarity } from "@/lib/similarity";

const words = fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 40 }).map((w) => w.join(" "));
const text = fc.oneof(words, fc.string());

describe("similarity", () => {
  it("P8: sim(a, a) = 1 whenever a has tokens", () => {
    fc.assert(
      fc.property(text, (a) => {
        if (tokenize(a).length === 0) return;
        expect(similarity(a, a)).toBe(1);
      }),
      { numRuns: 500 },
    );
  });

  it("P8: symmetric and within [0, 1]", () => {
    fc.assert(
      fc.property(text, text, (a, b) => {
        const ab = similarity(a, b);
        expect(ab).toBe(similarity(b, a));
        if (ab !== null) {
          expect(ab).toBeGreaterThanOrEqual(0);
          expect(ab).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("is null only when neither text has tokens", () => {
    expect(similarity("", "")).toBeNull();
    expect(similarity("a an to", "")).toBeNull();
    expect(similarity("garden", "")).toBe(0);
  });

  it("separates a possessed page from the archived original", () => {
    const fixture = (p: string) => visibleText(readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8"));
    const original = fixture("wayback/id-normal.html");
    expect(similarity(original, fixture("live/possessed.html"))).toBeLessThan(0.05);
    const lightlyEdited = original.replace("founded 1998", "founded 1998. new members welcome");
    expect(similarity(original, lightlyEdited)).toBeGreaterThan(0.8);
  });
});
