/**
 * Parked-domain detection (Requirement 5.2). Pure.
 * The lists started from memory; each entry has a test, and real parked pages
 * found while testing should be added to tests/fixtures/live/.
 */

/** Nameserver suffixes used by parking services (e.g. ns1.sedoparking.com). */
export const PARKING_NS_SUFFIXES: readonly string[] = [
  "sedoparking.com",
  "bodis.com",
  "parkingcrew.net",
  "above.com",
  "dan.com",
  "afternic.com",
  "hugedomains.com",
  "parklogic.com",
];

/** Hosts a parked domain redirects to (final URL host). */
export const PARKING_HOSTS: readonly string[] = [
  "sedo.com",
  "dan.com",
  "afternic.com",
  "hugedomains.com",
  "bodis.com",
  "parkingcrew.net",
  "buydomains.com",
  "undeveloped.com",
  "domainmarket.com",
];

/** Case-insensitive markers matched against visible text. */
export const PARKING_TEXT_MARKERS: readonly RegExp[] = [
  // "domain for sale", "domain name is for sale", "the domain example.com may be for sale"
  /\bdomain(?: name)?(?: [a-z0-9-]+(?:\.[a-z0-9-]+)+)? (?:is |may be )?for sale\b/i,
  /\bbuy this domain\b/i,
  /\bthis domain (?:is|has been) parked\b/i,
  /\bparked (?:free|domain)\b/i,
  /\binquire about this domain\b/i,
  /\bmake an offer on this domain\b/i,
];

const cleanHost = (h: string) => h.trim().toLowerCase().replace(/\.+$/, "");

function matchSuffix(host: string, suffixes: readonly string[]): string | null {
  const h = cleanHost(host);
  return suffixes.find((s) => h === s || h.endsWith(`.${s}`)) ?? null;
}

/** The parking service a nameserver set belongs to, or null. */
export function isParkingNs(nameservers: readonly string[]): string | null {
  for (const ns of nameservers) {
    const hit = matchSuffix(ns, PARKING_NS_SUFFIXES);
    if (hit) return hit;
  }
  return null;
}

/** The parking marketplace a final URL host belongs to, or null. */
export function isParkingHost(hostname: string): string | null {
  return matchSuffix(hostname, PARKING_HOSTS);
}

export function isParkingText(text: string): boolean {
  return PARKING_TEXT_MARKERS.some((re) => re.test(text));
}
