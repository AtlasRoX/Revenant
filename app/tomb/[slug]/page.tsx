import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { TombstonePlaceholder } from "@/components/Tombstone";
import { TombView } from "@/components/TombView";
import { env } from "@/lib/env";
import { decodeSlug } from "@/lib/url";

// Cache Components: `params` is awaited inside <Suspense> so the layout shell still prerenders,
// and generateMetadata (which reads params) is paired with a connection() marker.

export async function generateMetadata({ params }: PageProps<"/tomb/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const url = decodeSlug(slug);
  return { title: url ? new URL(url).hostname : "Grave not found", robots: { index: false } };
}

export default function TombPage({ params }: PageProps<"/tomb/[slug]">) {
  return (
    <>
      <Suspense fallback={<div className="py-8"><TombstonePlaceholder host="…" /></div>}>
        <Tomb params={params} />
      </Suspense>
      <Suspense>
        <RequestTimeMarker />
      </Suspense>
    </>
  );
}

async function Tomb({ params }: Pick<PageProps<"/tomb/[slug]">, "params">) {
  const { slug } = await params;
  const url = decodeSlug(slug);
  if (url === null) notFound();
  return <TombView url={url} cdxMaxRows={env.config().cdxMaxRows} />;
}

async function RequestTimeMarker() {
  await connection();
  return null;
}
