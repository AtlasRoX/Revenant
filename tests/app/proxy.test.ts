import { NextRequest } from "next/server";
import { getRewrittenUrl, isRewrite, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config, NO_GRAVE_PATH, proxy } from "@/proxy";
import { encodeSlug } from "@/lib/url";

const run = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));

describe("proxy: /tomb/[slug] 404s", () => {
  it.each(["/tomb/localhost", "/tomb/~not-base64!", "/tomb/Example.com", "/tomb/%E0%A4%A", "/tomb/intranet"])("rewrites the invalid slug %s to the not-found path", (path) => {
    const res = run(path);
    expect(isRewrite(res)).toBe(true);
    expect(new URL(getRewrittenUrl(res)!).pathname).toBe(NO_GRAVE_PATH);
  });

  it.each(["geocities.com", encodeSlug("https://example.com/blog?page=2")])("lets the valid slug %s through", (slug) => {
    const res = run(`/tomb/${slug}`);
    expect(isRewrite(res)).toBe(false);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("matches only /tomb/:slug", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/tomb/geocities.com" })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config, url: "/" })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config, url: "/api/lookup" })).toBe(false);
  });

  it("the rewrite target can never be a real route (App Router ignores _folders)", () => {
    expect(NO_GRAVE_PATH.split("/")[1]?.startsWith("_")).toBe(true);
  });
});
