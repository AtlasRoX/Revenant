import { NextResponse, type NextRequest } from "next/server";
import { decodeSlug } from "@/lib/url";

/**
 * Next.js 16 proxy (formerly middleware). Runs before rendering.
 *
 * /tomb/[slug]: with Partial Prerendering the page streams a 200 before
 * notFound() can run inside <Suspense>, so invalid slugs are caught here and
 * rewritten to a path no route can match (App Router ignores `_folders`).
 * Next.js then serves app/not-found.tsx with a real 404 status.
 *
 * Host routing for the content origin (security.md) will be added here when
 * /r/* exists (exhumation-crawler spec).
 */

export const NO_GRAVE_PATH = "/_revenant/no-grave";

function slugFrom(pathname: string): string | null {
  const raw = pathname.slice("/tomb/".length);
  if (raw === "" || raw.includes("/")) return null;
  try {
    return decodeURIComponent(raw); // the page sees the decoded param; check the same value
  } catch {
    return null;
  }
}

export function proxy(request: NextRequest) {
  const slug = slugFrom(request.nextUrl.pathname);
  if (slug === null || decodeSlug(slug) === null) {
    return NextResponse.rewrite(new URL(NO_GRAVE_PATH, request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/tomb/:slug",
};
