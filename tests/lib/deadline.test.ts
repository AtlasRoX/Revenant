import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeadline, SAFETY_MARGIN_MS } from "@/lib/deadline";

describe("createDeadline", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports the remaining time and never goes negative", () => {
    const d = createDeadline(20_000);
    expect(d.remaining()).toBe(20_000);
    vi.advanceTimersByTime(7_500);
    expect(d.remaining()).toBe(12_500);
    vi.advanceTimersByTime(30_000);
    expect(d.remaining()).toBe(0);
  });

  it("canFit keeps the safety margin", () => {
    const d = createDeadline(5_000);
    expect(d.canFit(5_000 - SAFETY_MARGIN_MS)).toBe(true);
    expect(d.canFit(5_000 - SAFETY_MARGIN_MS + 1)).toBe(false);
    vi.advanceTimersByTime(4_000);
    expect(d.canFit(500)).toBe(true);
    expect(d.canFit(501)).toBe(false);
    expect(d.canFit(-100)).toBe(true); // negative work counts as zero
  });

  it("aborts the signal with a TimeoutError at the deadline", () => {
    const d = createDeadline(1_000);
    const onAbort = vi.fn();
    d.signal.addEventListener("abort", onAbort);
    vi.advanceTimersByTime(999);
    expect(d.signal.aborted).toBe(false);
    expect(d.expired()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(d.signal.aborted).toBe(true);
    expect(d.expired()).toBe(true);
    expect((d.signal.reason as DOMException).name).toBe("TimeoutError");
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it("dispose stops the timer", () => {
    const d = createDeadline(1_000);
    d.dispose();
    vi.advanceTimersByTime(5_000);
    expect(d.signal.aborted).toBe(false);
  });

  it("accepts an injected clock and timer", () => {
    let t = 0;
    let fire: (() => void) | undefined;
    const d = createDeadline(100, { now: () => t, setTimer: (fn) => ((fire = fn), { clear() {} }) });
    t = 60;
    expect(d.remaining()).toBe(40);
    fire?.();
    expect(d.signal.aborted).toBe(true);
  });

  it("rejects invalid budgets", () => {
    expect(() => createDeadline(-1)).toThrow(RangeError);
    expect(() => createDeadline(Number.NaN)).toThrow(RangeError);
  });
});
