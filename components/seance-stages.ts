/**
 * What the lookup is doing while the user waits (the séance log on the tomb page).
 *
 * Honest by construction: these are the real steps of lib/lookup.ts, revealed
 * roughly when each one starts (the live check and the index search start at
 * once; the latest-capture fetch starts after the fast index query, ~1.5 s).
 * They never claim a step has finished or show a result. Pure.
 */

export interface SeanceStage {
  id: "live" | "index" | "latest" | "slow";
  text: string;
  /** Milliseconds after the lookup starts when this line appears. */
  startsAtMs: number;
}

export const SEANCE_STAGES: readonly SeanceStage[] = [
  { id: "live", text: "Knocking on the door (checking the live site)…", startsAtMs: 0 },
  { id: "index", text: "Searching the Archive’s index — big sites take ~10 s…", startsAtMs: 600 },
  { id: "latest", text: "Reading the last words (latest capture)…", startsAtMs: 1_500 },
  { id: "slow", text: "Still listening — the Archive is slow right now…", startsAtMs: 12_000 },
];

/** The lines visible after `elapsedMs`, oldest first. The last one is the active line. */
export function visibleStages(elapsedMs: number, stages: readonly SeanceStage[] = SEANCE_STAGES): SeanceStage[] {
  const t = Math.max(0, elapsedMs);
  return stages.filter((s) => s.startsAtMs <= t);
}

/** "0 s", "7 s", "1 min 5 s". */
export function formatElapsed(elapsedMs: number): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1000));
  if (total < 60) return `${total} s`;
  return `${Math.floor(total / 60)} min ${total % 60} s`;
}
