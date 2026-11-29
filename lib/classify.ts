import { isCrossSite } from "./domain";
import { tokenize } from "./html-text";
import { isParkingHost, isParkingNs, isParkingText } from "./parking";
import type { SafeFetchErrorCode } from "./safe-fetch";
import { similarity } from "./similarity";

/**
 * Live status classification (Requirement 5). Pure: rules are applied in order
 * and the first match wins. Reasons are short, plain-language templates.
 */

export type SiteStatus = "alive" | "dead" | "buried" | "parked" | "possessed";

export type LiveObservation =
  | { kind: "error"; code: SafeFetchErrorCode }
  | {
      kind: "response";
      status: number;
      /** The Normalized URL that was fetched. */
      requestedUrl: string;
      /** Where the redirects ended. */
      finalUrl: string;
      contentType: string | null;
      /** Visible text, or null when the response isn't HTML/text. */
      text: string | null;
      nameservers: string[];
    };

export interface Classification {
  status: SiteStatus;
  reason: string;
  similarity: number | null;
}

/** Synthetic status used by checkLive when the redirect limit is exceeded. */
export const TOO_MANY_REDIRECTS_STATUS = 310;

const ERROR_RULES: Record<SafeFetchErrorCode, Classification> = {
  BLOCKED_TARGET: { status: "buried", reason: "Resolves to a private address", similarity: null },
  DNS_FAILURE: { status: "buried", reason: "Domain not found", similarity: null },
  CONNECTION_REFUSED: { status: "buried", reason: "Connection refused", similarity: null },
  CONNECTION_RESET: { status: "buried", reason: "Connection reset", similarity: null },
  TLS_FAILURE: { status: "buried", reason: "Secure connection failed", similarity: null },
  TIMEOUT: { status: "buried", reason: "No response within 10 seconds", similarity: null },
  NETWORK_ERROR: { status: "buried", reason: "Couldn't connect", similarity: null },
  TOO_MANY_REDIRECTS: { status: "dead", reason: "Too many redirects", similarity: null },
  INVALID_URL: { status: "dead", reason: "Redirects to an invalid address", similarity: null },
  // A body over the size cap still means the site answered; it just can't be compared.
  TOO_LARGE: { status: "alive", reason: "Online, but the page is too large to compare", similarity: null },
};

const percent = (x: number) => `${Math.round(x * 100)}%`;

export function classify(obs: LiveObservation, snapshotText: string | null, threshold: number): Classification {
  // 5.1 No usable response: Buried (or Dead for redirect problems).
  if (obs.kind === "error") return { ...ERROR_RULES[obs.code] };

  // 5.2 Parked, whatever the status code.
  const ns = isParkingNs(obs.nameservers);
  if (ns) return { status: "parked", reason: `Parked by ${ns}`, similarity: null };
  let finalHost = "";
  try {
    finalHost = new URL(obs.finalUrl).hostname;
  } catch {
    // keep empty
  }
  const market = isParkingHost(finalHost);
  if (market) return { status: "parked", reason: `Redirects to ${market}, a domain marketplace`, similarity: null };
  if (obs.text !== null && isParkingText(obs.text)) {
    return { status: "parked", reason: "Shows a “domain for sale” page", similarity: null };
  }

  // 5.3 / 5.4 Non-2xx: Dead.
  if (obs.status === TOO_MANY_REDIRECTS_STATUS) return { status: "dead", reason: "Too many redirects", similarity: null };
  if (obs.status === 410) return { status: "dead", reason: "HTTP 410 (gone)", similarity: null };
  if (obs.status < 200 || obs.status >= 300) return { status: "dead", reason: `HTTP ${obs.status}`, similarity: null };

  // A redirect to another site (e.g. geocities.com → www.yahoo.com) is named in the reason.
  const movedTo = isCrossSite(obs.requestedUrl, obs.finalUrl) ? finalHost : null;
  const online = movedTo ? `Online at ${movedTo}` : "Online";

  // 5.6 2xx with nothing to compare: Alive.
  if (obs.text === null) return { status: "alive", reason: `${online} (HTTP ${obs.status})`, similarity: null };
  // 5.9 A page with no readable text (script-only, consent wall) can't be compared.
  if (tokenize(obs.text).length === 0) {
    return { status: "alive", reason: `${online}, but the page has no readable text to compare`, similarity: null };
  }
  if (snapshotText === null) {
    return { status: "alive", reason: `${online}; no archived version to compare with`, similarity: null };
  }

  // 5.5 Compare with the Last Good Snapshot.
  const sim = similarity(obs.text, snapshotText);
  if (sim === null) return { status: "alive", reason: `${online} (HTTP ${obs.status})`, similarity: null };
  if (sim >= threshold) {
    const where = movedTo ? `Moved to ${movedTo} and matches` : "Online and matches";
    return { status: "alive", reason: `${where} the last archived version (${percent(sim)} similar)`, similarity: sim };
  }
  // 5.8 Possessed: say where it redirects when another site took over.
  if (movedTo) return { status: "possessed", reason: `Now redirects to ${movedTo}`, similarity: sim };
  return { status: "possessed", reason: `Content differs from the last archived version: ${percent(sim)} similar`, similarity: sim };
}
