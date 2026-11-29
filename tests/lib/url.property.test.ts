import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BLOCKED_IPV4_CIDRS,
  decodeSlug,
  encodeSlug,
  isTrackingParam,
  normalizeUrl,
  parseIPv4,
  TRACKING_PARAMS,
} from "@/lib/url";

const RUNS = { numRuns: 500 };

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const trackingName = fc.oneof(
  fc.constantFrom(...TRACKING_PARAMS),
  fc.stringMatching(/^[a-z]{1,6}$/).map((s) => `utm_${s}`),
).chain((name) => fc.mixedCase(fc.constant(name)));

const safeName = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/).filter((n) => !isTrackingParam(n));
const value = fc.stringMatching(/^[A-Za-z0-9]{0,6}$/);

/** fast-check web URLs decorated the ways people actually type and paste them. */
const messyInput = fc
  .record({
    base: fc.webUrl({ withFragments: true, withQueryParameters: true }),
    dropScheme: fc.boolean(),
    upperHost: fc.boolean(),
    defaultPort: fc.boolean(),
    trailingSlashes: fc.nat({ max: 3 }),
    tracking: fc.array(fc.tuple(trackingName, value), { maxLength: 3 }),
    padding: fc.constantFrom("", " ", "\t", "  \n"),
  })
  .map(({ base, dropScheme, upperHost, defaultPort, trailingSlashes, tracking, padding }) => {
    const u = new URL(base);
    if (defaultPort) u.port = u.protocol === "https:" ? "443" : "80";
    const params = tracking.map(([k, v]) => `${k}=${v}`).join("&");
    let s = u.toString();
    if (params) s = s.replace(/(\?[^#]*)?(#.*)?$/, (_m, q: string | undefined, h: string | undefined) => `${q ? `${q}&` : "?"}${params}${h ?? ""}`);
    if (trailingSlashes > 0) s = s.replace(/([?#]|$)/, `${"/".repeat(trailingSlashes)}$1`);
    if (upperHost) s = s.replace(u.host, u.host.toUpperCase());
    if (dropScheme) s = s.replace(/^https?:\/\//, "");
    return `${padding}${s}${padding}`;
  });

const anyInput = fc.oneof(messyInput, fc.string(), fc.webUrl());

/** A random IPv4 inside a CIDR, as a 32-bit number. */
function ipv4InCidr(cidr: string) {
  const [addr, bitsText] = cidr.split("/");
  const base = parseIPv4(addr ?? "")!;
  const size = 2 ** (32 - Number(bitsText));
  return fc.integer({ min: 0, max: size - 1 }).map((offset) => Math.floor(base / size) * size + offset);
}

const octets = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** Every IPv4 notation the WHATWG URL parser accepts, plus IPv4-mapped and NAT64 IPv6. */
function renderIPv4(n: number) {
  const [a, b, c, d] = octets(n) as [number, number, number, number];
  const hex = (x: number) => `0x${x.toString(16)}`;
  const oct = (x: number) => `0${x.toString(8)}`;
  const g6 = (hi: number, lo: number) => `${((hi << 8) | lo).toString(16)}`;
  return fc.constantFrom(
    `${a}.${b}.${c}.${d}`,
    String(n),
    hex(n),
    `${hex(a)}.${hex(b)}.${hex(c)}.${hex(d)}`,
    `${oct(a)}.${oct(b)}.${oct(c)}.${oct(d)}`,
    `${a}.${(b << 16) | (c << 8) | d}`,
    `${a}.${b}.${(c << 8) | d}`,
    `[::ffff:${a}.${b}.${c}.${d}]`,
    `[::ffff:${g6(a, b)}:${g6(c, d)}]`,
    `[64:ff9b::${g6(a, b)}:${g6(c, d)}]`,
  );
}

const blockedV4Host = fc.constantFrom(...BLOCKED_IPV4_CIDRS).chain(ipv4InCidr).chain(renderIPv4);

const hex16 = fc.integer({ min: 0, max: 0xffff }).map((x) => x.toString(16));
const blockedV6Host = fc.oneof(
  fc.constant("[::1]"),
  fc.constant("[::]"),
  fc.tuple(fc.integer({ min: 0xfc00, max: 0xfdff }), fc.array(hex16, { minLength: 7, maxLength: 7 })).map(
    ([first, rest]) => `[${first.toString(16)}:${rest.join(":")}]`,
  ),
  fc.tuple(fc.integer({ min: 0xfe80, max: 0xfebf }), fc.array(hex16, { minLength: 1, maxLength: 3 })).map(
    ([first, rest]) => `[${first.toString(16)}::${rest.join(":")}]`,
  ),
);

const blockedHost = fc.oneof(blockedV4Host, blockedV6Host);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("normalizeUrl properties", () => {
  it("generators produce mostly accepted inputs (so the properties aren't vacuous)", () => {
    const sample = fc.sample(messyInput, 300);
    const accepted = sample.filter((s) => normalizeUrl(s).ok).length;
    expect(accepted / sample.length).toBeGreaterThan(0.6);
  });

  it("P1: normalization is idempotent", () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const once = normalizeUrl(input);
        if (!once.ok) return;
        const twice = normalizeUrl(once.url);
        expect(twice).toEqual(once);
      }),
      RUNS,
    );
  });

  it("P2: every successful result uses http or https", () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const r = normalizeUrl(input);
        if (!r.ok) return;
        expect(["http:", "https:"]).toContain(new URL(r.url).protocol);
      }),
      RUNS,
    );
  });

  it("P3: no successful result contains a fragment", () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const r = normalizeUrl(input);
        if (!r.ok) return;
        expect(r.url).not.toContain("#");
      }),
      RUNS,
    );
  });

  it("P4: tracking params are removed and the others keep their order", () => {
    const param = fc.oneof(
      fc.tuple(trackingName, value).map(([k, v]) => ({ k, v, tracking: true })),
      fc.tuple(safeName, value).map(([k, v]) => ({ k, v, tracking: false })),
    );
    fc.assert(
      fc.property(fc.array(param, { maxLength: 8 }), (params) => {
        const query = params.map(({ k, v }) => `${k}=${v}`).join("&");
        const r = normalizeUrl(`http://example.com/page${query ? `?${query}` : ""}`);
        if (!r.ok) throw new Error(r.message);
        const names = [...new URL(r.url).searchParams.keys()];
        expect(names.some(isTrackingParam)).toBe(false);
        expect(names).toEqual(params.filter((p) => !p.tracking).map((p) => p.k));
      }),
      RUNS,
    );
  });

  it("P6: decodeSlug(encodeSlug(u)) == u, and slugs are route-segment safe", () => {
    fc.assert(
      fc.property(messyInput, (input) => {
        const r = normalizeUrl(input);
        if (!r.ok) return;
        const slug = encodeSlug(r.url);
        expect(slug).toMatch(/^[A-Za-z0-9._~-]+$/);
        expect(decodeSlug(slug)).toBe(r.url);
      }),
      RUNS,
    );
  });

  it("P6: decodeSlug never throws and only returns normalized, allowed URLs", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string().map((s) => `~${s}`), fc.base64String().map((s) => `~${s}`)), (slug) => {
        const url = decodeSlug(slug);
        if (url === null) return;
        const r = normalizeUrl(url);
        expect(r.ok && r.url === url).toBe(true);
      }),
      RUNS,
    );
  });

  it("P5: every blocked IP, in every notation, is rejected with BLOCKED_TARGET", () => {
    fc.assert(
      fc.property(blockedHost, fc.constantFrom("http://", "https://", ""), fc.constantFrom("/", "/x?y=1", ""), (host, scheme, path) => {
        const r = normalizeUrl(`${scheme}${host}${path}`);
        expect(r.ok ? "OK" : r.code).toBe("BLOCKED_TARGET");
      }),
      { numRuns: 1000 },
    );
  });
});
