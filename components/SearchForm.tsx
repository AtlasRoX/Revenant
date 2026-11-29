"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { encodeSlug, normalizeUrl } from "@/lib/url";

/** Home search (Requirement 10). Validates in the browser, then goes to /tomb/[slug]. */
export function SearchForm({ initialValue = "" }: { initialValue?: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const id = useId();
  const inputId = `${id}-url`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("url") ?? "");
    const result = normalizeUrl(value);
    if (!result.ok) {
      setError(result.message);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setPending(true);
    router.push(`/tomb/${encodeSlug(result.url)}`);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mt-10 w-full max-w-2xl" role="search" aria-label="Find a website's grave">
      <label htmlFor={inputId} className="block text-sm font-medium text-bone">
        Website address
      </label>
      <p id={hintId} className="mt-1 text-sm text-mist">
        Any URL that used to work, like <span className="font-mono">geocities.com</span> or an old blog post.
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <input
          ref={inputRef}
          id={inputId}
          name="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="example.com"
          defaultValue={initialValue}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          onChange={() => error && setError(null)}
          className="min-h-11 flex-1 rounded-lg border border-iron bg-stone px-4 py-2 font-mono text-bone placeholder:text-mist aria-[invalid=true]:border-blood"
        />
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-lg bg-ectoplasm px-6 py-2 font-semibold text-night transition-[background-color] duration-150 hover:bg-bone disabled:cursor-wait disabled:opacity-80"
        >
          {pending ? "Digging…" : "Find its grave"}
        </button>
      </div>
      <p id={errorId} role="alert" className="mt-2 min-h-6 text-sm text-blood">
        {error}
      </p>
    </form>
  );
}
