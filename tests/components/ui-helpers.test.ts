import { describe, expect, it } from "vitest";
import { STATUS_META } from "@/components/status-meta";
import { barHeight, chartMinWidth, labelYears, timelineEntries, timelineSummary, truncationNote } from "@/components/timeline-data";
import {
  announcement,
  errorView,
  failureFrom,
  initialTombState,
  readyView,
  tombReducer,
  type TombState,
} from "@/components/tomb-view-state";
import { epitaph, formatCount, formatDate, hostOf, totalCaptures, yearOf } from "@/components/tombstone-text";
import type { LookupResult } from "@/lib/lookup";

const RESULT: LookupResult = {
  normalizedUrl: "http://geocities.com/",
  slug: "geocities.com",
  status: "possessed",
  statusReason: "Now redirects to www.yahoo.com",
  similarity: 0,
  born: "1996-10-22T17:32:45Z",
  died: "2019-06-13T08:46:34Z",
  prime: 2016,
  captureCountsByYear: { "1996": 10, "1997": 16, "1998": 0 },
  countsTruncated: false,
  bestSnapshotTs: "20190613084634",
  archive: "ok",
};

describe("status meta", () => {
  it("gives every status a label, a meaning and token colors", () => {
    for (const [status, meta] of Object.entries(STATUS_META)) {
      expect(meta.label.toLowerCase()).toBe(status);
      expect(meta.meaning.length).toBeGreaterThan(5);
      expect(meta.textClass).toMatch(/^text-(ectoplasm|blood|mist|candle|spirit)$/);
      expect(meta.borderClass).toMatch(/^border-(ectoplasm|blood|mist|candle|spirit)$/);
    }
  });
});

describe("tombstone text", () => {
  it.each([
    ["dead", "Here lies geocities.com, 1996–2019."],
    ["buried", "Here lies geocities.com, 1996–2019."],
    ["parked", "Here lies geocities.com, 1996–2019."],
    ["possessed", "Here lies geocities.com, 1996–2019. Something else lives here now."],
    ["alive", "geocities.com still walks among the living (archived since 1996)."],
  ] as const)("epitaph for %s", (status, text) => {
    expect(epitaph({ host: "geocities.com", status, born: RESULT.born, died: RESULT.died })).toBe(text);
  });

  it("handles missing and same-year dates", () => {
    expect(epitaph({ host: "a.com", status: "dead", born: null, died: null })).toBe("Here lies a.com.");
    expect(epitaph({ host: "a.com", status: "dead", born: "2004-01-01T00:00:00Z", died: "2004-12-01T00:00:00Z" })).toBe("Here lies a.com, 2004.");
    expect(epitaph({ host: "a.com", status: "alive", born: null, died: null })).toBe("a.com still walks among the living.");
  });

  it("formats dates in UTC and counts", () => {
    expect(formatDate("2004-03-12T23:59:59Z")).toBe("12 March 2004");
    expect(yearOf("1996-10-22T17:32:45Z")).toBe(1996);
    expect(yearOf(null)).toBeNull();
    expect(hostOf("https://www.example.com/a")).toBe("www.example.com");
    expect(totalCaptures({ "1996": 10, "1997": 16 })).toBe(26);
    expect(formatCount(1204)).toBe("1,204");
  });
});

describe("timeline data", () => {
  it("sorts entries by year", () => {
    expect(timelineEntries({ "2001": 3, "1999": 1 })).toEqual([{ year: 1999, count: 1 }, { year: 2001, count: 3 }]);
  });

  it.each([
    [{ "2004": 400, "2008": 804 }, 2008, "1,204 captures from 2004 to 2008, peaking in 2008."],
    [{ "2004": 1 }, 2004, "1 capture in 2004."],
    [{ "2004": 3 }, 2004, "3 captures in 2004."],
    [{}, null, "No captures."],
  ])("summary %#", (counts, prime, text) => {
    expect(timelineSummary(counts, prime)).toBe(text);
  });

  it("labels first, last, prime and evenly spaced years, at most about maxLabels", () => {
    const years = Array.from({ length: 29 }, (_, i) => 1996 + i);
    const labels = labelYears(years, 2016, 8);
    expect(labels.has(1996)).toBe(true);
    expect(labels.has(2024)).toBe(true);
    expect(labels.has(2016)).toBe(true);
    expect(labels.size).toBeLessThanOrEqual(10);
    expect(labelYears([2004], 2004)).toEqual(new Set([2004]));
    expect(labelYears([], null).size).toBe(0);
  });

  it("sizes the chart so bars flex to fill, and only scroll below 12 px per year", () => {
    expect(chartMinWidth(29)).toBe(348); // fits a 768 px card without scrolling
    expect(chartMinWidth(0)).toBe(0);
  });

  it("uses the real CDX_MAX_ROWS in the truncation note", () => {
    expect(truncationNote(10_000)).toBe("Counts cover only the first 10,000 captures; the site was captured even more often.");
    expect(truncationNote(2_500)).toContain("first 2,500 captures");
  });

  it("scales bar heights, keeping small non-zero years visible", () => {
    expect(barHeight(379, 379)).toBe(100);
    expect(barHeight(1, 379)).toBe(2);
    expect(barHeight(0, 379)).toBe(0);
    expect(barHeight(5, 0)).toBe(0);
  });
});

describe("tomb view state", () => {
  it("moves loading → ready → loading (retry) → error", () => {
    let s: TombState = initialTombState;
    s = tombReducer(s, { type: "success", result: RESULT });
    expect(s).toEqual({ kind: "ready", result: RESULT });
    s = tombReducer(s, { type: "start" });
    expect(s).toEqual({ kind: "loading" });
    s = tombReducer(s, failureFrom(503, {}, null));
    expect(s).toMatchObject({ kind: "error", status: 503, code: "INTERNAL" });
  });

  it.each([
    [{ archive: "ok" }, "full"],
    [{ archive: "stale" }, "stale"],
    [{ archive: "unavailable", born: null }, "unavailable"],
    [{ archive: "ok", born: null }, "empty"],
  ] as const)("ready view for %j is %s", (over, view) => {
    expect(readyView({ ...RESULT, ...over })).toBe(view);
  });

  it("never shows 'No remains found' when the Archive didn't answer", () => {
    expect(readyView({ ...RESULT, archive: "unavailable", born: null })).not.toBe("empty");
  });

  it("maps API errors to views and keeps server messages only for 4xx", () => {
    const bad = failureFrom(400, { error: { code: "BLOCKED_TARGET", message: "That address points to a private network." } }, null);
    expect(bad).toMatchObject({ code: "BLOCKED_TARGET", message: "That address points to a private network." });
    expect(errorView({ kind: "error", ...bad })).toBe("bad-request");
    const limited = failureFrom(429, { error: { code: "RATE_LIMITED", message: "Too many lookups. Try again in 42 seconds." } }, "42");
    expect(limited.retryAfterSeconds).toBe(42);
    expect(errorView({ kind: "error", ...limited })).toBe("rate-limited");
    const internal = failureFrom(500, { error: { code: "INTERNAL", message: "stack trace here" } }, null);
    expect(internal.message).toBe("Something went wrong while searching the archive.");
    expect(errorView({ kind: "error", ...internal })).toBe("generic");
    expect(failureFrom(0, null, null)).toMatchObject({ code: "INTERNAL", retryAfterSeconds: null });
  });

  it("announces each state in plain words", () => {
    expect(announcement({ kind: "loading" }, "a.com")).toBe("Searching the archive…");
    expect(announcement({ kind: "ready", result: RESULT }, "geocities.com")).toBe("Found the grave of geocities.com.");
    expect(announcement({ kind: "ready", result: { ...RESULT, born: null } }, "a.com")).toBe("No remains of a.com found in the archive.");
    expect(announcement({ kind: "ready", result: { ...RESULT, archive: "unavailable" } }, "a.com")).toMatch(/isn't responding/);
  });
});
