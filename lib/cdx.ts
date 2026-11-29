/**
 * Wayback CDX parsing and life-span maths (Requirements 6.2, 7). Pure.
 */

export interface Capture {
  /** 14 digits, YYYYMMDDhhmmss (UTC). */
  timestamp: string;
  original: string;
  statuscode: string;
  mimetype: string;
  digest: string;
}

const REQUIRED = ["timestamp", "original", "statuscode", "mimetype", "digest"] as const;
const HTML_TYPES: ReadonlySet<string> = new Set(["text/html", "application/xhtml+xml"]);

/** True for a real calendar timestamp in Wayback's 14-digit format. */
export function isWaybackTimestamp(ts: string): boolean {
  if (!/^\d{14}$/.test(ts)) return false;
  const [y, mo, d, h, mi, s] = [ts.slice(0, 4), ts.slice(4, 6), ts.slice(6, 8), ts.slice(8, 10), ts.slice(10, 12), ts.slice(12, 14)].map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return false;
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** "20080615120000" → "2008-06-15T12:00:00Z". */
export function tsToIso(ts: string): string {
  if (!isWaybackTimestamp(ts)) throw new RangeError(`not a Wayback timestamp: ${ts}`);
  return `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}Z`;
}

/**
 * Parses `output=json` CDX: an array whose first element is the header row.
 * Columns are mapped by the header, never by position. Malformed rows are
 * skipped. Never throws.
 */
export function parseCdx(json: unknown): Capture[] {
  if (!Array.isArray(json) || json.length === 0) return [];
  const header = json[0];
  if (!Array.isArray(header) || !header.every((h) => typeof h === "string")) return [];
  const index = new Map<string, number>();
  header.forEach((name: string, i) => {
    if (!index.has(name)) index.set(name, i);
  });
  if (!REQUIRED.every((f) => index.has(f))) return [];

  const out: Capture[] = [];
  for (const row of json.slice(1)) {
    if (!Array.isArray(row) || !row.every((v) => typeof v === "string")) continue;
    const pick = (field: (typeof REQUIRED)[number]): string | undefined => row[index.get(field)!] as string | undefined;
    const capture = {
      timestamp: pick("timestamp"),
      original: pick("original"),
      statuscode: pick("statuscode"),
      mimetype: pick("mimetype"),
      digest: pick("digest"),
    };
    if (Object.values(capture).some((v) => v === undefined)) continue;
    if (!isWaybackTimestamp(capture.timestamp!)) continue;
    out.push(capture as Capture);
  }
  return out;
}

/** Parses a CDX response body; anything that isn't valid JSON is "no captures". */
export function parseCdxBody(body: Uint8Array): Capture[] {
  const text = new TextDecoder().decode(body).trim();
  if (text === "") return [];
  try {
    return parseCdx(JSON.parse(text));
  } catch {
    return [];
  }
}

export interface Lifespan {
  /** Earliest capture timestamp (14 digits), or null when there are none. */
  born: string | null;
  /** HTML captures, newest first: candidates for the Last Good Snapshot. */
  latestHtml: Capture[];
  /** Every year from the first to the last capture, zero-filled. */
  countsByYear: Record<string, number>;
  /** Year with the most captures; ties go to the earliest such year. */
  prime: number | null;
  total: number;
}

export function computeLifespan(captures: readonly Capture[]): Lifespan {
  if (captures.length === 0) return { born: null, latestHtml: [], countsByYear: {}, prime: null, total: 0 };

  let born = captures[0]!.timestamp;
  let last = born;
  const perYear = new Map<number, number>();
  for (const c of captures) {
    if (c.timestamp < born) born = c.timestamp;
    if (c.timestamp > last) last = c.timestamp;
    const year = Number(c.timestamp.slice(0, 4));
    perYear.set(year, (perYear.get(year) ?? 0) + 1);
  }

  const firstYear = Number(born.slice(0, 4));
  const lastYear = Number(last.slice(0, 4));
  const countsByYear: Record<string, number> = {};
  let prime = firstYear;
  let best = -1;
  for (let y = firstYear; y <= lastYear; y++) {
    const count = perYear.get(y) ?? 0;
    countsByYear[String(y)] = count;
    if (count > best) {
      best = count;
      prime = y;
    }
  }

  const latestHtml = captures
    .filter((c) => HTML_TYPES.has(c.mimetype.toLowerCase().split(";")[0]!.trim()))
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));

  return { born, latestHtml, countsByYear, prime, total: captures.length };
}

/** Merges capture lists by timestamp + digest, sorted oldest first. */
export function mergeCaptures(...lists: readonly Capture[][]): Capture[] {
  const seen = new Map<string, Capture>();
  for (const list of lists) for (const c of list) seen.set(`${c.timestamp}|${c.digest}`, c);
  return [...seen.values()].sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
}
