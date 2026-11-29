import Link from "next/link";
import { FAMOUS_GRAVES } from "@/lib/famous-graves";
import { encodeSlug, normalizeUrl } from "@/lib/url";

/** Home page: one-click tombstones for famous dead sites. Each card is one link. */
export function FamousGraves() {
  const graves = FAMOUS_GRAVES.flatMap((g) => {
    const r = normalizeUrl(g.address);
    return r.ok ? [{ ...g, href: `/tomb/${encodeSlug(r.url)}` }] : [];
  });

  return (
    <section aria-labelledby="famous-graves" className="mt-16 w-full">
      <h2 id="famous-graves" className="text-2xl text-bone">
        Famous graves
      </h2>
      <p className="mt-1 text-sm text-mist">Or visit one of the web&apos;s best-known dead.</p>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {graves.map((g) => (
          <li key={g.address}>
            <Link
              href={g.href}
              className="group flex h-full min-h-11 flex-col rounded-t-[4rem] rounded-b-lg border border-iron bg-stone px-5 pb-5 pt-8 text-center transition-[border-color,background-color] duration-150 hover:border-ectoplasm hover:bg-stone-raised"
            >
              <span className="font-display text-xl text-bone">{g.name}</span>
              <span className="mt-1 font-mono text-xs text-mist">{g.address}</span>
              <span className="mt-3 font-mono text-sm text-candle">
                <span className="sr-only">Lived </span>
                {g.born}–{g.died}
              </span>
              <span className="mt-2 text-sm text-mist">{g.epitaph}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
