import "server-only";

import { after } from "next/server";

/**
 * Work that must not delay the response (cache writes, logging).
 * Uses `after()` from next/server, which on Vercel keeps the function alive
 * (waitUntil) until the task finishes. Outside a request scope `after()` throws,
 * so we fall back to fire-and-forget. A failing task is logged, never thrown.
 */

export type Schedule = (label: string, task: () => Promise<void>) => void;

export interface BackgroundDeps {
  after?: (task: () => Promise<void>) => void;
  warn?: (message: string, err: unknown) => void;
}

export function runAfterResponse(label: string, task: () => Promise<void>, deps: BackgroundDeps = {}): void {
  const schedule = deps.after ?? after;
  const warn = deps.warn ?? ((message, err) => console.warn(message, err));
  const wrapped = async () => {
    try {
      await task();
    } catch (err) {
      warn(`[background] ${label} failed`, err);
    }
  };
  try {
    schedule(wrapped);
  } catch {
    void wrapped();
  }
}

/** The default scheduler, for passing as `deps.schedule`. */
export const scheduleAfterResponse: Schedule = (label, task) => runAfterResponse(label, task);
