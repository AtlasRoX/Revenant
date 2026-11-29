import fc from "fast-check";
import { describe, expect, it } from "vitest";

describe("test setup", () => {
  it("resolves the server-only stub", async () => {
    await expect(import("server-only")).resolves.toBeDefined();
  });

  it("runs fast-check properties", () => {
    fc.assert(fc.property(fc.integer(), (n) => n + 0 === n));
  });
});
