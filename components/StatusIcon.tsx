import type { SiteStatus } from "@/lib/classify";

/** Decorative status icons; the text label next to them carries the meaning. */
export function StatusIcon({ status, className = "size-5" }: { status: SiteStatus; className?: string }) {
  const common = {
    className,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
  };
  switch (status) {
    case "alive": // heartbeat
      return (
        <svg {...common}>
          <path d="M3 12h4l2-5 4 10 2-5h6" />
        </svg>
      );
    case "dead": // cross
      return (
        <svg {...common}>
          <path d="M12 3v18M7 8h10" />
        </svg>
      );
    case "buried": // mound with stone
      return (
        <svg {...common}>
          <path d="M3 20h18M6 20a6 4 0 0 1 12 0M10 16V9a2 2 0 0 1 4 0v7" />
        </svg>
      );
    case "parked": // price tag
      return (
        <svg {...common}>
          <path d="M3 12V4h8l10 10-8 8L3 12z" />
          <circle cx="7.5" cy="7.5" r="1.5" />
        </svg>
      );
    case "possessed": // ghost
      return (
        <svg {...common}>
          <path d="M5 20V10a7 7 0 0 1 14 0v10l-2.5-2-2.5 2-2-2-2 2-2.5-2z" />
          <path d="M9.5 10h.01M14.5 10h.01" />
        </svg>
      );
  }
}
