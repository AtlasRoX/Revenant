import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classify, TOO_MANY_REDIRECTS_STATUS, type LiveObservation } from "@/lib/classify";
import { visibleText } from "@/lib/html-text";
import type { SafeFetchErrorCode } from "@/lib/safe-fetch";

const page = (p: string) => visibleText(readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8"));
const ORIGINAL = page("wayback/id-normal.html");
const T = 0.25;

const res = (over: Partial<Extract<LiveObservation, { kind: "response" }>> = {}): LiveObservation => ({
  kind: "response",
  status: 200,
  finalUrl: "http://example-dead-site.com/",
  contentType: "text/html",
  text: ORIGINAL,
  nameservers: ["ns1.cloudflare.com"],
  ...over,
});
const err = (code: SafeFetchErrorCode): LiveObservation => ({ kind: "error", code });

describe("rule 5.1: no response", () => {
  it.each([
    ["DNS_FAILURE", "buried", "Domain not found"],
    ["CONNECTION_REFUSED", "buried", "Connection refused"],
    ["CONNECTION_RESET", "buried", "Connection reset"],
    ["TLS_FAILURE", "buried", "Secure connection failed"],
    ["TIMEOUT", "buried", "No response within 10 seconds"],
    ["NETWORK_ERROR", "buried", "Couldn't connect"],
    ["BLOCKED_TARGET", "buried", "Resolves to a private address"],
  ] as const)("%s → %s", (code, status, reason) => {
    expect(classify(err(code), ORIGINAL, T)).toEqual({ status, reason, similarity: null });
  });
});

describe("rule 5.2: parked", () => {
  it("by nameserver", () => {
    expect(classify(res({ nameservers: ["ns1.sedoparking.com", "ns2.sedoparking.com"] }), ORIGINAL, T)).toEqual({
      status: "parked",
      reason: "Parked by sedoparking.com",
      similarity: null,
    });
  });

  it("by final-URL host", () => {
    expect(classify(res({ finalUrl: "https://www.hugedomains.com/domain_profile.cfm?d=example" }), ORIGINAL, T).status).toBe("parked");
  });

  it("by visible text", () => {
    const c = classify(res({ text: page("live/parked.html") }), ORIGINAL, T);
    expect(c).toEqual({ status: "parked", reason: "Shows a “domain for sale” page", similarity: null });
  });
});

describe("rules 5.3 and 5.4: dead", () => {
  it.each([
    [404, "HTTP 404"],
    [410, "HTTP 410 (gone)"],
    [500, "HTTP 500"],
    [503, "HTTP 503"],
    [403, "HTTP 403"],
    [401, "HTTP 401"],
    [429, "HTTP 429"],
  ])("HTTP %i → dead (%s)", (status, reason) => {
    expect(classify(res({ status }), ORIGINAL, T)).toEqual({ status: "dead", reason, similarity: null });
  });

  it("too many redirects → dead, whether reported as an error or a synthetic status", () => {
    expect(classify(err("TOO_MANY_REDIRECTS"), ORIGINAL, T)).toMatchObject({ status: "dead", reason: "Too many redirects" });
    expect(classify(res({ status: TOO_MANY_REDIRECTS_STATUS }), ORIGINAL, T)).toMatchObject({ status: "dead", reason: "Too many redirects" });
  });

  it("a redirect to an invalid address → dead", () => {
    expect(classify(err("INVALID_URL"), ORIGINAL, T).status).toBe("dead");
  });
});

describe("rules 5.5 and 5.6: alive or possessed", () => {
  it("alive when the live page matches the archive", () => {
    const c = classify(res(), ORIGINAL, T);
    expect(c.status).toBe("alive");
    expect(c.similarity).toBe(1);
    expect(c.reason).toBe("Online and matches the last archived version (100% similar)");
  });

  it("possessed when the content is very different", () => {
    const c = classify(res({ text: page("live/possessed.html") }), ORIGINAL, T);
    expect(c.status).toBe("possessed");
    expect(c.similarity).toBeLessThan(T);
    expect(c.reason).toMatch(/^Content differs from the last archived version: \d+% similar$/);
  });

  it("uses the threshold as an inclusive lower bound for alive", () => {
    const c = classify(res({ text: "alpha beta" }), "alpha gamma delta", 0.25);
    expect(c.similarity).toBe(0.25);
    expect(c.status).toBe("alive");
  });

  it.each([
    ["no Last Good Snapshot", res(), null, "Online; no archived version to compare with"],
    ["non-HTML response", res({ text: null, contentType: "application/pdf" }), ORIGINAL, "Online (HTTP 200)"],
    ["nothing to tokenise on either side", res({ text: "a an" }), "to be", "Online (HTTP 200)"],
  ])("alive with similarity null for %s", (_label, obs, snapshot, reason) => {
    expect(classify(obs, snapshot, T)).toEqual({ status: "alive", reason, similarity: null });
  });

  it("a page too large to read is still alive", () => {
    expect(classify(err("TOO_LARGE"), ORIGINAL, T).status).toBe("alive");
  });
});

describe("rule order (task 13.3)", () => {
  it("a parked page that returns 404 is Parked, not Dead", () => {
    expect(classify(res({ status: 404, text: page("live/parked.html") }), ORIGINAL, T).status).toBe("parked");
  });

  it("a parked page that returns 200 is Parked, not Possessed", () => {
    expect(classify(res({ text: page("live/parked.html") }), ORIGINAL, T).status).toBe("parked");
  });

  it("parked nameservers win over a 500", () => {
    expect(classify(res({ status: 500, nameservers: ["ns1.bodis.com"] }), ORIGINAL, T).status).toBe("parked");
  });

  it("a private-resolving host is Buried even when a snapshot exists", () => {
    expect(classify(err("BLOCKED_TARGET"), ORIGINAL, T).status).toBe("buried");
  });

  it("a dead page is Dead even when its text matches the archive", () => {
    expect(classify(res({ status: 404 }), ORIGINAL, T).status).toBe("dead");
  });
});
