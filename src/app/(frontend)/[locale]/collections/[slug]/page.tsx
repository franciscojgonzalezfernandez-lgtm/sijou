import type { Metadata } from "next";

import { collectionMetadata, collectionSlugs, CollectionView } from "./collection";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  return (await collectionSlugs(params.locale)).map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/collections/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  return collectionMetadata(locale, slug, 1);
}

/** A collection listing (F-012, F-021): texts and products in the hand-made order. */
export default async function CollectionPage({
  params,
}: PageProps<"/[locale]/collections/[slug]">) {
  const { locale, slug } = await params;
  return <CollectionView locale={locale} slug={slug} page={1} />;
}
