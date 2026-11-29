import "server-only";

import { env } from "./env";
import { lookup as realLookup, type LookupResult } from "./lookup";
import { clientIp, hitRateLimit as realHitRateLimit, type RateLimitResult } from "./rate-limit";
import { normalizeUrl } from "./url";

/**
 * GET /api/lookup?url=… (Requirement 9). Kept out of app/ so it can be tested
 * with injected dependencies; app/api/lookup/route.ts only wires it up.
 *
 * Archive problems never produce an error status: they show up as
 * `archive: "unavailable"` in a 200. Internal errors are logged server-side
 * and answered with a generic message.
 */

export type LookupErrorCode = "INVALID_URL" | "UNSUPPORTED_SCHEME" | "BLOCKED_TARGET" | "RATE_LIMITED" | "INTERNAL";

export interface LookupApiDeps {
  lookup?: (normalizedUrl: string) => Promise<LookupResult>;
  hitRateLimit?: (ip: string, limit: number) => Promise<RateLimitResult>;
  rateLimit?: number;
  logError?: (message: string, err: unknown) => void;
}

const NO_STORE = { "Cache-Control": "no-store" } as const;

function errorResponse(status: number, code: LookupErrorCode, message: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error: { code, message } }, { status, headers: { ...NO_STORE, ...headers } });
}

export async function handleLookupRequest(request: Request, deps: LookupApiDeps = {}): Promise<Response> {
  const logError = deps.logError ?? ((m: string, e: unknown) => console.error(m, e));
  // Read request data OUTSIDE the try: under Cache Components, touching the request
  // during prerendering throws a bail-out signal that Next.js must receive.
  const ip = clientIp(request.headers);
  const raw = new URL(request.url).searchParams.get("url");
  try {
    const limit = deps.rateLimit ?? env.config().lookupRateLimit;
    const hit = deps.hitRateLimit ?? ((addr: string, l: number) => realHitRateLimit(addr, "lookup", l));
    const rl = await hit(ip, limit);
    if (!rl.allowed) {
      return errorResponse(429, "RATE_LIMITED", `Too many lookups. Try again in ${rl.retryAfterSeconds} seconds.`, {
        "Retry-After": String(rl.retryAfterSeconds),
      });
    }

    if (raw === null || raw.trim() === "") {
      return errorResponse(400, "INVALID_URL", "Add the website address as ?url=…");
    }
    const normalized = normalizeUrl(raw);
    if (!normalized.ok) return errorResponse(400, normalized.code, normalized.message);

    const result = await (deps.lookup ?? realLookup)(normalized.url);
    return Response.json(result, { status: 200, headers: NO_STORE });
  } catch (err) {
    logError("[api/lookup] unexpected error", err);
    return errorResponse(500, "INTERNAL", "Something went wrong on our side. Please try again.");
  }
}
