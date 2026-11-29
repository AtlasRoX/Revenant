import { tokenize } from "./html-text";

/**
 * Jaccard index of the two texts' token sets, in [0, 1].
 * null when neither text has any tokens (nothing to compare).
 */
export function similarity(a: string, b: string): number | null {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (left.size === 0 && right.size === 0) return null;
  let shared = 0;
  for (const t of left) if (right.has(t)) shared++;
  return shared / (left.size + right.size - shared);
}
