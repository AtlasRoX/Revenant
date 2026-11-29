import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visibleText } from "@/lib/html-text";
import {
  isParkingHost,
  isParkingNs,
  isParkingText,
  PARKING_HOSTS,
  PARKING_NS_SUFFIXES,
  PARKING_TEXT_MARKERS,
} from "@/lib/parking";

const page = (path: string) => visibleText(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8"));

describe("isParkingNs", () => {
  it.each(PARKING_NS_SUFFIXES)("recognises nameservers under %s", (suffix) => {
    expect(isParkingNs([`ns1.${suffix}`, `ns2.${suffix}.`])).toBe(suffix);
    expect(isParkingNs([suffix.toUpperCase()])).toBe(suffix);
  });

  it("ignores ordinary nameservers and look-alikes", () => {
    expect(isParkingNs(["ns1.cloudflare.com", "ns-123.awsdns-45.org"])).toBeNull();
    expect(isParkingNs(["ns1.notsedoparking.com"])).toBeNull();
    expect(isParkingNs([])).toBeNull();
  });
});

describe("isParkingHost", () => {
  it.each(PARKING_HOSTS)("recognises %s and its subdomains", (host) => {
    expect(isParkingHost(host)).toBe(host);
    expect(isParkingHost(`www.${host}`)).toBe(host);
  });

  it("ignores other hosts", () => {
    expect(isParkingHost("example.com")).toBeNull();
    expect(isParkingHost("sedo.com.evil.net")).toBeNull();
  });
});

describe("isParkingText", () => {
  it.each([
    ["domain for sale", "this premium domain for sale"],
    ["domain name is for sale", "the domain name is for sale"],
    ["domain may be for sale", "the domain example.com may be for sale"],
    ["buy this domain", "buy this domain now"],
    ["this domain is parked", "this domain is parked by a registrar"],
    ["this domain has been parked", "this domain has been parked"],
    ["parked free", "parked free, courtesy of godaddy"],
    ["parked domain", "a parked domain"],
    ["inquire about this domain", "click to inquire about this domain"],
    ["make an offer on this domain", "make an offer on this domain"],
  ])("matches '%s'", (_label, text) => {
    expect(isParkingText(text)).toBe(true);
  });

  it("covers every marker with an example", () => {
    const samples = ["domain for sale", "buy this domain", "this domain is parked", "parked free", "inquire about this domain", "make an offer on this domain"];
    for (const re of PARKING_TEXT_MARKERS) expect(samples.some((s) => re.test(s))).toBe(true);
  });

  it("does not flag normal pages", () => {
    expect(isParkingText(page("wayback/id-normal.html"))).toBe(false);
    expect(isParkingText(page("live/possessed.html"))).toBe(false);
    expect(isParkingText("we sell domain names and web hosting")).toBe(false);
  });

  it("flags the parked fixtures", () => {
    expect(isParkingText(page("live/parked.html"))).toBe(true);
    expect(isParkingText(page("wayback/id-parked.html"))).toBe(true);
  });
});
