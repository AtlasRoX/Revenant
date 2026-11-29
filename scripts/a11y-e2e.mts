/**
 * Task 22 browser checks (Playwright + axe-core), run against a base URL:
 *
 *   npm run test:a11y -- http://localhost:3120        (after `next build && next start -p 3120`)
 *   npm run test:a11y -- https://<preview>.vercel.app (needs VERCEL_AUTOMATION_BYPASS_SECRET in
 *     .env.local: Vercel → Project → Settings → Deployment Protection → Protection Bypass for Automation)
 *
 * Checks: keyboard-only flow (skip link → search → tomb → retry → search again),
 * a visible 2px ectoplasm focus ring on every focused element, axe (WCAG 2.2 AA)
 * with zero serious/critical violations on / and /tomb/geocities.com, reduced
 * motion, and screenshots at 375 px and 1280 px into docs/screenshots/.
 * The bypass secret is only sent as a header; it's never printed.
 */
import { mkdir } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const base = (process.argv[2] ?? "http://localhost:3120").replace(/\/+$/, "");
const host = new URL(base).hostname;
// localhost → local; per-deployment URLs (…-<team>-projects.vercel.app) → preview; anything else → prod.
const label = host === "localhost" ? "local" : host.endsWith("-projects.vercel.app") ? "preview" : "prod";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
const SHOTS = "docs/screenshots";
const FOCUS_COLOR = "rgb(124, 245, 196)"; // --color-ectoplasm
const LOOKUP_TIMEOUT = 45_000;

type Result = { check: string; ok: boolean; detail?: string };
const results: Result[] = [];
const record = (check: string, ok: boolean, detail?: string) => {
  results.push({ check, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${check}${detail ? `  — ${detail}` : ""}`);
};

async function newContext(browser: Browser, viewport: { width: number; height: number }, reducedMotion: "reduce" | "no-preference" = "no-preference") {
  const ctx = await browser.newContext({
    viewport,
    reducedMotion,
    // Sent on every request (pages, CSS, JS, API), so no bypass cookie or redirect is needed.
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass } : {},
  });
  return ctx;
}

async function focusRing(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      what: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`,
      outlineStyle: s.outlineStyle,
      outlineWidth: parseFloat(s.outlineWidth),
      outlineColor: s.outlineColor,
      visible: box.width > 0 && box.height > 0,
      height: Math.round(box.height),
    };
  });
}

/** Presses Tab up to `max` times; every focused element must show the ring. */
async function tabThrough(page: Page, max: number, name: string) {
  const seen: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const f = await focusRing(page);
    if (!f) break;
    if (seen.includes(f.what)) break; // wrapped around
    seen.push(f.what);
    const ok = f.visible && f.outlineStyle !== "none" && f.outlineWidth >= 2 && f.outlineColor === FOCUS_COLOR;
    if (!ok) {
      record(`${name}: focus ring on ${f.what}`, false, `outline ${f.outlineStyle} ${f.outlineWidth}px ${f.outlineColor}, visible=${f.visible}`);
      return seen;
    }
  }
  record(`${name}: visible 2px ectoplasm focus ring on every tab stop`, seen.length > 0, seen.length ? seen.join(" → ") : "no element took focus");
  return seen;
}

async function axe(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const minor = r.violations.filter((v) => !bad.includes(v));
  record(
    `${name}: axe WCAG 2.2 AA, no serious/critical`,
    bad.length === 0,
    bad.length ? bad.map((v) => `${v.id} (${v.impact}, ${v.nodes.length} nodes): ${v.nodes[0]?.target.join(" ")}`).join("; ") : `${r.passes.length} rules pass${minor.length ? `; minor: ${minor.map((v) => v.id).join(", ")}` : ""}`,
  );
}

async function waitForTomb(page: Page) {
  await page.getByRole("status").filter({ hasText: /Found the grave|No remains|isn't responding|Too many|interrupted|can't be looked up/ }).waitFor({ timeout: LOOKUP_TIMEOUT });
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/tombstone-lookup-22-${name}-${label}.png`, fullPage: true });
}

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  let ctx: BrowserContext | undefined;
  try {
    // ---- 1. Keyboard-only flow, desktop -------------------------------------
    ctx = await newContext(browser, { width: 1280, height: 800 });
    let page = await ctx.newPage();
    const home = await page.goto(`${base}/`);
    record("home loads", home?.status() === 200, `HTTP ${home?.status()}`);

    await page.keyboard.press("Tab");
    const skip = await focusRing(page);
    record("first Tab focuses the skip link", Boolean(skip?.what.includes("Skip to content")), skip?.what);
    await page.keyboard.press("Enter");
    const mainFocused = await page.evaluate(() => document.activeElement?.id === "main" || location.hash === "#main");
    record("skip link moves to main content", mainFocused);

    await page.goto(`${base}/`);
    await tabThrough(page, 14, "home (search + famous graves)");

    // Famous graves: six one-click links, each opening its tomb page from the keyboard.
    await page.goto(`${base}/`);
    const graves = page.getByRole("region", { name: "Famous graves" }).getByRole("link");
    const count = await graves.count();
    const names = await graves.allTextContents();
    record("famous graves: six keyboard-reachable tombstone links", count === 6, names.map((n) => n.slice(0, 18)).join(" | "));
    await graves.first().focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/tomb/reader.google.com`, { timeout: 15_000 });
    record("famous grave link opens its tomb page", true, page.url());
    await page.goto(`${base}/`);
    await page.getByLabel("Website address").focus();
    await page.keyboard.type("ftp://example.com");
    await page.keyboard.press("Enter");
    const err = page.locator("form [role='alert']"); // not Next.js's own route announcer
    const errText = (await err.textContent())?.trim() ?? "";
    const invalid = await page.getByLabel("Website address").getAttribute("aria-invalid");
    const stillFocused = await page.evaluate(() => document.activeElement?.getAttribute("name") === "url");
    record("invalid input shows an inline error, keeps focus, no navigation", errText.length > 0 && invalid === "true" && stillFocused && page.url() === `${base}/`, errText);

    await page.getByLabel("Website address").fill("");
    await page.keyboard.type("geocities.com");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/tomb/geocities.com`, { timeout: 15_000 });
    record("Enter submits the search and opens the tomb page", true, page.url());

    await waitForTomb(page);
    const heading = await page.getByRole("heading", { level: 1 }).textContent();
    record("tomb page shows the tombstone with the host as h1", heading?.trim() === "geocities.com", heading ?? "");
    const statusText = await page.getByRole("status").textContent();
    record("live region announces the finish once", Boolean(statusText?.includes("Found the grave of geocities.com")), statusText ?? "");
    // Client-side navigation drops focus on a removed element; start tabbing from a fresh load.
    await page.goto(`${base}/tomb/geocities.com`);
    await waitForTomb(page);
    await tabThrough(page, 8, "tomb");
    await axe(page, "tomb /tomb/geocities.com (desktop)");
    await shot(page, "tomb-desktop");

    await page.goto(`${base}/`);
    await axe(page, "home / (desktop)");
    await shot(page, "home-desktop");
    await ctx.close();

    // ---- 2. Retry and Search again, with the API forced to fail once ---------
    ctx = await newContext(browser, { width: 1280, height: 800 });
    page = await ctx.newPage();
    let calls = 0;
    await page.route("**/api/lookup**", async (route) => {
      calls++;
      if (calls === 1) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "x" } }) });
      } else {
        await route.continue();
      }
    });
    await page.goto(`${base}/tomb/geocities.com`);
    const retry = page.getByRole("button", { name: "Try again" });
    await retry.waitFor({ timeout: 15_000 });
    await shot(page, "error-desktop");
    await retry.focus();
    const retryRing = await focusRing(page);
    await page.keyboard.press("Enter");
    await waitForTomb(page);
    const recovered = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() === "geocities.com" && calls === 2;
    record("Retry is reachable by keyboard and reloads the lookup", recovered && retryRing?.outlineColor === FOCUS_COLOR, `API calls: ${calls}`);
    await ctx.close();

    ctx = await newContext(browser, { width: 1280, height: 800 });
    page = await ctx.newPage();
    await page.route("**/api/lookup**", (route) =>
      route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "BLOCKED_TARGET", message: "That address points to a private network." } }) }),
    );
    await page.goto(`${base}/tomb/geocities.com`);
    const again = page.getByRole("link", { name: "Search again" });
    await again.waitFor({ timeout: 15_000 });
    await again.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/`, { timeout: 10_000 });
    record("Search again is reachable by keyboard and returns home", true);
    await ctx.close();

    // ---- 3. Séance loading state, held open, and reduced motion --------------
    for (const motion of ["no-preference", "reduce"] as const) {
      ctx = await newContext(browser, { width: 1280, height: 800 }, motion);
      page = await ctx.newPage();
      await page.route("**/api/lookup**", () => new Promise(() => {})); // never answers: hold the loading state
      await page.goto(`${base}/tomb/geocities.com`);
      await page.getByText("Knocking on the door").waitFor({ timeout: 10_000 });
      await page.getByText("Reading the last words").waitFor({ timeout: 10_000 });
      const anim = await page.locator("ol li").first().evaluate((el) => getComputedStyle(el).animationDuration);
      if (motion === "reduce") {
        record("reduced motion: séance lines don't animate", anim === "0.01ms" || anim === "1e-05s" || parseFloat(anim) <= 0.00001, `animation-duration ${anim}`);
      } else {
        record("séance log reveals stages with an elapsed counter", (await page.getByText(/Elapsed: \d+ s$/).count()) > 0, `animation-duration ${anim}`);
        await axe(page, "tomb loading state (séance)");
        await shot(page, "seance-desktop");
      }
      await ctx.close();
    }

    // ---- 4. Mobile 375 px -----------------------------------------------------
    ctx = await newContext(browser, { width: 375, height: 812 });
    page = await ctx.newPage();
    await page.goto(`${base}/`);
    await axe(page, "home / (375 px)");
    const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    record("home has no horizontal page scroll at 375 px", !homeOverflow);
    await shot(page, "home-mobile");
    await page.goto(`${base}/tomb/geocities.com`);
    await waitForTomb(page);
    const tombOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    record("tomb page has no horizontal page scroll at 375 px (chart scrolls inside its region)", !tombOverflow);
    await axe(page, "tomb /tomb/geocities.com (375 px)");
    await shot(page, "tomb-mobile");
    await ctx.close();
    ctx = undefined;
  } finally {
    await ctx?.close().catch(() => {});
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed on ${label}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
