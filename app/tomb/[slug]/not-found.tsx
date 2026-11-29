import Link from "next/link";

export default function GraveNotFound() {
  return (
    <section className="mx-auto max-w-xl py-16 text-center">
      <h1 className="text-3xl text-bone">No grave at this address</h1>
      <p className="mt-4 text-mist">This link doesn&apos;t point to a website Revenant can look up. It may be mistyped, or it points to a private network.</p>
      <Link href="/" className="mt-8 inline-flex min-h-11 items-center rounded-lg bg-ectoplasm px-6 font-semibold text-night hover:bg-bone">
        Search for a site
      </Link>
    </section>
  );
}
