import type { SiteStatus } from "@/lib/classify";

/**
 * Status → label, plain meaning and color token (design-system.md).
 * Color is never the only signal: every status also has an icon and a label.
 * Class strings are written out in full so Tailwind can find them.
 */
export interface StatusMeta {
  label: string;
  meaning: string;
  textClass: string;
  borderClass: string;
}

export const STATUS_META: Record<SiteStatus, StatusMeta> = {
  alive: { label: "Alive", meaning: "The site is still online.", textClass: "text-ectoplasm", borderClass: "border-ectoplasm" },
  dead: { label: "Dead", meaning: "The site answers with an error.", textClass: "text-blood", borderClass: "border-blood" },
  buried: { label: "Buried", meaning: "The site can't be reached at all.", textClass: "text-mist", borderClass: "border-mist" },
  parked: { label: "Parked", meaning: "The domain is parked or for sale.", textClass: "text-candle", borderClass: "border-candle" },
  possessed: { label: "Possessed", meaning: "Something else lives at this address now.", textClass: "text-spirit", borderClass: "border-spirit" },
};
