---
inclusion: always
---

# Design system: Graveyard

Spooky but usable. Every themed element has a job. If an effect hurts readability, contrast, keyboard use or performance, remove it.

## Color tokens (dark is the default theme)
Define as CSS variables in `app/globals.css` via Tailwind `@theme`. Use tokens only; no raw hex in components.

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `--color-night` | `#0B0D12` | Page background | — |
| `--color-stone` | `#161A22` | Cards, panels | — |
| `--color-stone-raised` | `#1F2430` | Hover, raised surfaces | — |
| `--color-moss` | `#2E3442` | Decorative dividers only | not for meaningful borders |
| `--color-iron` | `#6B7385` | Input borders, control outlines | ≈3.7:1 on stone |
| `--color-bone` | `#E8E4D9` | Primary text | ≈15:1 on night |
| `--color-mist` | `#A3A9B7` | Secondary text | ≈7.4:1 on stone |
| `--color-ectoplasm` | `#7CF5C4` | Primary action, focus ring, Alive | ≈13:1 on stone |
| `--color-candle` | `#F5B451` | Progress, warnings, Parked | ≈9.6:1 on stone |
| `--color-blood` | `#FF6B6B` | Errors, Dead | ≈6.3:1 on stone |
| `--color-spirit` | `#B79CFF` | Info, Possessed | ≈7.6:1 on stone |

- WCAG AA minimum: 4.5:1 for body text, 3:1 for large text and for UI boundaries (inputs, focus rings, slider handle). Check every new pairing.
- Text on `ectoplasm` or `candle` fills uses `night`.
- Never use color alone: every status shows an icon and a text label.
- Status mapping: Alive = ectoplasm, Dead = blood, Buried = mist, Parked = candle, Possessed = spirit.
- A light theme may be added later using the same token names; it must also pass AA.

## Typography
Load with `next/font`.
- **Display**: Cinzel (engraved-serif look). Only for h1/h2 and tombstone epitaphs. Never below 20px, never for paragraphs.
- **Body**: Inter. 16px minimum, line-height 1.6, max line length ~70ch.
- **Mono**: JetBrains Mono. SeanceLog, URLs, timestamps, scores.
- Scale (px): 12 (meta only), 14, 16, 20, 24, 32, 48.
- No blackletter or distressed fonts. No all-caps beyond short labels.

## Spacing and layout
- Tailwind 4px scale. Card padding 24px (`p-6`); gap between sections 48px (`gap-12`).
- Content max width 72rem; readable text column max 42rem.
- Touch targets at least 44×44px.
- Radius 8px by default. Tombstone cards get an arched top.
- Mobile first; every screen works at 320px wide.

## Motion
- Durations: 150ms for UI feedback, 300ms for enter/exit, 600ms max for the "Rise" reveal. Ease-out.
- `prefers-reduced-motion: reduce` disables fog drift, candle flicker and the rise animation. Show static equivalents instead.
- Fog and particles: one layer, behind content, opacity ≤ 0.15, never over text. CSS or a single lightweight canvas. Pause when the tab is hidden.
- Nothing flashes more than 3 times per second. No autoplay sound.
- Effects must not drop the home page below Lighthouse 90 for performance or accessibility.

## Accessibility baseline
- Semantic landmarks, one h1 per page, skip link, `lang="en"`.
- Visible focus on everything: 2px `ectoplasm` outline with 2px offset.
- Full keyboard operation, logical tab order.
- Dates use `<time datetime>`.
- Themed words get a plain meaning on first use, e.g. "Organs restored (assets): 87%". Errors say what happened and what to do next, in plain language.

## Component vocabulary
- **Tombstone** = status card. `<article>` with a heading. Shows domain, status (icon + label + color), born and died dates, epitaph line ("Here lies example.com, 2004–2013"), capture count, "Resurrect" button.
- **Candle** = progress. One candle per job phase (crawl, harvest, reborn, score): unlit = pending, flickering = active, lit = done. Uses native `<progress>` or `role="progressbar"` with label and value, plus visible percent text. Flame is decorative (`aria-hidden`).
- **SeanceLog** = the real job log from `jobs.log`. Never show fake or filler messages. `role="log"`, `aria-live="polite"`, mono font, timestamp per line, info/warn/error levels with icon + color. Auto-scrolls unless the user has scrolled up.
- **EctoplasmSlider** = before/after diff (Faithful vs Reborn). Both panes are sandboxed iframes. Handle is keyboard operable (`role="slider"`, arrow keys, Home/End). Offers a side-by-side or toggle view on narrow screens. Shows axe violations before/after and the fidelity score next to it.
- **Timeline** = captures per year. Highlights the "prime" year. Has a text summary for screen readers and lets the user pick a snapshot year.
- **Missing-asset placeholder** = small tombstone shown inside resurrected pages where an asset could not be restored. Keeps the original dimensions when known.
