import type { LookupResult } from "@/lib/lookup";

/** State machine for the tomb page (Requirement 13). Pure. */

export type TombState =
  | { kind: "loading" }
  | { kind: "ready"; result: LookupResult }
  | { kind: "error"; status: number; code: string; message: string; retryAfterSeconds: number | null };

export type TombAction =
  | { type: "start" }
  | { type: "success"; result: LookupResult }
  | { type: "failure"; status: number; code: string; message: string; retryAfterSeconds: number | null };

export const initialTombState: TombState = { kind: "loading" };

export function tombReducer(_state: TombState, action: TombAction): TombState {
  switch (action.type) {
    case "start":
      return { kind: "loading" };
    case "success":
      return { kind: "ready", result: action.result };
    case "failure":
      return { kind: "error", status: action.status, code: action.code, message: action.message, retryAfterSeconds: action.retryAfterSeconds };
  }
}

/** Which "ready" screen to show. "No remains found" only when the Archive really answered. */
export type ReadyView = "full" | "stale" | "empty" | "unavailable";

export function readyView(result: LookupResult): ReadyView {
  if (result.archive === "unavailable") return "unavailable";
  if (result.born === null) return result.archive === "stale" ? "stale" : "empty";
  return result.archive === "stale" ? "stale" : "full";
}

export type ErrorView = "bad-request" | "rate-limited" | "generic";

export function errorView(state: Extract<TombState, { kind: "error" }>): ErrorView {
  if (state.status === 400) return "bad-request";
  if (state.status === 429) return "rate-limited";
  return "generic";
}

const GENERIC = "Something went wrong while searching the archive.";

/** Turns a non-200 /api/lookup response (or a network failure) into a failure action. */
export function failureFrom(status: number, body: unknown, retryAfterHeader: string | null): Extract<TombAction, { type: "failure" }> {
  const error = typeof body === "object" && body !== null ? (body as { error?: { code?: unknown; message?: unknown } }).error : undefined;
  const code = typeof error?.code === "string" ? error.code : "INTERNAL";
  const message = typeof error?.message === "string" && status < 500 ? error.message : GENERIC;
  const retry = Number(retryAfterHeader);
  return { type: "failure", status, code, message, retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : null };
}

/** The live-region sentence for each state. */
export function announcement(state: TombState, host: string): string {
  if (state.kind === "loading") return "Searching the archive…";
  if (state.kind === "error") return state.message;
  switch (readyView(state.result)) {
    case "unavailable":
      return `Found ${host}'s status, but the Internet Archive isn't responding.`;
    case "empty":
      return `No remains of ${host} found in the archive.`;
    default:
      return `Found the grave of ${host}.`;
  }
}
