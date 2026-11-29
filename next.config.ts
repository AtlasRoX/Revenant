import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
// Resurrected pages are framed from this origin (security.md). Unset in early development.
const contentOrigin = process.env.CONTENT_ORIGIN?.trim().replace(/\/+$/, "") ?? "";

const appCsp = [
  "default-src 'self'",
  // Next.js inlines bootstrap scripts; React dev tooling needs eval in development only.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  `frame-src ${contentOrigin || "'none'"}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        // Every app route except /r/*: resurrected pages set their own sandbox CSP
        // on the content origin, and two CSP headers would intersect.
        source: "/((?!r(?:/|$)).*)",
        headers: [
          { key: "Content-Security-Policy", value: appCsp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
