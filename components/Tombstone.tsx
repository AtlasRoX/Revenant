import type { SiteStatus } from "@/lib/classify";
import { STATUS_META } from "./status-meta";
import { StatusIcon } from "./StatusIcon";
import { epitaph, formatCount, formatDate } from "./tombstone-text";

/** The status card (design-system.md: Tombstone = status card). Requirement 11. */

export interface TombstoneProps {
  host: string;
  status: SiteStatus;
  statusReason: string;
  born: string | null;
  died: string | null;
  captureCount: number;
}

const SHAPE = "rounded-t-[10rem] rounded-b-lg border-2 bg-stone px-6 pb-8 pt-14 text-center sm:px-10";

export function Tombstone({ host, status, statusReason, born, died, captureCount }: TombstoneProps) {
  const meta = STATUS_META[status];
  const headingId = `tomb-${host.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <article aria-labelledby={headingId} className={`${SHAPE} ${meta.borderClass} mx-auto w-full max-w-xl`}>
      <h1 id={headingId} className="break-words text-3xl text-bone sm:text-4xl">
        {host}
      </h1>

      <p className={`mt-4 inline-flex items-center gap-2 rounded-full border px-4 py-1 font-semibold ${meta.textClass} ${meta.borderClass}`}>
        <StatusIcon status={status} />
        <span>{meta.label}</span>
      </p>
      <p className="mt-2 text-sm text-mist">
        <span className="sr-only">{meta.meaning} </span>
        {statusReason}
      </p>

      <p className="mt-6 font-display text-xl text-bone">{epitaph({ host, status, born, died })}</p>

      {born && (
        <dl className="mx-auto mt-6 grid max-w-sm grid-cols-2 gap-4 text-left">
          <div>
            <dt className="text-xs uppercase tracking-wider text-mist">Born</dt>
            <dd className="font-mono text-bone">
              <time dateTime={born}>{formatDate(born)}</time>
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-mist">Last seen alive</dt>
            <dd className="font-mono text-bone">{died ? <time dateTime={died}>{formatDate(died)}</time> : "Unknown"}</dd>
          </div>
        </dl>
      )}
      {captureCount > 0 && (
        <p className="mt-4 text-sm text-mist">
          {formatCount(captureCount)} {captureCount === 1 ? "capture" : "captures"} in the Internet Archive
        </p>
      )}
    </article>
  );
}

/** Loading placeholder: same shape, the host as heading, decorative pulsing lines. */
export function TombstonePlaceholder({ host }: { host: string }) {
  return (
    <article aria-busy="true" aria-labelledby="tomb-placeholder" className={`${SHAPE} border-moss mx-auto w-full max-w-xl`}>
      <h1 id="tomb-placeholder" className="break-words text-3xl text-bone sm:text-4xl">
        {host}
      </h1>
      <div aria-hidden="true" className="mx-auto mt-6 flex max-w-sm flex-col items-center gap-3 motion-safe:animate-pulse">
        <div className="h-7 w-32 rounded-full bg-stone-raised" />
        <div className="h-4 w-56 rounded bg-stone-raised" />
        <div className="mt-4 h-6 w-64 rounded bg-stone-raised" />
        <div className="h-4 w-40 rounded bg-stone-raised" />
      </div>
    </article>
  );
}
