import "server-only";

import { computeLifespan, tsToIso, type Capture } from "./cdx";
import { classify, type LiveObservation, type SiteStatus } from "./classify";
import { createDeadline, type Deadline } from "./deadline";
import { env, type AppConfig } from "./env";
import { decodeBody, visibleText } from "./html-text";
import { isParkingText } from "./parking";
import { checkLive } from "./status";
import { encodeSlug } from "./url";
import {
  ArchiveUnavailableError,
  getCaptures,
  getRawCapture,
  MIN_REQUEST_MS,
  type CaptureHistory,
  type CaptureOptions,
  type WaybackDeps,
  type WaybackOptions,
  type WaybackResponse,
} from "./wayback";

/**
 * The tombstone for one Normalized URL (Requirements 4, 7, 9).
 * Never fails because of the Archive or the deadline: the live status is always
 * present, and `archive` says how much history could be obtained.
 */

export type ArchiveState = "ok" | "stale" | "unavailable";

export interface LookupResult {
  normalizedUrl: string;
  slug: string;
  status: SiteStatus;
  statusReason: string;
  similarity: number | null;
  /** ISO 8601 UTC. */
  born: string | null;
  died: string | null;
  prime: number | null;
  captureCountsByYear: Record<string, number>;
  countsTruncated: boolean;
  /** 14-digit Wayback timestamp of the Last Good Snapshot. */
  bestSnapshotTs: string | null;
  archive: ArchiveState;
}

/** At most this many recent captures are fetched to find one that isn't a parking page (7.2). */
export const LAST_GOOD_MAX_CHECKS = 2;
/** Wayback requests inside a lookup retry at most once (9.7). */
export const LOOKUP_MAX_ATTEMPTS = 2;

export interface LookupDeps {
  checkLive?: (url: string, signal: AbortSignal) => Promise<LiveObservation>;
  getCaptures?: (url: string, opts: CaptureOptions) => Promise<CaptureHistory>;
  getRawCapture?: (timestamp: string, original: string, opts: Omit<WaybackOptions, "ttl">) => Promise<WaybackResponse>;
  /** Passed to the real Wayback functions when the two above aren't overridden. */
  wayback?: WaybackDeps;
  config?: Pick<AppConfig, "lookupDeadlineMs" | "possessedThreshold" | "cdxMaxRows">;
  /** For tests; created from config.lookupDeadlineMs otherwise. */
  deadline?: Deadline;
}

interface LastGood {
  capture: Capture | null;
  text: string | null;
}

async function findLastGoodSnapshot(
  candidates: readonly Capture[],
  deadline: Deadline,
  fetchRaw: NonNullable<LookupDeps["getRawCapture"]>,
): Promise<LastGood> {
  // Fallback for every early exit (7.3): the latest HTML capture, unverified.
  const fallback: LastGood = { capture: candidates[0] ?? null, text: null };
  for (const candidate of candidates.slice(0, LAST_GOOD_MAX_CHECKS)) {
    if (!deadline.canFit(MIN_REQUEST_MS)) return fallback;
    let raw: WaybackResponse;
    try {
      raw = await fetchRaw(candidate.timestamp, candidate.original, { deadline, maxAttempts: LOOKUP_MAX_ATTEMPTS });
    } catch (err) {
      if (err instanceof ArchiveUnavailableError) return { capture: candidate, text: null }; // accept unverified
      throw err;
    }
    if (raw.status !== 200) return { capture: candidate, text: null };
    const text = visibleText(decodeBody(raw.body, raw.contentType));
    if (isParkingText(text)) continue; // the domain was already parked when this was captured: step back
    return { capture: candidate, text };
  }
  return fallback;
}

export async function lookup(normalizedUrl: string, deps: LookupDeps = {}): Promise<LookupResult> {
  const config = deps.config ?? env.config();
  const deadline = deps.deadline ?? createDeadline(config.lookupDeadlineMs);
  const live = deps.checkLive ?? ((url, signal) => checkLive(url, {}, { signal }));
  const captures = deps.getCaptures ?? ((url, opts) => getCaptures(url, opts, deps.wayback));
  const raw = deps.getRawCapture ?? ((ts, original, opts) => getRawCapture(ts, original, opts, deps.wayback));

  try {
    const [liveResult, historyResult] = await Promise.allSettled([
      live(normalizedUrl, deadline.signal),
      captures(normalizedUrl, { deadline, maxAttempts: LOOKUP_MAX_ATTEMPTS, maxRows: config.cdxMaxRows }),
    ]);

    const observation: LiveObservation =
      liveResult.status === "fulfilled" ? liveResult.value : { kind: "error", code: "NETWORK_ERROR" };

    let archive: ArchiveState;
    let history: CaptureHistory | null = null;
    if (historyResult.status === "fulfilled") {
      history = historyResult.value;
      archive = history.source === "stale" ? "stale" : "ok";
    } else if (historyResult.reason instanceof ArchiveUnavailableError) {
      archive = "unavailable";
    } else {
      throw historyResult.reason; // a bug or misconfiguration, not the Archive
    }

    const life = computeLifespan(history?.captures ?? []);
    // No HTML capture at all (e.g. a PDF URL): fall back to the newest capture of any type for the dates.
    const candidates = life.latestHtml.length > 0 ? life.latestHtml : [...(history?.captures ?? [])].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)).slice(0, 1);
    const lastGood = history ? await findLastGoodSnapshot(candidates, deadline, raw) : { capture: null, text: null };

    const c = classify(observation, lastGood.text, config.possessedThreshold);

    return {
      normalizedUrl,
      slug: encodeSlug(normalizedUrl),
      status: c.status,
      statusReason: c.reason,
      similarity: c.similarity,
      born: life.born ? tsToIso(life.born) : null,
      died: lastGood.capture ? tsToIso(lastGood.capture.timestamp) : null,
      prime: life.prime,
      captureCountsByYear: life.countsByYear,
      countsTruncated: history?.truncated ?? false,
      bestSnapshotTs: lastGood.capture?.timestamp ?? null,
      archive,
    };
  } finally {
    if (!deps.deadline) deadline.dispose();
  }
}
