import { describe, expect, it, vi } from "vitest";
import { runAfterResponse } from "@/lib/background";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("runAfterResponse", () => {
  it("hands the task to after() without running it immediately", async () => {
    const scheduled: (() => Promise<void>)[] = [];
    const task = vi.fn(async () => {});
    runAfterResponse("cache write", task, { after: (t) => scheduled.push(t) });
    expect(task).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]!();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("falls back to fire-and-forget when after() throws (outside a request)", async () => {
    const task = vi.fn(async () => {});
    runAfterResponse("cache write", task, {
      after: () => {
        throw new Error("`after` was called outside a request scope");
      },
    });
    await tick();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("uses next/server's real after() and still runs the task outside a request", async () => {
    const task = vi.fn(async () => {});
    runAfterResponse("real after", task, { warn: vi.fn() });
    await tick();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("logs a failing task instead of throwing", async () => {
    const warn = vi.fn();
    const boom = new Error("blob upload failed");
    const scheduled: (() => Promise<void>)[] = [];
    runAfterResponse("cache write abc", async () => { throw boom; }, { after: (t) => scheduled.push(t), warn });
    await expect(scheduled[0]!()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[background] cache write abc failed", boom);
  });

  it("logs a failing task in the fallback path too", async () => {
    const warn = vi.fn();
    runAfterResponse("x", async () => { throw new Error("nope"); }, { after: () => { throw new Error("no scope"); }, warn });
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
