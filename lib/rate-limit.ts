import "server-only";

import { createHmac } from "node:crypto";
import { getSql, type Sql } from "./db";
import { env } from "./env";

/**
 * Per-IP fixed-window rate limits stored in Neon (security.md): no in-memory
 * state, because serverless instances don't share memory. The client IP is
 * HMAC-SHA-256 hashed with RATE_LIMIT_SECRET before it leaves this module.
 *
 * Fails open (with a warning) when the database errors, so a limiter outage
 * doesn't take the demo down. Missing configuration in production still throws.
 */

export type RateBucket = "lookup" | "jobs" | "seance" | "mcp";
export const WINDOW_SECONDS = 60;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  /** False when the limiter is disabled (development) or failed open. */
  enforced: boolean;
}

export function hashIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip.trim().toLowerCase()).digest("hex");
}

/**
 * The client IP as Vercel reports it. Vercel sets x-forwarded-for / x-real-ip
 * itself, so clients can't spoof them there; elsewhere this is best effort.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export interface RateLimitDeps {
  sql?: Sql | null;
  secret?: string | null;
  warn?: (message: string, err?: unknown) => void;
}

const open: RateLimitResult = { allowed: true, retryAfterSeconds: 0, enforced: false };

export async function hitRateLimit(ip: string, bucket: RateBucket, limit: number, deps: RateLimitDeps = {}): Promise<RateLimitResult> {
  const warn = deps.warn ?? ((m: string, e?: unknown) => console.warn(m, e ?? ""));
  const sql = deps.sql !== undefined ? deps.sql : getSql();
  const secret = deps.secret !== undefined ? deps.secret : env.rateLimitSecret();
  if (!sql || !secret) return open;

  try {
    const rows = await sql`select * from hit_rate_limit(${hashIp(ip, secret)}, ${bucket}, ${limit}, ${WINDOW_SECONDS})`;
    const row = rows[0];
    if (!row) throw new Error("hit_rate_limit returned no row");
    const allowed = row.allowed === true;
    const retry = Number(row.retry_after_seconds);
    return { allowed, retryAfterSeconds: allowed ? 0 : Math.max(1, Number.isFinite(retry) ? retry : WINDOW_SECONDS), enforced: true };
  } catch (err) {
    warn("[rate-limit] database error; failing open", err);
    return open;
  }
}
