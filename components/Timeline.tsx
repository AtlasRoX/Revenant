import { barHeight, chartMinWidth, labelYears, timelineEntries, timelineSummary, truncationNote } from "./timeline-data";
import { formatCount } from "./tombstone-text";

/** Captures per year, with the prime highlighted (Requirement 12). */

export interface TimelineProps {
  captureCountsByYear: Record<string, number>;
  prime: number | null;
  countsTruncated: boolean;
  /** CDX_MAX_ROWS, for the truncation note. */
  maxRows: number;
}

// Each year gets one flexible slot; bars and labels share the same slot widths so they line up.
const SLOT = "flex min-w-2 max-w-16 flex-1";

export function Timeline({ captureCountsByYear, prime, countsTruncated, maxRows }: TimelineProps) {
  const entries = timelineEntries(captureCountsByYear);
  if (entries.length === 0) return null;
  const max = Math.max(...entries.map((e) => e.count));
  const labels = labelYears(
    entries.map((e) => e.year),
    prime,
  );
  const minWidth = `${chartMinWidth(entries.length)}px`;

  return (
    <figure className="mx-auto mt-10 w-full max-w-3xl rounded-lg border border-moss bg-stone p-6">
      <figcaption className="text-bone">
        <span className="font-display text-xl">Life in the archive</span>
        <span className="mt-1 block text-sm text-mist">{timelineSummary(captureCountsByYear, prime)}</span>
        {countsTruncated && <span className="mt-1 block text-sm text-candle">{truncationNote(maxRows)}</span>}
      </figcaption>

      <div role="region" aria-label="Captures per year chart" tabIndex={0} className="mt-6 overflow-x-auto pb-2">
        <div aria-hidden="true" className="flex h-44 w-full items-end justify-center gap-1" style={{ minWidth }}>
          {entries.map(({ year, count }) => {
            const isPrime = year === prime;
            return (
              <div key={year} className={`${SLOT} h-full flex-col items-stretch justify-end`}>
                {isPrime && <span className="mb-1 text-center text-xs font-semibold text-candle">Prime</span>}
                <div
                  className={`w-full rounded-t ${isPrime ? "bg-candle" : count > 0 ? "bg-ectoplasm/70" : "bg-transparent"}`}
                  style={{ height: `${barHeight(count, max)}%` }}
                  title={`${year}: ${formatCount(count)}`}
                />
              </div>
            );
          })}
        </div>
        <div aria-hidden="true" className="mt-1 flex w-full justify-center gap-1" style={{ minWidth }}>
          {entries.map(({ year }) => (
            <span key={year} className={`${SLOT} justify-center overflow-visible whitespace-nowrap font-mono text-xs text-mist`}>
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
