import { describe, expect, it } from "vitest";
import {
  checkFetchTarget,
  decodeSlug,
  encodeSlug,
  isBlockedHost,
  isBlockedIp,
  normalizeUrl,
  parseIPv6,
  type NormalizeResult,
} from "@/lib/url";

const ok = (r: NormalizeResult) => {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r.url;
};
const code = (r: NormalizeResult) => (r.ok ? "OK" : r.code);

describe("normalizeUrl: normalization rules (Requirement 1)", () => {
  it.each([
    // 1.1 trim, 1.2 default scheme, 1.7 empty path
    ["  example.com  ", "http://example.com/"],
    // 1.3 lowercase scheme and host
    ["HTTPS://Example.COM/Path", "https://example.com/Path"],
    // 1.3 IDN → punycode
    ["http://bücher.de", "http://xn--bcher-kva.de/"],
    // 1.3 trailing dot(s) removed
    ["http://example.com./a", "http://example.com/a"],
    ["http://example.com../", "http://example.com/"],
    // 1.4 default ports removed
    ["http://example.com:80/", "http://example.com/"],
    ["https://example.com:443/x", "https://example.com/x"],
    // 1.5 fragment removed
    ["http://example.com/page#section", "http://example.com/page"],
    ["http://example.com/#", "http://example.com/"],
    // 1.6 tracking params removed, order kept, empty query dropped
    ["http://example.com/?utm_source=x&b=2&a=1&fbclid=y", "http://example.com/?b=2&a=1"],
    ["http://example.com/?UTM_Medium=x&GCLID=1", "http://example.com/"],
    ["http://example.com/?", "http://example.com/"],
    ["http://example.com/?a=1&&b=2", "http://example.com/?a=1&b=2"],
    ["http://example.com/?flag&_ga=1", "http://example.com/?flag"],
    // 1.8 non-root trailing slashes removed
    ["http://example.com/blog/", "http://example.com/blog"],
    ["http://example.com/a/b///", "http://example.com/a/b"],
    ["http://example.com///", "http://example.com/"],
    // protocol-relative input
    ["//example.com/x", "http://example.com/x"],
    // a public IP literal is fine
    ["http://8.8.8.8/", "http://8.8.8.8/"],
    ["http://[2606:4700:4700::1111]/", "http://[2606:4700:4700::1111]/"],
  ])("%s → %s", (input, expected) => {
    expect(ok(normalizeUrl(input))).toBe(expected);
  });

  it("reads example.com:80 as a host with a port, not a scheme", () => {
    expect(ok(normalizeUrl("example.com:80"))).toBe("http://example.com/");
    expect(ok(normalizeUrl("example.com:443/path"))).toBe("http://example.com:443/path");
  });

  it("is idempotent on the examples", () => {
    for (const input of ["HTTP://WWW.Example.com:80/a/?utm_x=1&q=2#f", "bücher.de/ä/", "example.com/?a=%20b+c"]) {
      const once = ok(normalizeUrl(input));
      expect(ok(normalizeUrl(once))).toBe(once);
    }
  });
});

describe("normalizeUrl: rejections (Requirement 2)", () => {
  it.each([
    ["", "INVALID_URL"],
    ["   ", "INVALID_URL"],
    [`http://example.com/${"a".repeat(2050)}`, "INVALID_URL"],
    ["http://", "INVALID_URL"],
    ["http://user:pass@example.com/", "INVALID_URL"],
    ["user@example.com", "INVALID_URL"],
    ["ftp://example.com/file", "UNSUPPORTED_SCHEME"],
    ["file:///etc/passwd", "UNSUPPORTED_SCHEME"],
    ["javascript:alert(1)", "UNSUPPORTED_SCHEME"],
    ["data:text/html,hi", "UNSUPPORTED_SCHEME"],
    ["mailto:a@example.com", "UNSUPPORTED_SCHEME"],
    ["example.com:8080", "BLOCKED_TARGET"],
    ["http://example.com:22/", "BLOCKED_TARGET"],
    ["localhost", "BLOCKED_TARGET"],
    ["localhost:3000/admin", "BLOCKED_TARGET"],
    ["http://app.localhost/", "BLOCKED_TARGET"],
    ["http://printer.local/", "BLOCKED_TARGET"],
    ["http://metadata.google.internal/", "BLOCKED_TARGET"],
    ["http://intranet/", "BLOCKED_TARGET"],
    ["http://127.0.0.1/", "BLOCKED_TARGET"],
    ["http://10.1.2.3/", "BLOCKED_TARGET"],
    ["http://169.254.169.254/latest/meta-data", "BLOCKED_TARGET"],
    ["http://192.168.0.1/", "BLOCKED_TARGET"],
    ["http://[::1]/", "BLOCKED_TARGET"],
    ["http://[fd00::1]/", "BLOCKED_TARGET"],
    ["http://[fe80::1]/", "BLOCKED_TARGET"],
  ])("%s → %s", (input, expected) => {
    expect(code(normalizeUrl(input))).toBe(expected);
  });

  it.each(["http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://0x7f000001/", "http://127.1/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[64:ff9b::a00:1]/"])(
    "blocks the alternate loopback/private notation %s",
    (input) => {
      expect(code(normalizeUrl(input))).toBe("BLOCKED_TARGET");
    },
  );

  it("gives a plain-language message with every error", () => {
    const r = normalizeUrl("ftp://x.org");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/http/);
  });
});

describe("isBlockedIp", () => {
  it.each(["0.0.0.0", "10.0.0.1", "100.64.0.1", "127.255.255.255", "169.254.1.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fdff::1", "fe80::1", "febf::1", "ff02::1", "::ffff:10.0.0.1", "[::1]", "fe80::1%eth0"])(
    "blocks %s",
    (ip) => expect(isBlockedIp(ip)).toBe(true),
  );

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8", "2a00:1450::200e"])(
    "allows %s",
    (ip) => expect(isBlockedIp(ip)).toBe(false),
  );

  it("returns false for things that aren't IP literals", () => {
    expect(isBlockedIp("example.com")).toBe(false);
    expect(isBlockedIp("1.2.3")).toBe(false);
    expect(isBlockedIp("1:2:3")).toBe(false);
  });
});

describe("parseIPv6", () => {
  it.each([
    ["::", [0, 0, 0, 0, 0, 0, 0, 0]],
    ["::1", [0, 0, 0, 0, 0, 0, 0, 1]],
    ["1::", [1, 0, 0, 0, 0, 0, 0, 0]],
    ["::ffff:1.2.3.4", [0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]],
    ["::1.2.3.4", [0, 0, 0, 0, 0, 0, 0x0102, 0x0304]],
    ["1:2:3:4:5:6:1.2.3.4", [1, 2, 3, 4, 5, 6, 0x0102, 0x0304]],
    ["2001:db8::8:800:200c:417a", [0x2001, 0xdb8, 0, 0, 8, 0x800, 0x200c, 0x417a]],
  ])("parses %s", (text, groups) => {
    expect(parseIPv6(text)).toEqual(groups);
  });

  it.each([":1", "1:::2", "1::2::3", "12345::", "1:2:3:4:5:6:7:8:9", "::1.2.3"])("rejects %s", (text) => {
    expect(parseIPv6(text)).toBeNull();
  });
});

describe("checkFetchTarget (redirect hops)", () => {
  it("validates without rewriting path or query", () => {
    expect(ok(checkFetchTarget("http://example.com/dir/?utm_source=x#frag"))).toBe("http://example.com/dir/?utm_source=x");
  });

  it.each([
    ["ftp://example.com/", "UNSUPPORTED_SCHEME"],
    ["http://user@example.com/", "INVALID_URL"],
    ["not a url", "INVALID_URL"],
    ["http://example.com:8443/", "BLOCKED_TARGET"],
    ["http://127.0.0.1/", "BLOCKED_TARGET"],
    ["http://0x7f.1/", "BLOCKED_TARGET"],
    ["http://localhost./", "BLOCKED_TARGET"],
    ["http://[::ffff:10.0.0.1]/", "BLOCKED_TARGET"],
  ])("%s → %s", (input, expected) => {
    expect(code(checkFetchTarget(input))).toBe(expected);
  });
});

describe("slugs (Requirement 3)", () => {
  const b64 = (s: string) => `~${btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;

  it("uses the bare host for plain http root URLs", () => {
    expect(encodeSlug("http://geocities.com/")).toBe("geocities.com");
    expect(decodeSlug("geocities.com")).toBe("http://geocities.com/");
    expect(encodeSlug("http://xn--bcher-kva.de/")).toBe("xn--bcher-kva.de");
  });

  it.each(["https://example.com/", "http://example.com/blog", "http://example.com/?page=2", "http://[2606:4700::1111]/"])(
    "uses the encoded form for %s and round-trips",
    (url) => {
      const slug = encodeSlug(url);
      expect(slug.startsWith("~")).toBe(true);
      expect(slug).toMatch(/^[A-Za-z0-9._~-]+$/);
      expect(decodeSlug(slug)).toBe(url);
    },
  );

  it.each([
    ["empty", ""],
    ["tampered base64", "~%%%"],
    ["not base64url", "~abc+/="],
    ["garbage that decodes to non-URL", "~Zm9vYmFy"],
    ["non-normalized URL", b64("http://Example.COM/#frag")],
    ["blocked host (readable)", "localhost"],
    ["blocked host (encoded)", b64("http://127.0.0.1/")],
    ["uppercase readable slug", "Example.com"],
    ["readable URL spelled in base64", b64("http://example.com/")],
    ["path in readable slug", "example.com/admin"],
    ["too long", `~${"A".repeat(5000)}`],
  ])("rejects %s", (_label, slug) => {
    expect(decodeSlug(slug)).toBeNull();
  });
});

describe("isBlockedHost", () => {
  it("handles brackets, case and trailing dots", () => {
    expect(isBlockedHost("[::1]")).toBe(true);
    expect(isBlockedHost("LOCALHOST.")).toBe(true);
    expect(isBlockedHost("example.com")).toBe(false);
    expect(isBlockedHost("")).toBe(true);
  });
});
