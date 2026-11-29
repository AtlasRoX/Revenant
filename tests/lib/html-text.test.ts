import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeBody, tokenize, visibleText } from "@/lib/html-text";

const fixture = (path: string) => readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8");

describe("decodeBody", () => {
  const cafe1252 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in windows-1252

  it("uses the Content-Type charset", () => {
    expect(decodeBody(cafe1252, "text/html; charset=windows-1252")).toBe("café");
    expect(decodeBody(cafe1252, 'text/html; charset="ISO-8859-1"')).toBe("café");
  });

  it("falls back to <meta charset> in the first 1024 bytes", () => {
    const head = new TextEncoder().encode('<meta charset="windows-1252"><p>');
    const bytes = new Uint8Array([...head, ...cafe1252]);
    expect(decodeBody(bytes, "text/html")).toContain("café");
  });

  it("reads the http-equiv form", () => {
    const head = new TextEncoder().encode('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=windows-1252">');
    expect(decodeBody(new Uint8Array([...head, ...cafe1252]), null)).toContain("café");
  });

  it("defaults to UTF-8 and survives unknown labels", () => {
    const utf8 = new TextEncoder().encode("café");
    expect(decodeBody(utf8, null)).toBe("café");
    expect(decodeBody(utf8, "text/html; charset=x-made-up")).toBe("café");
  });
});

describe("visibleText", () => {
  it("drops scripts, styles, noscript and head content but keeps the title", () => {
    const text = visibleText(fixture("live/parked.html"));
    expect(text).toContain("example-dead-site.com");
    expect(text).toContain("may be for sale");
    expect(text).not.toContain("window.park");
    expect(text).not.toContain("font-family");
    expect(text).not.toContain("enable javascript");
  });

  it("keeps words in adjacent blocks apart and lowercases", () => {
    expect(visibleText("<p>Hello</p><p>World</p>")).toBe("hello world");
  });

  it("handles 1990s uppercase markup", () => {
    const text = visibleText(fixture("wayback/id-normal.html"));
    expect(text.startsWith("example dead site - home of the midnight garden club")).toBe(true);
    expect(text).not.toContain("var hits");
  });

  it("handles fragments and empty input", () => {
    expect(visibleText("just text")).toBe("just text");
    expect(visibleText("")).toBe("");
  });
});

describe("tokenize", () => {
  it("keeps tokens of 3+ characters, drops stopwords, splits on punctuation", () => {
    expect(tokenize("The Midnight-Garden club, est. 1998! We are 4 friends.")).toEqual(["midnight", "garden", "club", "est", "1998", "friends"]);
  });

  it("is Unicode-aware", () => {
    expect(tokenize("Café Ünïcode 東京タワー")).toEqual(["café", "ünïcode", "東京タワー"]);
  });
});
