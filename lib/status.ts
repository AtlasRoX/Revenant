import "server-only";

import { Resolver } from "node:dns/promises";
import { getDomain } from "tldts";
import { TOO_MANY_REDIRECTS_STATUS, type LiveObservation } from "./classify";
import { decodeBody, visibleText } from "./html-text";
import { safeFetch, SafeFetchError } from "./safe-fetch";

/**
 * Live check of the original URL (Requirement 4). The page fetch goes through
 * safeFetch (SSRF guard, 10 s); the nameserver lookup runs alongside it and
 * only ever queries the registrable domain (Public Suffix List via tldts).
 * Live responses are never cached.
 */

export interface StatusDeps {
  safeFetch?: typeof safeFetch;
  resolveNs?: (domain: string) => Promise<string[]>;
}

/** `www.foo.co.uk` → `foo.co.uk`; null for IP literals and bare suffixes. */
export function registrableDomain(host: string): string | null {
  return getDomain(host.replace(/^\[|\]$/g, ""), { allowPrivateDomains: false }) ?? null;
}

const defaultResolveNs = (domain: string) => new Resolver({ timeout: 3_000, tries: 1 }).resolveNs(domain);

export async function lookupNameservers(host: string, resolveNs: (domain: string) => Promise<string[]> = defaultResolveNs): Promise<string[]> {
  const domain = registrableDomain(host);
  if (!domain) return [];
  try {
    return (await resolveNs(domain)).map((ns) => ns.toLowerCase());
  } catch {
    return [];
  }
}

const TEXTUAL = /^\s*(?:text\/|application\/(?:xhtml\+)?xml\b)/i;

export async function checkLive(url: string, deps: StatusDeps = {}, opts: { signal?: AbortSignal } = {}): Promise<LiveObservation> {
  const fetchPage = deps.safeFetch ?? safeFetch;
  const host = new URL(url).hostname;

  const [page, nameservers] = await Promise.all([
    fetchPage(url, { signal: opts.signal }).then(
      (response) => ({ ok: true as const, response }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    lookupNameservers(host, deps.resolveNs),
  ]);

  if (!page.ok) {
    const code = page.error instanceof SafeFetchError ? page.error.code : "NETWORK_ERROR";
    if (code === "TOO_MANY_REDIRECTS") {
      // The site answered, it just never settles: classify as a response (rule 5.4).
      return { kind: "response", status: TOO_MANY_REDIRECTS_STATUS, finalUrl: url, contentType: null, text: null, nameservers };
    }
    return { kind: "error", code };
  }

  const { response } = page;
  const contentType = response.headers.get("content-type");
  const isText = contentType === null || TEXTUAL.test(contentType);
  return {
    kind: "response",
    status: response.status,
    finalUrl: response.finalUrl,
    contentType,
    text: isText ? visibleText(decodeBody(response.body, contentType)) : null,
    nameservers,
  };
}
