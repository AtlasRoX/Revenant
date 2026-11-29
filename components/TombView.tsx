"use client";

import Link from "next/link";
import { useEffect, useReducer, useState } from "react";
import type { LookupResult } from "@/lib/lookup";
import { encodeSlug, normalizeUrl } from "@/lib/url";
import { LookupSeance } from "./LookupSeance";
import { Timeline } from "./Timeline";
import { Tombstone, TombstonePlaceholder } from "./Tombstone";
import { announcement, errorView, failureFrom, initialTombState, readyView, tombReducer, type TombState } from "./tomb-view-state";
import { hostOf, totalCaptures } from "./tombstone-text";

/** Fetches /api/lookup for one Normalized URL and renders every state (Requirement 13). */
export function TombView({ url, cdxMaxRows }: { url: string; cdxMaxRows: number }) {
  const [state, dispatch] = useReducer(tombReducer, initialTombState);
  const [attempt, setAttempt] = useState(0);
  const host = hostOf(url);

  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: "start" });
    fetch(`/api/lookup?url=${encodeURIComponent(url)}`, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => {
        const body: unknown = await res.json().catch(() => null);
        if (res.ok) dispatch({ type: "success", result: body as LookupResult });
        else dispatch(failureFrom(res.status, body, res.headers.get("retry-after")));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        dispatch(failureFrom(0, null, null));
        console.warn("[tomb] lookup request failed", err);
      });
    return () => controller.abort();
  }, [url, attempt]);

  const retry = () => setAttempt((n) => n + 1);

  return (
    <div className="py-8">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement(state, host)}
      </p>
      <Body state={state} host={host} url={url} cdxMaxRows={cdxMaxRows} onRetry={retry} />
    </div>
  );
}

function Body({ state, host, url, cdxMaxRows, onRetry }: { state: TombState; host: string; url: string; cdxMaxRows: number; onRetry: () => void }) {
  if (state.kind === "loading") {
    return (
      <>
        <TombstonePlaceholder host={host} />
        <LookupSeance />
      </>
    );
  }

  if (state.kind === "error") {
    const view = errorView(state);
    return (
      <section aria-labelledby="tomb-error" className="mx-auto max-w-xl rounded-lg border border-blood bg-stone p-6">
        <h1 id="tomb-error" className="text-2xl text-bone">
          {view === "rate-limited" ? "The spirits need a moment" : view === "bad-request" ? "That address can't be looked up" : "The séance was interrupted"}
        </h1>
        <p className="mt-3 text-bone">
          {view === "rate-limited" && state.retryAfterSeconds
            ? `Too many lookups from your connection. Try again in ${state.retryAfterSeconds} seconds.`
            : state.message}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {view !== "bad-request" && <RetryButton onRetry={onRetry} />}
          <Link href="/" className="inline-flex min-h-11 items-center rounded-lg border border-iron px-5 text-bone hover:border-ectoplasm hover:text-ectoplasm">
            Search again
          </Link>
        </div>
      </section>
    );
  }

  const { result } = state;
  const view = readyView(result);
  const tombstone = (
    <Tombstone
      host={host}
      status={result.status}
      statusReason={result.statusReason}
      born={result.born}
      died={result.died}
      captureCount={totalCaptures(result.captureCountsByYear)}
    />
  );

  if (view === "unavailable") {
    return (
      <>
        {tombstone}
        <Notice tone="candle" title="The Internet Archive isn't responding">
          <p>We checked the site itself, but couldn&apos;t reach the Archive, so its history is missing for now.</p>
          <div className="mt-4">
            <RetryButton onRetry={onRetry} />
          </div>
        </Notice>
      </>
    );
  }

  if (view === "empty") {
    return (
      <>
        {tombstone}
        <Notice tone="mist" title="No remains found">
          <p>The Internet Archive has no captures of this exact address.</p>
          <Alternatives url={url} />
        </Notice>
      </>
    );
  }

  return (
    <>
      {tombstone}
      {view === "stale" && <p className="mt-4 text-center text-sm text-candle">History from an earlier visit to the Archive.</p>}
      <Timeline captureCountsByYear={result.captureCountsByYear} prime={result.prime} countsTruncated={result.countsTruncated} maxRows={cdxMaxRows} />
    </>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" onClick={onRetry} className="min-h-11 rounded-lg bg-ectoplasm px-5 font-semibold text-night hover:bg-bone">
      Try again
    </button>
  );
}

function Notice({ tone, title, children }: { tone: "candle" | "mist"; title: string; children: React.ReactNode }) {
  const border = tone === "candle" ? "border-candle" : "border-iron";
  return (
    <section aria-labelledby={`notice-${tone}`} className={`mx-auto mt-8 max-w-xl rounded-lg border ${border} bg-stone p-6 text-bone`}>
      <h2 id={`notice-${tone}`} className="text-xl">
        {title}
      </h2>
      <div className="mt-2 text-mist">{children}</div>
    </section>
  );
}

/** Suggestions for "No remains found": the domain root, and the address with or without www. */
function Alternatives({ url }: { url: string }) {
  const u = new URL(url);
  const candidates = new Set<string>();
  if (u.pathname !== "/" || u.search !== "") candidates.add(`${u.protocol}//${u.host}/`);
  const toggled = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
  candidates.add(`${u.protocol}//${toggled}${u.pathname}${u.search}`);
  const links = [...candidates]
    .map((c) => normalizeUrl(c))
    .filter((r): r is { ok: true; url: string } => r.ok && r.url !== url);
  if (links.length === 0) return null;
  return (
    <>
      <p className="mt-3">Try a nearby address:</p>
      <ul className="mt-2 space-y-2">
        {links.map(({ url: alt }) => (
          <li key={alt}>
            <Link href={`/tomb/${encodeSlug(alt)}`} className="inline-flex min-h-11 items-center font-mono text-ectoplasm underline underline-offset-4 hover:text-bone">
              {alt}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
