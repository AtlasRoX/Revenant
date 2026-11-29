import { getDomain } from "tldts";

/**
 * Registrable domain via the Public Suffix List: `www.foo.co.uk` → `foo.co.uk`.
 * null for IP literals and bare public suffixes. Pure.
 */
export function registrableDomain(host: string): string | null {
  return getDomain(host.replace(/^\[|\]$/g, ""), { allowPrivateDomains: false }) ?? null;
}

/** True when two URLs belong to different sites (different registrable domain, or different IP host). */
export function isCrossSite(fromUrl: string, toUrl: string): boolean {
  let from: URL;
  let to: URL;
  try {
    from = new URL(fromUrl);
    to = new URL(toUrl);
  } catch {
    return false;
  }
  const a = registrableDomain(from.hostname) ?? from.hostname;
  const b = registrableDomain(to.hostname) ?? to.hostname;
  return a !== b;
}
