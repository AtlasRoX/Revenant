import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import {
  loadMigrations,
  MigrationError,
  runMigrations,
  type MigrationClient,
} from "../../scripts/db-migrate.mts";
import { newPglite } from "../helpers/pglite-sql";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../db/migrations/", import.meta.url));

/** Records every query; fails the query whose text includes `failOn`. */
function fakeClient(applied: string[] = [], failOn?: string) {
  const calls: { text: string; params?: unknown[] }[] = [];
  const client: MigrationClient = {
    async query(text, params) {
      calls.push({ text, params });
      if (failOn && text.includes(failOn)) throw new Error("boom");
      if (text.startsWith("select filename")) return { rows: applied.map((filename) => ({ filename })) };
      return { rows: [] };
    },
  };
  return { client, calls };
}

/** Adapts PGlite to MigrationClient: exec() for multi-statement text, query() for params. */
function pgliteClient(db: PGlite): MigrationClient {
  return {
    async query(text, params) {
      if (params && params.length > 0) {
        const r = await db.query<Record<string, unknown>>(text, params);
        return { rows: r.rows };
      }
      const results = await db.exec(text);
      return { rows: (results.at(-1)?.rows ?? []) as Record<string, unknown>[] };
    },
  };
}

describe("runMigrations with a fake client", () => {
  const migrations = [
    { filename: "0002_b.sql", sql: "create table b ();" },
    { filename: "0001_a.sql", sql: "create table a ();" },
  ];

  it("creates schema_migrations, then applies files in filename order, each in a transaction", async () => {
    const { client, calls } = fakeClient();
    const result = await runMigrations(client, migrations);
    expect(result).toEqual({ applied: ["0001_a.sql", "0002_b.sql"], skipped: [] });
    expect(calls.map((c) => c.text.split(" ")[0])).toEqual([
      "create", "select",
      "begin", "create", "insert", "commit",
      "begin", "create", "insert", "commit",
    ]);
    expect(calls.find((c) => c.text.startsWith("insert"))?.params).toEqual(["0001_a.sql"]);
  });

  it("skips files already recorded", async () => {
    const { client, calls } = fakeClient(["0001_a.sql"]);
    const result = await runMigrations(client, migrations);
    expect(result).toEqual({ applied: ["0002_b.sql"], skipped: ["0001_a.sql"] });
    expect(calls.some((c) => c.text === "create table a ();")).toBe(false);
  });

  it("rolls back and stops on the first failure", async () => {
    const { client, calls } = fakeClient([], "create table a");
    await expect(runMigrations(client, migrations)).rejects.toBeInstanceOf(MigrationError);
    const texts = calls.map((c) => c.text);
    expect(texts).toContain("rollback");
    expect(texts).not.toContain("commit");
    expect(texts.some((t) => t.includes("create table b"))).toBe(false);
  });
});

describe("loadMigrations", () => {
  it("loads only NNNN_name.sql files, sorted", async () => {
    const files = await loadMigrations(MIGRATIONS_DIR);
    expect(files.map((f) => f.filename)).toEqual(["0001_wayback_cache.sql", "0002_rate_limits.sql"]);
  });
});

describe("migrations against real Postgres (PGlite)", () => {
  async function migratedDb() {
    const db = await newPglite();
    await runMigrations(pgliteClient(db), await loadMigrations(MIGRATIONS_DIR));
    return db;
  }

  it("apply cleanly and are idempotent", async () => {
    const db = await newPglite();
    const client = pgliteClient(db);
    const migrations = await loadMigrations(MIGRATIONS_DIR);
    expect((await runMigrations(client, migrations)).applied).toHaveLength(2);
    expect(await runMigrations(client, migrations)).toEqual({ applied: [], skipped: migrations.map((m) => m.filename) });
    const tables = await db.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by table_name",
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(["rate_limits", "schema_migrations", "wayback_cache"]);
  });

  it("hit_rate_limit allows up to the limit, then blocks with a retry hint", async () => {
    const db = await migratedDb();
    const hit = async () =>
      (await db.query<{ allowed: boolean; retry_after_seconds: number }>(
        "select * from hit_rate_limit($1, $2, $3, $4)",
        ["iphash", "lookup", 2, 60],
      )).rows[0];
    expect(await hit()).toEqual({ allowed: true, retry_after_seconds: 0 });
    expect(await hit()).toEqual({ allowed: true, retry_after_seconds: 0 });
    const blocked = await hit();
    expect(blocked?.allowed).toBe(false);
    expect(blocked?.retry_after_seconds).toBeGreaterThanOrEqual(1);
    expect(blocked?.retry_after_seconds).toBeLessThanOrEqual(60);
  });

  it("hit_rate_limit counts IPs and buckets separately and prunes old windows", async () => {
    const db = await migratedDb();
    await db.query("insert into rate_limits values ('iphash', 'lookup', now() - interval '2 days', 99)");
    const call = (ip: string, bucket: string) =>
      db.query<{ allowed: boolean }>("select * from hit_rate_limit($1, $2, 1, 60)", [ip, bucket]);
    expect((await call("iphash", "lookup")).rows[0]?.allowed).toBe(true);
    expect((await call("other", "lookup")).rows[0]?.allowed).toBe(true);
    expect((await call("iphash", "jobs")).rows[0]?.allowed).toBe(true);
    const old = await db.query("select 1 from rate_limits where window_start < now() - interval '1 day'");
    expect(old.rows).toHaveLength(0);
  });

  it("hit_rate_limit rejects a non-positive window or limit", async () => {
    const db = await migratedDb();
    await expect(db.query("select * from hit_rate_limit('i', 'b', 1, 0)")).rejects.toThrow(/positive/);
    await expect(db.query("select * from hit_rate_limit('i', 'b', 0, 60)")).rejects.toThrow(/at least 1/);
  });

  it("wayback_cache rejects an out-of-range status", async () => {
    const db = await migratedDb();
    await expect(
      db.query("insert into wayback_cache (key, request_url, status, final_url, body_ref) values ('k', 'u', 99, 'f', 'b')"),
    ).rejects.toThrow();
  });
});
