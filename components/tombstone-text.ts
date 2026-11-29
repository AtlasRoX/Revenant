import type { SiteStatus } from "@/lib/classify";

/** Pure text helpers for the Tombstone card (Requirement 11). */

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function yearOf(iso: string | null): number | null {
  if (!iso) return null;
  const y = Number(iso.slice(0, 4));
  return Number.isInteger(y) ? y : null;
}

const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** "2004-03-12T10:15:30Z" → "12 March 2004" (UTC, so server and browser agree). */
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

function lifespan(born: number | null, died: number | null): string | null {
  if (born === null) return null;
  if (died === null || died === born) return String(born);
  return `${born}–${died}`;
}

export interface EpitaphInput {
  host: string;
  status: SiteStatus;
  born: string | null;
  died: string | null;
}

export function epitaph({ host, status, born, died }: EpitaphInput): string {
  const bornYear = yearOf(born);
  if (status === "alive") {
    return bornYear === null
      ? `${host} still walks among the living.`
      : `${host} still walks among the living (archived since ${bornYear}).`;
  }
  const span = lifespan(bornYear, yearOf(died));
  const base = span ? `Here lies ${host}, ${span}.` : `Here lies ${host}.`;
  return status === "possessed" ? `${base} Something else lives here now.` : base;
}

export function totalCaptures(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

const NUMBER = new Intl.NumberFormat("en-US");
export const formatCount = (n: number): string => NUMBER.format(n);
