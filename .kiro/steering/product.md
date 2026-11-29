---
inclusion: always
---

# Product: Revenant

> The web forgets. Revenant remembers.

Revenant takes a dead website URL, finds the site in the Internet Archive's Wayback Machine, rebuilds it, can modernize it, and hosts it live again. Kiroween 2026 entry, **Resurrection** category (plus Best Student Project).

## Problem
Link rot (Pew Research Center, "When Online Content Disappears", May 2024):
- 38% of web pages that existed in 2013 are no longer accessible.
- 25% of all pages that existed between 2013 and 2023 are gone (as of Oct 2023).
- 23% of news pages and 21% of government pages contain at least one broken link.
- 54% of Wikipedia pages have at least one dead link in their References section.

Dead sites break citations, articles, papers, READMEs and docs. Small businesses, clubs, memorial pages and old projects vanish when hosting lapses. The Wayback Machine keeps the data, but its viewer is slow, read-only, often missing images, and its links point back into the archive. Nothing is reusable or re-hostable.

## Target users
- **Owners** who lost their own site: small businesses, artists, authors of old projects.
- **Researchers, journalists, Wikipedia editors** fixing dead citations.
- **Developers** fixing dead links in docs and READMEs, including from inside an agent through the MCP server.
- **Archivists and nostalgia communities**, such as GeoCities-era fans.

## Core user flow
1. **Search**: enter a URL on the home page.
2. **Tombstone**: a card shows live status, "born" (first capture), "died" (last good capture) and a capture timeline.
3. **Séance**: press "Resurrect". A live log shows the real crawl steps and candles show progress.
4. **Rise**: the site comes back at `/r/[slug]` in Faithful mode.
5. **Reborn**: optionally switch to the modern, responsive, accessible version.
6. **Compare**: drag a slider between old and new, with accessibility scores before and after.
7. **Export**: download the site as a ZIP.

## Features
- **A. Tombstone lookup.** Live check of the original URL mapped to a status: Alive (200, content matches archive), Dead (404/410), Buried (DNS `ENOTFOUND`), Parked (parking nameservers or "domain for sale" text), Possessed (200 but content very different from the last snapshot). Wayback CDX timeline shows captures per year; the peak year is the site's "prime".
- **B. Exhumation crawler.** Picks the best snapshot (latest timestamp that still has many 200 pages, not simply the last capture). Fetches raw HTML with `id_`. Breadth-first, same domain, max ~25 pages. Rewrites internal links to `/r/[slug]/...`, assets to stored copies, and checks external links.
- **C. Organ harvesting.** Assets missing from the chosen snapshot are fetched from the nearest-timestamp capture of that asset. Reports "Restored N% of organs (x/y assets)". Still-missing assets get a styled tombstone placeholder.
- **D. Two modes.** *Faithful*: original look, cleaned and hosted, old scripts sandboxed. *Reborn*: Claude rebuilds each page (max ~10 per site) as semantic, responsive, accessible Tailwind HTML. Keeps all original text, invents nothing, writes alt text. Shows a **fidelity score** (text overlap with the original) and an **accessibility score** (axe-core violations before and after).
- **E. Export.** ZIP of the static site (JSZip). Stretch: one-click deploy buttons.
- **F. Dead-Link Séance.** Input a page URL, pasted markdown, or a GitHub README URL. Extracts and checks every link, then finds the archived copy closest to the date each dead link was cited. Outputs patched markdown or a copyable diff. Stretch: find a live successor page.
- **G. Revenant MCP server.** Two transports with one set of tools:
  - **stdio:** `npx revenant-mcp`, which calls the Revenant HTTP API at `REVENANT_API_URL`.
  - **Remote Streamable HTTP:** `/api/mcp` on the app, built with `mcp-handler`.
  - **Tools:**
    - `check_link(url)`: status label.
    - `resurrect_link(url, date?)`: best archived URL.
    - `fix_links(markdown)`: patched text plus a diff.
    - `get_tombstone(url)`: the lookup result.
    - `exhume_site(url)`: starts a job and returns its id and Revenant URL.
    - `job_status(jobId)`: phase, progress and recent log lines.
    - `scan_repo_docs(repo)`: dead links in a GitHub repo's README and `docs/**/*.md`, capped at 50 files.
  - **Resources:** `tombstone://{slug}` and `site://{slug}/pages`.
  - **Prompts:** `fix-dead-links` and `resurrect-site`.
  - **Safety:** the same per-IP rate limits and SSRF guard as the HTTP API.
  - **Demo:** add it to Kiro and ask it to fix the dead links in a README.
  - **Stretch:** package it as a Kiro Power.
- **H. Ethics.** `noindex` on every resurrected page, owner/research disclaimer, takedown link, private (unlisted) preview by default, polite Wayback usage (see `wayback-etiquette.md`).

## Judging criteria we optimize for (20% each)
| Criterion | How Revenant scores |
|---|---|
| Potential Impact | Link rot backed by the Pew numbers; owners, researchers and developers as named users |
| Technological Implementation | Every Kiro feature used visibly: steering, specs, hooks, MCP used and built, property-based tests, custom agent |
| Design | Finished end-to-end product; spooky theme where every element has a job and stays accessible |
| Innovation | Internet Archive public data used in a new way; fidelity score; MCP server for agents |
| Presentation | One story under 3 minutes: dead URL → séance → site rises |

Stage 1 is pass/fail: the app must fit Resurrection and be built with Kiro. All app code is written inside Kiro, and `/.kiro` is committed.

## Non-goals
- Not a general web crawler. The only content source is the Wayback Machine; we never crawl live sites for content.
- Not a replacement for the Wayback Machine or a new archive.
- Static sites only. No restoring server features (forms, logins, search, databases).
- No user accounts in the MVP.
- No large sites: crawl capped at ~25 pages, Reborn at ~10 pages per site.
- No search indexing or SEO for resurrected content.
- Reborn never adds, rewrites or "improves" the original text.
- No domain re-registration or takeover tooling.
- Stretch goals (deploy buttons, successor finder, browser extension, public gallery, Kiro Crew app) only if ahead of schedule.
