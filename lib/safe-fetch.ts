import "server-only";

import { promises as dns, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch, type Dispatcher } from "undici";
import { env } from "./env";
import { checkFetchTarget, isBlockedIp } from "./url";

/**
 * SSRF-guarded GET for user-supplied URLs (security.md). The only way the app
 * fetches a URL a user gave it.
 *
 * - DNS pinning: undici's Agent connects through `guardedLookup`, which rejects
 *   the host if ANY resolved address is blocked and otherwise hands the socket
 *   only the addresses it checked, so DNS rebinding can't swap in a private IP.
 * - Every redirect hop is re-validated with checkFetchTarget (not normalized).
 * - Hard limits: 10 s total, 5 MB body, 5 redirects; no cookies or auth headers.
 */

export type SafeFetchErrorCode =
  | "INVALID_URL"
  | "BLOCKED_TARGET"
  | "DNS_FAILURE"
  | "CONNECTION_REFUSED"
  | "CONNECTION_RESET"
  | "TLS_FAILURE"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS"
  | "TOO_LARGE"
  | "NETWORK_ERROR";

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;
  constructor(code: SafeFetchErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SafeFetchError";
    this.code = code;
  }
}

export interface SafeResponse {
  status: number;
  /** URL of the response that was read, after redirects. */
  finalUrl: string;
  headers: Headers;
  body: Uint8Array;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

export const SAFE_FETCH_DEFAULTS = { timeoutMs: 10_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 5 } as const;

// ---------------------------------------------------------------------------
// DNS guard
// ---------------------------------------------------------------------------

/** Error code our lookup uses so it can be recognised in undici's cause chain. */
export const BLOCKED_LOOKUP_CODE = "EREVENANT_BLOCKED";

export type ResolveAll = (hostname: string) => Promise<LookupAddress[]>;

const resolveAllDefault: ResolveAll = (hostname) => dns.lookup(hostname, { all: true, order: "verbatim" });

function lookupError(code: string, message: string, hostname: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code, hostname });
}

/** A `net`-compatible lookup that only ever returns addresses outside the blocked ranges. */
export function createGuardedLookup(resolveAll: ResolveAll = resolveAllDefault): LookupFunction {
  return (hostname, options, callback) => {
    const family = typeof options.family === "number" ? options.family : 0;
    resolveAll(hostname).then(
      (addresses) => {
        const usable = family === 4 || family === 6 ? addresses.filter((a) => a.family === family) : addresses;
        if (usable.length === 0) {
          callback(lookupError("ENOTFOUND", `getaddrinfo ENOTFOUND ${hostname}`, hostname), "", 0);
          return;
        }
        // Check every address the name resolves to, not just the one we'd use.
        if (addresses.some((a) => isBlockedIp(a.address))) {
          callback(lookupError(BLOCKED_LOOKUP_CODE, `${hostname} resolves to a private address`, hostname), "", 0);
          return;
        }
        if (options.all) {
          callback(null, usable);
        } else {
          const first = usable[0]!;
          callback(null, first.address, first.family);
        }
      },
      (err: unknown) => callback(err as NodeJS.ErrnoException, "", 0),
    );
  };
}

export const guardedLookup: LookupFunction = createGuardedLookup();

/** The dispatcher safeFetch uses. Exposed so tests can build one with a fake resolver. */
export function createSafeAgent(lookup: LookupFunction = guardedLookup): Agent {
  return new Agent({
    connect: { lookup, timeout: SAFE_FETCH_DEFAULTS.timeoutMs },
    headersTimeout: SAFE_FETCH_DEFAULTS.timeoutMs,
    bodyTimeout: SAFE_FETCH_DEFAULTS.timeoutMs,
  });
}

let defaultAgent: Agent | undefined;
const getDefaultAgent = () => (defaultAgent ??= createSafeAgent());

// ---------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------

function errorCodes(err: unknown): string[] {
  const codes: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current && depth < 6; depth++) {
    if (typeof current === "object") {
      const c = current as { code?: unknown; name?: unknown; cause?: unknown };
      if (typeof c.code === "string") codes.push(c.code);
      if (typeof c.name === "string") codes.push(c.name);
      current = c.cause;
    } else {
      break;
    }
  }
  return codes;
}

export function mapFetchError(err: unknown, signal?: AbortSignal): SafeFetchError {
  if (err instanceof SafeFetchError) return err;
  const codes = errorCodes(err);
  const has = (test: (c: string) => boolean) => codes.some(test);
  let code: SafeFetchErrorCode = "NETWORK_ERROR";
  if (has((c) => c === BLOCKED_LOOKUP_CODE)) code = "BLOCKED_TARGET";
  else if (has((c) => ["ENOTFOUND", "EAI_AGAIN", "EAI_NONAME", "EAI_NODATA", "EAI_FAIL"].includes(c))) code = "DNS_FAILURE";
  else if (has((c) => ["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(c))) code = "CONNECTION_REFUSED";
  else if (has((c) => c.startsWith("ERR_TLS_") || c.startsWith("ERR_SSL_") || c.startsWith("CERT_") || c.includes("SELF_SIGNED") || c.startsWith("UNABLE_TO_") || c === "EPROTO"))
    code = "TLS_FAILURE";
  else if (
    signal?.aborted ||
    has((c) => ["UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT", "AbortError", "TimeoutError"].includes(c))
  )
    code = "TIMEOUT";
  else if (has((c) => ["ECONNRESET", "UND_ERR_SOCKET", "EPIPE", "ECONNABORTED", "UND_ERR_CLOSED"].includes(c))) code = "CONNECTION_RESET";
  return new SafeFetchError(code, err instanceof Error ? err.message : String(err), { cause: err });
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export interface SafeFetchDeps {
  fetch?: typeof undiciFetch;
  dispatcher?: Dispatcher;
  userAgent?: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function readLimited(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SafeFetchError("TOO_LARGE", `response is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function targetError(code: "INVALID_URL" | "UNSUPPORTED_SCHEME" | "BLOCKED_TARGET", message: string): SafeFetchError {
  return new SafeFetchError(code === "BLOCKED_TARGET" ? "BLOCKED_TARGET" : "INVALID_URL", message);
}

export async function safeFetch(url: string, opts: SafeFetchOptions = {}, deps: SafeFetchDeps = {}): Promise<SafeResponse> {
  const timeoutMs = opts.timeoutMs ?? SAFE_FETCH_DEFAULTS.timeoutMs;
  const maxBytes = opts.maxBytes ?? SAFE_FETCH_DEFAULTS.maxBytes;
  const maxRedirects = opts.maxRedirects ?? SAFE_FETCH_DEFAULTS.maxRedirects;
  const doFetch = deps.fetch ?? undiciFetch;
  const dispatcher = deps.dispatcher ?? getDefaultAgent();
  const userAgent = deps.userAgent ?? env.config().userAgent;
  const signal = opts.signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal]) : AbortSignal.timeout(timeoutMs);

  const first = checkFetchTarget(url);
  if (!first.ok) throw targetError(first.code, first.message);
  let current = first.url;

  for (let hop = 0; ; hop++) {
    let res: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      res = await doFetch(current, {
        method: "GET",
        redirect: "manual",
        signal,
        dispatcher,
        headers: {
          "user-agent": userAgent,
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
      });
    } catch (err) {
      throw mapFetchError(err, signal);
    }

    const location = res.headers.get("location");
    if (REDIRECT_STATUSES.has(res.status) && location) {
      await res.body?.cancel().catch(() => {});
      if (hop >= maxRedirects) throw new SafeFetchError("TOO_MANY_REDIRECTS", `more than ${maxRedirects} redirects`);
      let next: string;
      try {
        next = new URL(location, current).toString();
      } catch {
        throw new SafeFetchError("INVALID_URL", "redirect to an invalid address");
      }
      const checked = checkFetchTarget(next);
      if (!checked.ok) throw targetError(checked.code, `redirect blocked: ${checked.message}`);
      current = checked.url;
      continue;
    }

    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new SafeFetchError("TOO_LARGE", `response is larger than ${maxBytes} bytes`);
    }
    try {
      const body = await readLimited(res.body as ReadableStream<Uint8Array> | null, maxBytes);
      return { status: res.status, finalUrl: current, headers: res.headers as unknown as Headers, body };
    } catch (err) {
      throw mapFetchError(err, signal);
    }
  }
}
