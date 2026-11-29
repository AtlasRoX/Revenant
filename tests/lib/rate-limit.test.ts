import { afterEach, describe, expect, it, vi } from "vitest";
import { resetSqlForTests, type Sql } from "@/lib/db";
import { clientIp, hashIp, hitRateLimit } from "@/lib/rate-limit";
import { migratedPglite, pgliteSql, type RecordedQuery } from "../helpers/pglite-sql";

const SECRET = "s".repeat(64);
const IP = "203.0.113.7";

describe("hashIp", () => {
  it("is a stable hex HMAC that changes with the secret", () => {
    const a = hashIp(IP, SECRET);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIp(` ${IP} `, SECRET)).toBe(a);
    expect(hashIp(IP, "t".repeat(64))).not.toBe(a);
    expect(hashIp("2001:DB8::1", SECRET)).toBe(hashIp("2001:db8::1", SECRET));
  });
});

describe("hitRateLimit against the real hit_rate_limit function (PGlite)", () => {
  it("allows up to the limit, then blocks with a retry hint", async () => {
    const sql = pgliteSql(await migratedPglite());
    const hit = () => hitRateLimit(IP, "lookup", 2, { sql, secret: SECRET });
    expect(await hit()).toEqual({ allowed: true, retryAfterSeconds: 0, enforced: true });
    expect(await hit()).toEqual({ allowed: true, retryAfterSeconds: 0, enforced: true });
    const blocked = await hit();
    expect(blocked.allowed).toBe(false);
    expect(blocked.enforced).toBe(true);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("never sends the raw IP to the database, only its HMAC", async () => {
    const db = await migratedPglite();
    const log: RecordedQuery[] = [];
    await hitRateLimit(IP, "lookup", 5, { sql: pgliteSql(db, log), secret: SECRET });
    const everything = JSON.stringify(log);
    expect(everything).not.toContain(IP);
    expect(log[0]?.params).toEqual([hashIp(IP, SECRET), "lookup", 5, 60]);
    const stored = await db.query<{ ip: string }>("select ip from rate_limits");
    expect(stored.rows).toEqual([{ ip: hashIp(IP, SECRET) }]);
  });

  it("keeps buckets separate", async () => {
    const sql = pgliteSql(await migratedPglite());
    expect((await hitRateLimit(IP, "lookup", 1, { sql, secret: SECRET })).allowed).toBe(true);
    expect((await hitRateLimit(IP, "jobs", 1, { sql, secret: SECRET })).allowed).toBe(true);
    expect((await hitRateLimit(IP, "lookup", 1, { sql, secret: SECRET })).allowed).toBe(false);
  });
});

describe("hitRateLimit failure modes", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetSqlForTests();
  });

  it("fails open with a warning when the database errors", async () => {
    const warn = vi.fn();
    const broken: Sql = async () => {
      throw new Error("neon unreachable");
    };
    expect(await hitRateLimit(IP, "lookup", 1, { sql: broken, secret: SECRET, warn })).toEqual({ allowed: true, retryAfterSeconds: 0, enforced: false });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("is disabled (not enforced) without a database or secret", async () => {
    const sql = pgliteSql(await migratedPglite());
    expect(await hitRateLimit(IP, "lookup", 1, { sql: null, secret: SECRET })).toMatchObject({ allowed: true, enforced: false });
    expect(await hitRateLimit(IP, "lookup", 1, { sql, secret: null })).toMatchObject({ allowed: true, enforced: false });
  });

  it("throws in production when the secret is missing (misconfiguration, not an outage)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RATE_LIMIT_SECRET", "");
    const sql = pgliteSql(await migratedPglite());
    await expect(hitRateLimit(IP, "lookup", 1, { sql })).rejects.toThrow(/RATE_LIMIT_SECRET is required/);
  });
});

describe("clientIp", () => {
  it("takes the first x-forwarded-for entry, then x-real-ip", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
