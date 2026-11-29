import { describe, expect, it, vi } from "vitest";
import { createVercelBlob, deleteObject, getObject, putObject, STORED_CONTENT_TYPE, type BlobClient, type PutOptions } from "@/lib/storage";

function fakeBlob() {
  const store = new Map<string, Uint8Array>();
  const puts: { pathname: string; options: PutOptions }[] = [];
  let n = 0;
  const client: BlobClient = {
    async put(pathname, body, options) {
      puts.push({ pathname, options });
      const url = `https://fake.private.blob.vercel-storage.com/${pathname}-${++n}`;
      store.set(url, new Uint8Array(body));
      return { url };
    },
    async get(url) {
      const bytes = store.get(url);
      if (!bytes) return null;
      return { statusCode: 200, stream: new Response(new Uint8Array(bytes)).body };
    },
    async del(url) {
      store.delete(url);
    },
  };
  return { client, puts, store };
}

const sdk = vi.hoisted(() => ({
  put: vi.fn(async (pathname: string) => ({ url: `https://s.private.blob.vercel-storage.com/${pathname}-x` })),
  get: vi.fn(async () => null),
  del: vi.fn(async () => {}),
}));
vi.mock("@vercel/blob", () => sdk);

describe("createVercelBlob credentials", () => {
  it("passes BLOB_READ_WRITE_TOKEN explicitly so a local VERCEL_OIDC_TOKEN can't take over", async () => {
    const client = createVercelBlob(() => "vercel_blob_rw_test");
    await client.put("p", Buffer.from([1]), { access: "private", addRandomSuffix: true, contentType: STORED_CONTENT_TYPE });
    await client.get("u", { access: "private" });
    await client.del("u");
    expect(sdk.put).toHaveBeenLastCalledWith("p", expect.any(Buffer), expect.objectContaining({ access: "private", token: "vercel_blob_rw_test" }));
    expect(sdk.get).toHaveBeenLastCalledWith("u", { access: "private", token: "vercel_blob_rw_test" });
    expect(sdk.del).toHaveBeenLastCalledWith("u", { token: "vercel_blob_rw_test" });
  });

  it("leaves credentials to the SDK (OIDC) when there is no read-write token", async () => {
    const client = createVercelBlob(() => undefined);
    await client.get("u", { access: "private" });
    expect(sdk.get).toHaveBeenLastCalledWith("u", { access: "private" });
  });
});

describe("storage", () => {
  it("always stores privately, with a random suffix and as octet-stream", async () => {
    const { client, puts } = fakeBlob();
    await putObject("wayback/abc", new TextEncoder().encode("<html>"), client);
    await putObject("sites/x/index.html", new Uint8Array([1, 2, 3]), client);
    for (const p of puts) {
      expect(p.options).toEqual({ access: "private", addRandomSuffix: true, contentType: STORED_CONTENT_TYPE });
    }
    expect(STORED_CONTENT_TYPE).toBe("application/octet-stream");
  });

  it("round-trips bytes exactly, including a subarray view", async () => {
    const { client } = fakeBlob();
    const backing = new Uint8Array([9, 9, 1, 2, 3, 9]);
    const { url } = await putObject("p", backing.subarray(2, 5), client);
    expect(await getObject(url, client)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("returns null for a missing blob or a non-200 result", async () => {
    const { client } = fakeBlob();
    expect(await getObject("https://fake.private.blob.vercel-storage.com/nope", client)).toBeNull();
    const notModified: BlobClient = { ...client, get: async () => ({ statusCode: 304, stream: null }) };
    expect(await getObject("u", notModified)).toBeNull();
  });

  it("deletes a blob", async () => {
    const { client } = fakeBlob();
    const { url } = await putObject("p", new Uint8Array([1]), client);
    await deleteObject(url, client);
    expect(await getObject(url, client)).toBeNull();
  });
});
