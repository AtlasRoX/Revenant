import "server-only";

import { del, get, put } from "@vercel/blob";

/**
 * The one place that talks to Vercel Blob (tech.md). The store is PRIVATE:
 * every call uses access "private", so reads need our server credentials.
 *
 * security.md rules enforced here:
 * - addRandomSuffix: true, so blob paths can't be guessed;
 * - contentType "application/octet-stream" for everything, so a blob URL opened
 *   directly never renders. The real media type lives in the database row and is
 *   sent by our own routes;
 * - returned URLs go into database rows only, never into an API response.
 *
 * Credentials are resolved by the SDK: token, then OIDC (VERCEL_OIDC_TOKEN +
 * BLOB_STORE_ID), then BLOB_READ_WRITE_TOKEN. We never read or pass the OIDC
 * token ourselves, so the SDK can refresh it.
 */

export const STORED_CONTENT_TYPE = "application/octet-stream";

export interface PutOptions {
  access: "private";
  addRandomSuffix: true;
  contentType: typeof STORED_CONTENT_TYPE;
}

export interface BlobClient {
  put(pathname: string, body: Buffer, options: PutOptions): Promise<{ url: string }>;
  get(url: string, options: { access: "private" }): Promise<{ statusCode: number; stream: ReadableStream<Uint8Array> | null } | null>;
  del(url: string): Promise<void>;
}

export const vercelBlob: BlobClient = {
  put: (pathname, body, options) => put(pathname, body, options),
  get: (url, options) => get(url, options),
  del: (url) => del(url),
};

export async function putObject(pathname: string, body: Uint8Array, client: BlobClient = vercelBlob): Promise<{ url: string }> {
  const result = await client.put(pathname, Buffer.from(body.buffer, body.byteOffset, body.byteLength), {
    access: "private",
    addRandomSuffix: true,
    contentType: STORED_CONTENT_TYPE,
  });
  return { url: result.url };
}

/** The blob's bytes, or null when it no longer exists. */
export async function getObject(url: string, client: BlobClient = vercelBlob): Promise<Uint8Array | null> {
  const result = await client.get(url, { access: "private" });
  if (result === null || result.statusCode !== 200 || result.stream === null) return null;
  return new Uint8Array(await new Response(result.stream).arrayBuffer());
}

export async function deleteObject(url: string, client: BlobClient = vercelBlob): Promise<void> {
  await client.del(url);
}
