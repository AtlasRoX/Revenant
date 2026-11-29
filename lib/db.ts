import "server-only";

import { neon } from "@neondatabase/serverless";
import { env } from "./env";

/**
 * The one place that talks to Neon (tech.md). Queries are tagged templates only:
 * values always travel as parameters, never inside the SQL text.
 * Rows are mapped from snake_case to camelCase here and nowhere else.
 */

export type Row = Record<string, unknown>;
export type Sql = (strings: TemplateStringsArray, ...params: unknown[]) => Promise<Row[]>;

let client: Sql | undefined;

/** Lazy Neon client over HTTP, or null when DATABASE_URL is missing in development. */
export function getSql(): Sql | null {
  if (client) return client;
  const url = env.databaseUrl();
  if (url === null) return null;
  client = neon(url) as unknown as Sql;
  return client;
}

/** For tests: drop the cached client. */
export function resetSqlForTests(): void {
  client = undefined;
}

// ---------------------------------------------------------------------------
// wayback_cache
// ---------------------------------------------------------------------------

export interface WaybackCacheRow {
  key: string;
  requestUrl: string;
  status: number;
  contentType: string | null;
  finalUrl: string;
  /** Private Vercel Blob URL. Never put this in an API response (security.md). */
  bodyRef: string;
  fetchedAt: Date;
}

function asString(row: Row, column: string): string {
  const v = row[column];
  if (typeof v !== "string") throw new TypeError(`wayback_cache.${column} is not a string`);
  return v;
}

export function mapCacheRow(row: Row): WaybackCacheRow {
  const status = Number(row.status);
  if (!Number.isInteger(status)) throw new TypeError("wayback_cache.status is not an integer");
  const fetched = row.fetched_at;
  const fetchedAt = fetched instanceof Date ? fetched : new Date(String(fetched));
  if (Number.isNaN(fetchedAt.getTime())) throw new TypeError("wayback_cache.fetched_at is not a timestamp");
  const contentType = row.content_type;
  return {
    key: asString(row, "key"),
    requestUrl: asString(row, "request_url"),
    status,
    contentType: typeof contentType === "string" ? contentType : null,
    finalUrl: asString(row, "final_url"),
    bodyRef: asString(row, "body_ref"),
    fetchedAt,
  };
}

export async function getCacheRow(sql: Sql, key: string): Promise<WaybackCacheRow | null> {
  const rows = await sql`
    select key, request_url, status, content_type, final_url, body_ref, fetched_at
    from wayback_cache
    where key = ${key}`;
  const first = rows[0];
  return first ? mapCacheRow(first) : null;
}

export async function upsertCacheRow(sql: Sql, row: Omit<WaybackCacheRow, "fetchedAt">): Promise<void> {
  await sql`
    insert into wayback_cache (key, request_url, status, content_type, final_url, body_ref, fetched_at)
    values (${row.key}, ${row.requestUrl}, ${row.status}, ${row.contentType}, ${row.finalUrl}, ${row.bodyRef}, now())
    on conflict (key) do update set
      request_url  = excluded.request_url,
      status       = excluded.status,
      content_type = excluded.content_type,
      final_url    = excluded.final_url,
      body_ref     = excluded.body_ref,
      fetched_at   = now()`;
}
