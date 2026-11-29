import { afterEach, describe, expect, it, vi } from "vitest";
import { getCacheRow, getSql, mapCacheRow, resetSqlForTests, upsertCacheRow } from "@/lib/db";
import { migratedPglite, pgliteSql, type RecordedQuery } from "../helpers/pglite-sql";

const row = {
  key: "abc123",
  requestUrl: "https://web.archive.org/cdx/search/cdx?url=example.com",
  status: 200,
  contentType: "application/json",
  finalUrl: "https://web.archive.org/cdx/search/cdx?url=example.com",
  bodyRef: "https://store.private.blob.vercel-storage.com/wayback/abc123-Xyz.bin",
};

describe("wayback_cache queries against Postgres", () => {
  it("upserts and reads a row with camelCase fields", async () => {
    const sql = pgliteSql(await migratedPglite());
    expect(await getCacheRow(sql, "abc123")).toBeNull();
    await upsertCacheRow(sql, row);
    const read = await getCacheRow(sql, "abc123");
    expect(read).toMatchObject(row);
    expect(read?.fetchedAt).toBeInstanceOf(Date);
  });

  it("upsert replaces the existing row and refreshes fetched_at", async () => {
    const db = await migratedPglite();
    const sql = pgliteSql(db);
    await upsertCacheRow(sql, row);
    await db.query("update wayback_cache set fetched_at = now() - interval '30 days'");
    await upsertCacheRow(sql, { ...row, status: 404, contentType: null });
    const read = await getCacheRow(sql, "abc123");
    expect(read?.status).toBe(404);
    expect(read?.contentType).toBeNull();
    expect(Date.now() - read!.fetchedAt.getTime()).toBeLessThan(60_000);
  });

  it("sends every value as a parameter, never inside the SQL text", async () => {
    const log: RecordedQuery[] = [];
    const sql = pgliteSql(await migratedPglite(), log);
    const hostile = { ...row, key: "x'); drop table wayback_cache; --" };
    await upsertCacheRow(sql, hostile);
    await getCacheRow(sql, hostile.key);
    for (const q of log) {
      expect(q.text).not.toContain(hostile.key);
      expect(q.text).not.toContain(row.bodyRef);
    }
    expect(log[0]?.params).toContain(hostile.key);
    expect(await getCacheRow(sql, hostile.key)).toMatchObject({ key: hostile.key });
  });
});

describe("mapCacheRow", () => {
  const raw = {
    key: "k",
    request_url: "u",
    status: "200",
    content_type: null,
    final_url: "f",
    body_ref: "b",
    fetched_at: "2026-11-29T00:00:00Z",
  };

  it("maps snake_case to camelCase and parses status and timestamps", () => {
    expect(mapCacheRow(raw)).toEqual({
      key: "k",
      requestUrl: "u",
      status: 200,
      contentType: null,
      finalUrl: "f",
      bodyRef: "b",
      fetchedAt: new Date("2026-11-29T00:00:00Z"),
    });
  });

  it("rejects malformed rows", () => {
    expect(() => mapCacheRow({ ...raw, key: 1 })).toThrow(TypeError);
    expect(() => mapCacheRow({ ...raw, status: "abc" })).toThrow(TypeError);
    expect(() => mapCacheRow({ ...raw, fetched_at: "not a date" })).toThrow(TypeError);
  });
});

describe("getSql", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetSqlForTests();
  });

  it("is null in development without DATABASE_URL", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getSql()).toBeNull();
    warn.mockRestore();
  });

  it("creates a Neon client lazily when DATABASE_URL is set (no query is sent)", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:pass@ep-test.neon.tech/db");
    const sql = getSql();
    expect(typeof sql).toBe("function");
    expect(getSql()).toBe(sql);
  });
});
