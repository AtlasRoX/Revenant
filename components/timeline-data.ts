import { formatCount } from "./tombstone-text";

/** Pure data helpers for the Timeline (Requirement 12). */

export interface YearCount {
  year: number;
  count: number;
}

export function timelineEntries(counts: Record<string, number>): YearCount[] {
  return Object.entries(counts)
    .map(([year, count]) => ({ year: Number(year), count }))
    .filter((e) => Number.isInteger(e.year))
    .sort((a, b) => a.year - b.year);
}

/** "1,204 captures from 2004 to 2013, peaking in 2008." */
export function timelineSummary(counts: Record<string, number>, prime: number | null): string {
  const entries = timelineEntries(counts);
  const total = entries.reduce((s, e) => s + e.count, 0);
  if (entries.length === 0 || total === 0) return "No captures.";
  const noun = total === 1 ? "capture" : "captures";
  const first = entries[0]!.year;
  const last = entries.at(-1)!.year;
  const range = first === last ? `in ${first}` : `from ${first} to ${last}`;
  const peak = prime !== null && first !== last ? `, peaking in ${prime}` : "";
  return `${formatCount(total)} ${noun} ${range}${peak}.`;
}

/**
 * Which years get a visible label so they fit: the first, the last, the prime,
 * and every Nth year in between (N chosen so at most `maxLabels` are shown).
 */
export function labelYears(years: readonly number[], prime: number | null, maxLabels = 8): Set<number> {
  const labels = new Set<number>();
  if (years.length === 0) return labels;
  const step = Math.max(1, Math.ceil(years.length / Math.max(1, maxLabels - 1)));
  years.forEach((y, i) => {
    if (i % step === 0) labels.add(y);
  });
  labels.add(years[0]!);
  labels.add(years.at(-1)!);
  if (prime !== null && years.includes(prime)) labels.add(prime);
  return labels;
}

/** Minimum width per bar slot (8 px bar + 4 px gap); below this the chart scrolls instead of squashing. */
export const MIN_SLOT_PX = 12;

/** The chart's minimum width: bars flex to fill the card, and scroll only when they can't fit. */
export function chartMinWidth(yearCount: number): number {
  return Math.max(0, yearCount) * MIN_SLOT_PX;
}

/** Shown when the CDX row cap was hit, with the real cap (CDX_MAX_ROWS). */
export function truncationNote(maxRows: number): string {
  return `Counts cover only the first ${formatCount(maxRows)} captures; the site was captured even more often.`;
}

/** Bar height in percent of the busiest year; non-zero years get at least 2% so they stay visible. */
export function barHeight(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 0;
  return Math.max(2, Math.round((count / max) * 100));
}
