import { describe, expect, it } from "vitest";
import { BodyTooLargeError, declaredTooLarge, readLimited } from "@/lib/stream";

function chunked(chunks: Uint8Array[], onCancel?: () => void) {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[i++];
      if (next) controller.enqueue(next);
      else controller.close();
    },
    cancel: onCancel,
  });
}

describe("readLimited", () => {
  it("concatenates chunks up to and including the cap", async () => {
    const body = chunked([new Uint8Array([1, 2]), new Uint8Array([3]), new Uint8Array([4, 5])]);
    expect(await readLimited(body, 5)).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });

  it("throws BodyTooLargeError and cancels the stream once the cap is crossed", async () => {
    let cancelled = false;
    const body = chunked([new Uint8Array(4), new Uint8Array(4), new Uint8Array(4)], () => (cancelled = true));
    await expect(readLimited(body, 6)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(cancelled).toBe(true);
  });

  it("returns an empty array for a null body", async () => {
    expect(await readLimited(null, 10)).toEqual(new Uint8Array(0));
  });
});

describe("declaredTooLarge", () => {
  it("compares Content-Length with the cap and ignores missing or bogus values", () => {
    expect(declaredTooLarge(new Headers({ "content-length": "11" }), 10)).toBe(true);
    expect(declaredTooLarge(new Headers({ "content-length": "10" }), 10)).toBe(false);
    expect(declaredTooLarge(new Headers(), 10)).toBe(false);
    expect(declaredTooLarge(new Headers({ "content-length": "lots" }), 10)).toBe(false);
  });
});
