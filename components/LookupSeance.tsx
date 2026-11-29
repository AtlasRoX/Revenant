"use client";

import { useEffect, useState } from "react";
import { formatElapsed, visibleStages } from "./seance-stages";

/**
 * The séance log shown while /api/lookup runs. Stages appear as the real work
 * starts; an elapsed counter shows the wait is alive. Not a live region: the
 * page's single role="status" line announces only the start and the finish.
 */
export function LookupSeance() {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - start), 250);
    return () => clearInterval(timer);
  }, []);

  const stages = visibleStages(elapsed);
  return (
    <section aria-label="What Revenant is doing" className="mx-auto mt-8 w-full max-w-xl rounded-lg border border-moss bg-night/60 p-5 font-mono text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-sans text-base font-semibold text-bone">The séance</h2>
        <p className="tabular-nums text-mist">
          <span className="sr-only">Elapsed: </span>
          {formatElapsed(elapsed)}
        </p>
      </div>
      <ol className="mt-3 space-y-2">
        {stages.map((stage, i) => {
          const active = i === stages.length - 1;
          return (
            <li key={stage.id} className={`flex gap-3 motion-safe:animate-seance-in ${active ? "text-bone" : "text-mist"}`}>
              <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${active ? "bg-candle motion-safe:animate-pulse" : "bg-iron"}`} />
              <span>{stage.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
