import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Row, Sql } from "@/lib/db";
import { loadMigrations, runMigrations, type MigrationClient } from "../../scripts/db-migrate.mts";

/**
 * A real Postgres (PGlite, in-process WASM) behind the same tagged-template
 * interface as lib/db's Neon client. Records every query so tests can check
 * that values travel as parameters.
 */
export interface RecordedQuery {
  text: string;
  params: unknown[];
}

export function pgliteSql(db: PGlite, log: RecordedQuery[] = []): Sql {
  return async (strings, ...params) => {
    const text = strings.reduce((acc, part, i) => acc + part + (i < params.length ? `$${i + 1}` : ""), "");
    log.push({ text, params });
    const result = await db.query<Row>(text, params);
    return result.rows;
  };
}

export function pgliteMigrationClient(db: PGlite): MigrationClient {
  return {
    async query(text, params) {
      if (params && params.length > 0) return { rows: (await db.query<Row>(text, params)).rows };
      const results = await db.exec(text);
      return { rows: (results.at(-1)?.rows ?? []) as Row[] };
    },
  };
}

const MIGRATIONS_DIR = fileURLToPath(new URL("../../db/migrations/", import.meta.url));

// Each PGlite instance is a full Postgres compiled to WASM. Creating one per test
// exhausted Windows' commit limit ("Commit wasm code space Allocation failed"), so
// each test file shares ONE instance and gets a clean schema per call.
// tests/setup/pglite-cleanup.ts closes it after the file.
let shared: PGlite | undefined;

/** An empty database: the file's shared instance with the public schema recreated. */
export async function newPglite(): Promise<PGlite> {
  shared ??= new PGlite();
  await shared.exec("drop schema if exists public cascade; create schema public;");
  return shared;
}

export async function closeAllPglite(): Promise<void> {
  const db = shared;
  shared = undefined;
  await db?.close().catch(() => {});
}

/** An empty database with every migration applied. */
export async function migratedPglite(): Promise<PGlite> {
  const db = await newPglite();
  await runMigrations(pgliteMigrationClient(db), await loadMigrations(MIGRATIONS_DIR));
  return db;
}
