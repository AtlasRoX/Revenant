# Revenant — Kiroween 2026 Plan

> **The web forgets. Revenant remembers.**
> Paste a dead website URL. Revenant finds it in the Internet Archive, rebuilds it, optionally modernizes it, and hosts it live again.

- **Hackathon:** Kiroween 2026 (Kiro IDE, Devpost) — https://kiroween.devpost.com/
- **Category:** Resurrection (+ Best Student Project)
- **Deadline:** Fri Dec 4, 2026, 2:00 PM PT (22:00 UTC). Target submission: **Dec 3**.
- **Rule source note:** Devpost blocks automated fetching, so rules below come from mirror sites (reconscribe.com, launchpanda.dev, devgrantsdaily.com, kiro.dev blog). Re-read the official rules page in a browser before submitting.

---

## 1. Hackathon facts

### Rules
- Submissions opened Oct 30, 2026. **New work only** — nothing started before Oct 30.
- Solo or teams up to 3. Multiple entries allowed if substantially different.
- Must be a working app **built with Kiro** (IDE / CLI / Web / Crew).
- All materials in English.

### Categories
- **Resurrection** — bring dead or obsolete tech back with modern tools. ← our pick
- Frankenstein — stitch mismatched technologies into one app.
- Skeleton Crew — lean template shown powering two distinct apps.
- Costume Contest — any app with a haunting, polished UI that improves UX.

### Prizes
| Prize | Amount |
|---|---|
| 1st / 2nd / 3rd overall | $30k / $20k / $10k |
| Best per category | $5k each |
| Best Startup Project | $10k |
| **Best Student Project (per category)** | $1,500 + 1 yr Kiro Pro Max |
| Best Demo (top Presentation score in top 10%) | $1k |
| Best Kiro Crew App (separate repo) | $1k |
| Ghost of Kiroween Past (2025 entrants only) | $2k |
| **Blog bonus** (100 winners) | 2,000 Kiro credits |
| **Social Blitz** (5 winners, `#KiroweenHackathon26`) | 3 months Kiro Pro+ |

One overall OR one category prize per entry, plus any bonus prizes.

### Judging
- **Stage 1 (pass/fail):** fits the theme, reasonably uses Kiro.
- **Stage 2:** five criteria, 20% each:
  1. **Potential Impact** — real problem, real audience, useful and accessible.
  2. **Technological Implementation** — depth and variety of Kiro features.
  3. **Design** — complete, polished product, not a proof of concept.
  4. **Innovation** — novel idea; unusual tech or public datasets used uniquely.
  5. **Presentation** — video shows end-to-end use; pitch explains problem and audience.

### Submission checklist
- [ ] Demo video **under 3 minutes**, public on YouTube, no unlicensed music or trademarks.
- [ ] Public **GitHub** repo (not GitLab/Bitbucket) with OSI license visible in the About section.
- [ ] **`/.kiro` committed at repo root** (specs, hooks, steering). Gitignoring it can disqualify.
- [ ] Source, assets, and run instructions in the repo.
- [ ] Live, free test URL working until Jan 29, 2027 (test logins if needed).
- [ ] Text description of features.
- [ ] Write-up of Kiro usage: IDE/CLI, custom agents, hooks, specs, steering, MCP, property-based testing, powers.
- [ ] Category selected: Resurrection + Best Student Project.
- [ ] Blog post published (dev.to / Medium) during submission period.
- [ ] Social post tagged `#KiroweenHackathon26`.

### Key dates
- Credits request deadline: Dec 1, 12:00 PM PT (done).
- Submission deadline: Dec 4, 2:00 PM PT.
- Judging: Dec 16, 2026 – Jan 29, 2027. Winners ~Feb 3, 2027.

---

## 2. Strategy
1. **Resurrection category** — the most literal Stage 1 fit and the strongest story.
2. **Score all five criteria equally:** stat-backed problem (Impact), Internet Archive public data (Innovation), every Kiro feature visible (Tech), finished product with spooky-but-usable UI (Design), tight scripted video (Presentation + Best Demo).
3. **Stack free bonus prizes:** Student, Blog, Social. Skip Crew app unless ahead of schedule.
4. **Build all app code inside Kiro.** Judges score Kiro usage, and the repo history and `.kiro` folder must show it. Outside help is limited to planning, docs, video script, and blog.

---

## 3. Problem
- **Link rot.** Pew Research (2024): 38% of web pages that existed in 2013 are gone; about 25% of pages that existed between 2013 and 2023 are unreachable.
- Dead links break Wikipedia citations, news articles, research papers, READMEs, and docs.
- Small businesses, clubs, memorial pages, and old personal projects lose their sites when hosting lapses.
- The Wayback Machine keeps the data, but only as a slow, broken, read-only viewer: missing images, links that point into the archive, nothing reusable, nothing re-hostable.

## 4. Users
- **Owners** who lost their own site (small businesses, artists, old project authors).
- **Researchers, journalists, and Wikipedia editors** fixing dead citations.
- **Developers** fixing dead links in docs and READMEs (via the MCP server).
- **Archivists and nostalgia communities** (GeoCities-era fans).

## 5. User flow
1. **Search** — enter a URL on the home page.
2. **Tombstone** — card shows status, "born" (first capture), "died" (last good capture), and a snapshot timeline.
3. **Séance** — press "Resurrect". A live log shows real crawl steps; candles show progress.
4. **Rise** — the site returns at `/r/[slug]` in Faithful mode.
5. **Reborn** — optionally switch to the modern, responsive, accessible version.
6. **Compare** — drag slider old vs new, with accessibility scores before and after.
7. **Take it** — download a ZIP (stretch: one-click deploy to Vercel/Netlify).

---

## 6. Features

### A. Tombstone lookup
Live check of the original URL, mapped to a status:

| Result | Status |
|---|---|
| 200 and content matches the archive | Alive |
| 404 / 410 | Dead |
| DNS `ENOTFOUND` | Buried |
| Parking-service nameservers (Sedo, Bodis, …) or "domain for sale" text | Parked |
| 200 but content very different from the last snapshot | **Possessed** (domain taken over) |

Archive query via the Wayback CDX API:

```
https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=timestamp,original,statuscode,mimetype,digest&filter=statuscode:200&collapse=digest
```

Timeline: capture density per year; the peak is the site's "prime".

### B. Exhumation crawler
- Pick the best snapshot: the latest timestamp that still has many 200-status pages, not simply the last capture (final captures are often error pages).
- Fetch raw HTML with the `id_` flag (no Wayback toolbar):
  ```
  https://web.archive.org/web/{timestamp}id_/{url}
  ```
- Breadth-first crawl, same domain only, capped at ~25 pages, 2–3 concurrent requests with polite delays.
- Rewrite with cheerio: internal links → `/r/[slug]/...`, assets → stored copies, external links → dead-link check.

### C. Organ harvesting (asset repair)
- An image, CSS, or JS file missing from the chosen snapshot is fetched from the nearest-timestamp capture of that asset:
  ```
  https://web.archive.org/cdx/search/cdx?url={asset}&closest={ts}&sort=closest&limit=1
  ```
- Report: e.g. "Restored 87% of organs (142/163 assets)".
- Still-missing assets get a styled tombstone placeholder.

### D. Two resurrection modes
- **Faithful** — original look, cleaned and hosted. Old scripts run sandboxed.
- **Reborn** — an LLM rebuilds each page as semantic, responsive, accessible HTML with Tailwind.
  - Rules: keep all original text, invent nothing, write alt text for images.
  - **Fidelity score:** text overlap between original and Reborn, shown to the user. Proves nothing was made up.
  - **Accessibility score:** axe-core on both versions (e.g. 41 violations → 2).

### E. Export
ZIP of the static site via JSZip. Stretch: deploy buttons.

### F. Dead-Link Séance
- Input: a page URL, pasted markdown, or a GitHub README URL.
- Extract every link; check each (HEAD, fallback GET, limited concurrency); classify.
- For each dead link, find the archived copy closest to the date it was cited:
  ```
  https://archive.org/wayback/available?url={url}&timestamp=YYYYMMDD
  ```
- Stretch: find a live successor page (redirect chains, sitemap, title match).
- Output: patched markdown or a copyable diff.

### G. Revenant MCP server
| Tool | Returns |
|---|---|
| `check_link(url)` | Status label |
| `resurrect_link(url, date?)` | Best archived URL |
| `fix_links(markdown)` | Patched text + diff |
| `get_tombstone(url)` | Lookup result (status, born, died, prime, timeline) |
| `exhume_site(url)` | Starts a job, returns job id + Revenant URL |
| `job_status(jobId)` | Phase, progress, recent log lines |
| `scan_repo_docs(repo)` | Dead links in a GitHub repo's README and `docs/**/*.md` (max 50 files) |

| Resource | Contents |
|---|---|
| `tombstone://{slug}` | Tombstone for a site |
| `site://{slug}/pages` | Pages of a resurrected site |

| Prompt | Does |
|---|---|
| `fix-dead-links` | Scan a doc or repo and propose patched links |
| `resurrect-site` | Look up a URL, then exhume it and report progress |

- Transports:
  - **stdio:** `npx revenant-mcp`, which calls the Revenant HTTP API.
  - **Remote Streamable HTTP:** `/api/mcp` on the app, built with `mcp-handler` (v2, on MCP SDK v2).
- Same per-IP rate limits and SSRF guard as the HTTP API.
- Demo: add it to Kiro and ask "fix dead links in this README".
- Stretch: package as a Kiro Power.

### H. Ethics
- `noindex` on all resurrected pages.
- Owner/research disclaimer and takedown link.
- Polite Wayback usage: rate limit, descriptive User-Agent, caching.

---

## 7. Architecture

```
Browser (Next.js UI)
  │
  ├─ /api/lookup          → live check + CDX timeline
  ├─ /api/jobs            → create resurrection job
  ├─ /api/jobs/[id]/step  → do next chunk of work (client polls)
  ├─ /api/seance          → dead-link scan
  └─ /r/[slug]/[...path]  → serve resurrected pages
        │
  Services: wayback.ts (CDX, id_ fetch, cache) · crawler.ts · rewrite.ts
            harvest.ts · reborn.ts (LLM) · a11y.ts · status.ts
        │
  Postgres: Neon via @neondatabase/serverless (jobs, sites, pages, assets, wayback_cache, rate_limits)
  Storage:  Vercel Blob, private store (HTML + assets + cached Wayback bodies)
  LLM:      Claude API (Reborn, successor search)
```

- **Serverless timeouts:** jobs run in steps. Each `step` call finishes within a time budget and saves progress; the client keeps calling until done. Alternative: Inngest.
- **Security:** resurrected HTML is untrusted. Serve it from a separate origin/subdomain or a sandboxed iframe with a strict CSP — never on the app's own origin, or old scripts could run XSS against the app. Send `X-Robots-Tag: noindex`.
- **Caching:** cache every Wayback response. Faster, kinder to the Archive, and keeps the demo working if the Archive is down.

## 8. Data model
- `sites`: id, slug, original_url, born_at, died_at, status, snapshot_ts, mode, restored_pct, created_at
- `pages`: id, site_id, path, source_ts, faithful_blob, reborn_blob, a11y_before, a11y_after, fidelity
- `assets`: id, site_id, original_url, found_ts, blob_url, state (found / harvested / missing)
- `jobs`: id, site_id, phase (crawl / harvest / reborn / score / done), progress, queue (jsonb), log (jsonb)
- `wayback_cache`: key, body_ref, fetched_at

## 9. Folder structure

```
revenant/
  .kiro/steering/   product.md tech.md structure.md design-system.md wayback-etiquette.md
  .kiro/specs/      tombstone-lookup/ exhumation-crawler/ asset-harvest/ reborn-mode/ dead-link-seance/ revenant-mcp/
  .kiro/hooks/      test-on-save, a11y-on-component-save, readme-on-spec-change
  app/              page.tsx, tomb/[slug], r/[slug]/[...path], seance/, api/...
  lib/              wayback.ts crawler.ts rewrite.ts harvest.ts reborn.ts a11y.ts status.ts
  components/       Tombstone, SeanceLog, Candle, EctoplasmSlider, Timeline
  mcp/              MCP server package
  tests/            vitest + fast-check
  KIRO_USAGE.md  README.md  LICENSE (MIT)
```

## 10. Tech stack
| Area | Choice |
|---|---|
| Framework | Next.js App Router + TypeScript |
| Styling | Tailwind |
| Hosting | Vercel |
| Database | Neon Postgres (`@neondatabase/serverless`), added from Vercel → Storage |
| File storage | Vercel Blob, **private** store (`@vercel/blob`), added from Vercel → Storage |
| Processing | cheerio, axe-core, JSZip, p-limit |
| AI | Claude API (latest Sonnet) |
| Tests | Vitest + fast-check |
| MCP | `@modelcontextprotocol/server` v2 (stdio) + `mcp-handler` v2 (`/api/mcp`) |

Free tiers cover hosting and data. Cap Reborn at ~10 pages per site to keep LLM cost low.

## 11. UI and design
- Graveyard theme where every element has a job: tombstone = status card, candle = progress bar, ectoplasm slider = diff view, séance log = real job log.
- Dark mode default, WCAG AA contrast, keyboard navigation, `prefers-reduced-motion` support.
- Fog/particle effects stay light so they never hurt readability or performance.

---

## 12. Kiro usage plan (Technical Implementation, 20%)
| Kiro feature | How it's used |
|---|---|
| Steering | `product.md`, `tech.md`, `structure.md`, `design-system.md`, `wayback-etiquette.md` |
| Specs | One per feature: requirements (EARS), design, tasks |
| Hooks | Tests on save; a11y lint on component save; README sync on spec change; types/tests for new API routes |
| MCP (used) | Workspace servers in `.kiro/settings/mcp.json`, used as defined in `.kiro/steering/mcp-usage.md`: Context7 (docs before code), Neon (migrations, debugging), fetch (Wayback fixtures), Playwright (UI checks + screenshots), Vercel (previews, logs), GitHub (issue per spec, release) |
| MCP (built) | Revenant MCP (stdio + remote `/api/mcp`), dogfooded on this repo's docs and demoed inside Kiro |
| Property-based testing | fast-check on URL normalize/rewrite (e.g. rewrite is idempotent; never points outside the domain) |
| Custom agent | "Archivist" agent; Kiro powers if available |
| Evidence | `KIRO_USAGE.md`: daily notes, best prompts, screenshots, spec vs vibe-coding comparison |

## 13. Judging criteria map
| Criterion | How Revenant scores |
|---|---|
| Impact | Link rot backed by real numbers; owners, researchers, developers as users |
| Tech (Kiro) | Every Kiro feature used visibly in the repo |
| Design | Finished end-to-end product; spooky theme that stays usable |
| Innovation | Internet Archive public data used in a new way; fidelity score; MCP for agents |
| Presentation | One clear story: dead URL → séance → site rises |

## 14. Risks
| Risk | Mitigation |
|---|---|
| Copyright | Disclaimer, noindex, takedown link, private preview by default |
| Archive rate limits / slowness | Cache everything, 2–3 concurrent requests, descriptive User-Agent, pre-warm demo sites |
| Archive outage | Cached demo data |
| Malicious old scripts | Sandbox + separate origin |
| LLM invents content | Fidelity score + strict prompt rules |
| Serverless timeouts | Step-wise jobs |

---

## 15. Schedule
| Day | Work |
|---|---|
| **Nov 29** | Public repo, MIT license, `.kiro` committed, steering docs, specs 1–2; tombstone lookup + CDX working |
| **Nov 30** | Exhumation crawler, link rewrite (+ property-based tests), organ harvesting, Faithful mode hosted |
| **Dec 1** | Reborn mode, before/after slider, a11y score, ZIP export |
| **Dec 2** | Dead-Link Séance, MCP server, full UI polish, Vercel deploy, pick 2–3 demo dead sites |
| **Dec 3** | Bug bash, README + Kiro write-up, record/edit video, YouTube upload, blog post, social post, **submit** |
| **Dec 4** | Buffer only — deadline 2:00 PM PT |

### Day 1 kickoff
1. Create public GitHub repo `revenant` with MIT license (visible in About).
2. Open in Kiro; run `npx create-next-app@latest . --ts --tailwind --app`.
3. Confirm `.gitignore` does not contain `.kiro`.
4. Kiro → Generate steering docs; add `design-system.md` and `wayback-etiquette.md`.
5. First spec prompt in Kiro:
   > Spec: Tombstone Lookup. User enters a URL. System checks live status (200, 404, DNS failure, parked domain). System queries the Wayback CDX API for first and last successful capture. UI shows a tombstone card with "born" and "died" dates and a timeline of snapshots. Include property-based tests (fast-check) for URL normalization.
6. Run the spec tasks; commit.
7. Start `KIRO_USAGE.md` with screenshots and best prompts.

---

## 16. Demo video (under 3 minutes)
| Time | Content |
|---|---|
| 0:00 | Hook: "38% of the 2013 web is gone" |
| 0:20 | Who gets hurt |
| 0:35 | Dead URL → tombstone → séance → Faithful site rises |
| 1:15 | Reborn, slider, a11y scores, fidelity score |
| 1:45 | Séance fixes a README; MCP running inside Kiro |
| 2:20 | Montage: specs, hooks, steering |
| 2:45 | Close with live URL |

## 17. Verification before submitting
- [ ] Fresh clone runs with README steps; `.kiro` visible on GitHub.
- [ ] Live URL works logged-out on mobile and desktop.
- [ ] Three demo dead sites resurrect end to end.
- [ ] Séance fixes a real README; MCP tool works from Kiro.
- [ ] Vitest + fast-check pass.
- [ ] Video under 3:00, public on YouTube.
- [ ] License shows in GitHub About; all submission form fields complete.
- [ ] Official Devpost rules re-checked in browser (country eligibility, final prize list).

## 18. Stretch goals (only if ahead)
- One-click deploy to Vercel/Netlify.
- Live successor-page finder.
- Browser extension: right-click a dead link → resurrect.
- Community "Graveyard" gallery of resurrected sites.
- Kiro Crew app ($1k bonus, separate repo).
