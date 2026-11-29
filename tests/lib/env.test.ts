import { describe, expect, it, vi } from "vitest";
import { createEnv, DEFAULT_REPO_URL, EnvError, type EnvSource } from "@/lib/env";

const dev = (extra: EnvSource = {}): EnvSource => ({ NODE_ENV: "development", ...extra });
const prod = (extra: EnvSource = {}): EnvSource => ({ NODE_ENV: "production", ...extra });
const SECRET = "a".repeat(64);

describe("config()", () => {
  it("returns defaults when nothing is set", () => {
    const c = createEnv(dev()).config();
    expect(c).toEqual({
      cdxMaxRows: 10_000,
      possessedThreshold: 0.25,
      lookupRateLimit: 10,
      lookupDeadlineMs: 20_000,
      waybackMaxConcurrency: 3,
      waybackMinDelayMs: 1_000,
      revenantRepoUrl: DEFAULT_REPO_URL,
      userAgent: `Revenant/0.1 (+${DEFAULT_REPO_URL})`,
    });
  });

  it("reads valid overrides and trims the repo URL", () => {
    const c = createEnv(
      dev({ CDX_MAX_ROWS: "500", POSSESSED_THRESHOLD: "0.4", REVENANT_REPO_URL: "https://example.org/repo/" }),
    ).config();
    expect(c.cdxMaxRows).toBe(500);
    expect(c.possessedThreshold).toBe(0.4);
    expect(c.userAgent).toBe("Revenant/0.1 (+https://example.org/repo)");
  });

  it.each([
    ["CDX_MAX_ROWS", "abc"],
    ["CDX_MAX_ROWS", "10.5"],
    ["POSSESSED_THRESHOLD", "1.5"],
    ["LOOKUP_DEADLINE_MS", "30000"],
    ["WAYBACK_MAX_CONCURRENCY", "4"],
    ["WAYBACK_MIN_DELAY_MS", "200"],
    ["REVENANT_REPO_URL", "not a url"],
    ["REVENANT_REPO_URL", "ftp://example.org"],
  ])("rejects %s=%s", (name, value) => {
    expect(() => createEnv(dev({ [name]: value })).config()).toThrow(EnvError);
  });

  it("treats empty strings as unset", () => {
    expect(createEnv(dev({ CDX_MAX_ROWS: "  " })).config().cdxMaxRows).toBe(10_000);
  });
});

describe("blobConfigured()", () => {
  it("is true with a read-write token only", () => {
    expect(createEnv(dev({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" })).blobConfigured()).toBe(true);
  });

  it("is true with the OIDC pair only", () => {
    expect(createEnv(dev({ VERCEL_OIDC_TOKEN: "oidc", BLOB_STORE_ID: "store_1" })).blobConfigured()).toBe(true);
  });

  it("is false with neither, or with half of the OIDC pair", () => {
    expect(createEnv(dev()).blobConfigured()).toBe(false);
    expect(createEnv(dev({ VERCEL_OIDC_TOKEN: "oidc" })).blobConfigured()).toBe(false);
    expect(createEnv(dev({ BLOB_STORE_ID: "store_1" })).blobConfigured()).toBe(false);
  });
});

describe("credentials in development", () => {
  it("returns null and warns once per missing value", () => {
    const warn = vi.fn();
    const e = createEnv(dev(), warn);
    expect(e.databaseUrl()).toBeNull();
    expect(e.databaseUrl()).toBeNull();
    expect(e.rateLimitSecret()).toBeNull();
    expect(e.blobEnabled()).toBe(false);
    expect(e.blobEnabled()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls.flat().join("\n")).toMatch(/DATABASE_URL[\s\S]*RATE_LIMIT_SECRET[\s\S]*BLOB_READ_WRITE_TOKEN/);
  });

  it("returns values when set", () => {
    const e = createEnv(dev({ DATABASE_URL: "postgresql://u:p@h/db", RATE_LIMIT_SECRET: SECRET, BLOB_READ_WRITE_TOKEN: "t" }));
    expect(e.databaseUrl()).toBe("postgresql://u:p@h/db");
    expect(e.rateLimitSecret()).toBe(SECRET);
    expect(e.blobEnabled()).toBe(true);
  });

  it("rejects a short rate-limit secret", () => {
    expect(() => createEnv(dev({ RATE_LIMIT_SECRET: "short" })).rateLimitSecret()).toThrow(EnvError);
  });
});

describe("credentials in production", () => {
  it("throws for each missing credential", () => {
    const e = createEnv(prod(), vi.fn());
    expect(() => e.databaseUrl()).toThrow(/DATABASE_URL is required in production/);
    expect(() => e.rateLimitSecret()).toThrow(/RATE_LIMIT_SECRET is required in production/);
    expect(() => e.blobEnabled()).toThrow(/required in production/);
  });

  it("accepts OIDC credentials for Blob", () => {
    expect(createEnv(prod({ VERCEL_OIDC_TOKEN: "oidc", BLOB_STORE_ID: "store_1" })).blobEnabled()).toBe(true);
  });
});
