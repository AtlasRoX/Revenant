/**
 * A time budget shared by every I/O step of one request (Requirement 9.6–9.8).
 * `canFit(ms)` keeps SAFETY_MARGIN_MS spare so the response can still be built and sent.
 */

export const SAFETY_MARGIN_MS = 500;

export interface Deadline {
  /** Aborts (reason: TimeoutError) when the budget runs out. */
  readonly signal: AbortSignal;
  /** Milliseconds left, never negative. */
  remaining(): number;
  /** True when `ms` more work still leaves the safety margin. */
  canFit(ms: number): boolean;
  expired(): boolean;
  /** Clears the timer early, e.g. when the request finished. */
  dispose(): void;
}

export interface DeadlineDeps {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => { clear(): void };
}

const realTimer = (fn: () => void, ms: number) => {
  const handle = setTimeout(fn, ms);
  // Don't keep a Node process alive just for a deadline.
  if (typeof handle === "object" && handle !== null && "unref" in handle) handle.unref();
  return { clear: () => clearTimeout(handle) };
};

export function createDeadline(ms: number, deps: DeadlineDeps = {}): Deadline {
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`deadline must be a non-negative number, got ${ms}`);
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? realTimer;
  const end = now() + ms;
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) {
      controller.abort(new DOMException("Deadline exceeded", "TimeoutError"));
    }
  };
  const timer = setTimer(abort, ms);

  const remaining = () => Math.max(0, end - now());

  return {
    signal: controller.signal,
    remaining,
    canFit: (work) => remaining() - Math.max(0, work) >= SAFETY_MARGIN_MS,
    expired: () => remaining() === 0 || controller.signal.aborted,
    dispose: () => timer.clear(),
  };
}
