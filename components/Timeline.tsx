import { barHeight, labelYears, timelineEntries, timelineSummary } from "./timeline-data";
import { formatCount } from "./tombstone-text";

/** Captures per year, with the prime highlighted (Requirement 12). */

export interface TimelineProps {
  captureCountsByYear: Record<string, number>;
  prime: number | null;
  countsTruncated: boolean;
  maxRowsNote?: string;
}

export function Timeline({ captureCountsByYear, prime, countsTruncated, maxRowsNote = "the first 10,000" }: TimelineProps) {
  const entries = timelineEntries(captureCountsByYear);
  if (entries.length === 0) return null;
  const max = Math.max(...entries.map((e) => e.count));
  const labels = labelYears(
    entries.map((e) => e.year),
    prime,
  );
  const summary = timelineSummary(captureCountsByYear, prime);

  return (
    <figure className="mx-auto mt-10 w-full max-w-3xl rounded-lg border border-moss bg-stone p-6">
      <figcaption className="text-bone">
        <span className="font-display text-xl">Life in the archive</span>
        <span className="mt-1 block text-sm text-mist">{summary}</span>
        {countsTruncated && (
          <span className="mt-1 block text-sm text-candle">Counts cover only {maxRowsNote} captures; the site was captured even more often.</span>
        )}
      </figcaption>

      <div role="region" aria-label="Captures per year chart" tabIndex={0} className="mt-6 overflow-x-auto pb-2">
        <div aria-hidden="true" className="flex h-44 min-w-max items-end gap-1">
          {entries.map(({ year, count }) => {
            const isPrime = year === prime;
            return (
              <div key={year} className="flex w-4 flex-col items-center justify-end sm:w-6" style={{ height: "100%" }}>
                {isPrime && <span className="mb-1 text-xs font-semibold text-candle">Prime</span>}
                <div
                  className={`w-full rounded-t ${isPrime ? "bg-candle" : count > 0 ? "bg-ectoplasm/70" : "bg-transparent"}`}
                  style={{ height: `${barHeight(count, max)}%` }}
                  title={`${year}: ${formatCount(count)}`}
                />
              </div>
            );
          })}
        </div>
        <div aria-hidden="true" className="mt-1 flex min-w-max gap-1">
          {entries.map(({ year }) => (
            <span key={year} className="w-4 overflow-visible whitespace-nowrap text-center font-mono text-xs text-mist sm:w-6">
              {labels.has(year) ? `’${String(year).slice(2)}` : ""}
            </span>
          ))}
        </div>
      </div>

      <ul className="sr-only">
        {entries.map(({ year, count }) => (
          <li key={year}>
            {year}: {formatCount(count)} {count === 1 ? "capture" : "captures"}
            {year === prime ? " (prime)" : ""}
          </li>
        ))}
      </ul>
    </figure>
  );
}
