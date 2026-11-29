/**
 * Applies db/migrations/*.sql to Neon, in filename order, one transaction per file.
 * Applied files are recorded in schema_migrations, so running it again is safe.
 *
 *   npm run db:migrate        (reads DATABASE_URL from .env.local if present)
 *
 * Uses a Client over WebSockets because a migration file holds several statements,
 * including $$-quoted function bodies; neon() over HTTP runs one statement per query.
 * Node 22+ has a global WebSocket, so no `ws` package is needed.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface MigrationClient {
  /** Without params the whole text runs as one simple query (multi-statement allowed). */
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface Migration {
  filename: string;
  sql: string;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

// Plain fields only: Node's type stripping rejects constructor parameter properties.
export class MigrationError extends Error {
  readonly filename: string;

  constructor(filename: string, cause: unknown) {
    super(`Migration ${filename} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "MigrationError";
    this.filename = filename;
  }
}

const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;

export async function loadMigrations(dir: string): Promise<Migration[]> {
  const names = (await readdir(dir)).filter((n) => MIGRATION_FILE.test(n)).sort();
  return Promise.all(names.map(async (filename) => ({ filename, sql: await readFile(path.join(dir, filename), "utf8") })));
}

export async function runMigrations(
  client: MigrationClient,
  migrations: Migration[],
  log: (line: string) => void = () => {},
): Promise<MigrationResult> {
  await client.query(
    "create table if not exists schema_migrations (filename text primary key, applied_at timestamptz not null default now())",
  );
  const { rows } = await client.query("select filename from schema_migrations");
  const done = new Set(rows.map((r) => String(r.filename)));
  const result: MigrationResult = { applied: [], skipped: [] };

  for (const m of [...migrations].sort((a, b) => a.filename.localeCompare(b.filename))) {
    if (done.has(m.filename)) {
      result.skipped.push(m.filename);
      log(`skip   ${m.filename}`);
      continue;
    }
    await client.query("begin");
    try {
      await client.query(m.sql);
      await client.query("insert into schema_migrations (filename) values ($1)", [m.filename]);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw new MigrationError(m.filename, err);
    }
    result.applied.push(m.filename);
    log(`apply  ${m.filename}`);
  }
  return result;
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    console.error("DATABASE_URL is not set. Run `vercel env pull .env.local` first (see README Setup).");
    process.exit(1);
  }
  const { Client } = await import("@neondatabase/serverless");
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const dir = fileURLToPath(new URL("../db/migrations/", import.meta.url));
    const result = await runMigrations(client, await loadMigrations(dir), (l) => console.log(l));
    console.log(`done: ${result.applied.length} applied, ${result.skipped.length} already applied`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
