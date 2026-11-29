import "server-only";

/**
 * Typed, validated access to environment variables.
 *
 * Tuning values are validated eagerly by `config()`. Credentials (database,
 * Blob, rate-limit secret) are read lazily so the app can run in development
 * before Neon and Blob are set up: there a missing credential disables the
 * feature with one warning, while in production it throws.
 */

export type EnvSource = Record<string, string | undefined>;

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

export interface AppConfig {
  cdxMaxRows: number;
  possessedThreshold: number;
  lookupRateLimit: number;
  lookupDeadlineMs: number;
  waybackMaxConcurrency: number;
  waybackMinDelayMs: number;
  revenantRepoUrl: string;
  userAgent: string;
}

export const DEFAULT_REPO_URL = "https://github.com/AtlasRoX/Revenant";

interface NumberRule {
  name: string;
  fallback: number;
  min: number;
  max: number;
  integer: boolean;
}

function readNumber(source: EnvSource, rule: NumberRule): number {
  const raw = source[rule.name]?.trim();
  if (raw === undefined || raw === "") return rule.fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || (rule.integer && !Number.isInteger(value))) {
    throw new EnvError(`${rule.name} must be ${rule.integer ? "an integer" : "a number"}, got "${raw}"`);
  }
  if (value < rule.min || value > rule.max) {
    throw new EnvError(`${rule.name} must be between ${rule.min} and ${rule.max}, got ${value}`);
  }
  return value;
}

function readUrl(source: EnvSource, name: string, fallback: string): string {
  const raw = source[name]?.trim();
  if (!raw) return fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new EnvError(`${name} must be an absolute URL, got "${raw}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new EnvError(`${name} must use http or https, got "${raw}"`);
  }
  return raw.replace(/\/+$/, "");
}

function nonEmpty(source: EnvSource, name: string): string | null {
  const raw = source[name]?.trim();
  return raw ? raw : null;
}

export interface Env {
  /** Tuning values, validated; throws EnvError on invalid input. */
  config(): AppConfig;
  /** Neon connection string, or null when missing in development. */
  databaseUrl(): string | null;
  /** True when @vercel/blob can authenticate: a read-write token, or the Vercel OIDC pair. */
  blobConfigured(): boolean;
  /** Like blobConfigured(), but warns once in development and throws in production when missing. */
  blobEnabled(): boolean;
  /**
   * The read-write token, when set. Passed explicitly to @vercel/blob because the SDK
   * otherwise prefers OIDC, and `vercel link` writes a VERCEL_OIDC_TOKEN that the
   * store may not accept for the development environment (403 / "OIDC is not enabled").
   */
  blobToken(): string | undefined;
  /** HMAC key for rate-limit IP hashing, or null when missing in development. */
  rateLimitSecret(): string | null;
  isProduction(): boolean;
}

export function createEnv(
  source: EnvSource = process.env,
  warn: (message: string) => void = (m) => console.warn(m),
): Env {
  const warned = new Set<string>();
  const isProduction = () => source.NODE_ENV === "production";

  function missing(name: string, consequence: string): null {
    if (isProduction()) {
      throw new EnvError(`${name} is required in production`);
    }
    if (!warned.has(name)) {
      warned.add(name);
      warn(`[env] ${name} is not set: ${consequence} (development only).`);
    }
    return null;
  }

  const blobConfigured = () =>
    nonEmpty(source, "BLOB_READ_WRITE_TOKEN") !== null ||
    (nonEmpty(source, "VERCEL_OIDC_TOKEN") !== null && nonEmpty(source, "BLOB_STORE_ID") !== null);

  return {
    config() {
      const revenantRepoUrl = readUrl(source, "REVENANT_REPO_URL", DEFAULT_REPO_URL);
      return {
        cdxMaxRows: readNumber(source, { name: "CDX_MAX_ROWS", fallback: 10_000, min: 100, max: 100_000, integer: true }),
        possessedThreshold: readNumber(source, { name: "POSSESSED_THRESHOLD", fallback: 0.25, min: 0, max: 1, integer: false }),
        lookupRateLimit: readNumber(source, { name: "LOOKUP_RATE_LIMIT", fallback: 10, min: 1, max: 1_000, integer: true }),
        lookupDeadlineMs: readNumber(source, { name: "LOOKUP_DEADLINE_MS", fallback: 20_000, min: 2_000, max: 25_000, integer: true }),
        // wayback-etiquette.md: never more than 3 concurrent requests, at least 1 s apart per slot.
        waybackMaxConcurrency: readNumber(source, { name: "WAYBACK_MAX_CONCURRENCY", fallback: 3, min: 1, max: 3, integer: true }),
        waybackMinDelayMs: readNumber(source, { name: "WAYBACK_MIN_DELAY_MS", fallback: 1_000, min: 1_000, max: 60_000, integer: true }),
        revenantRepoUrl,
        userAgent: `Revenant/0.1 (+${revenantRepoUrl})`,
      };
    },
    databaseUrl() {
      return nonEmpty(source, "DATABASE_URL") ?? missing("DATABASE_URL", "Wayback cache and rate limiter are disabled");
    },
    blobConfigured,
    blobEnabled() {
      if (blobConfigured()) return true;
      missing("BLOB_READ_WRITE_TOKEN (or VERCEL_OIDC_TOKEN + BLOB_STORE_ID)", "Wayback cache is disabled");
      return false;
    },
    blobToken() {
      return nonEmpty(source, "BLOB_READ_WRITE_TOKEN") ?? undefined;
    },
    rateLimitSecret() {
      const secret = nonEmpty(source, "RATE_LIMIT_SECRET");
      if (secret === null) return missing("RATE_LIMIT_SECRET", "rate limiter is disabled");
      if (secret.length < 32) throw new EnvError("RATE_LIMIT_SECRET must be at least 32 characters");
      return secret;
    },
    isProduction,
  };
}

/** Process-wide instance. Reads process.env on every call, so values can change between tests. */
export const env: Env = createEnv();
