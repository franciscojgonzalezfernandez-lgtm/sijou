import type { Metadata } from "next";

import { pageParam } from "@/components/listing/fixed-listing";

import { collectionMetadata, collectionPageParams, CollectionView } from "../../collection";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  return collectionPageParams(params.locale);
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/collections/[slug]/page/[page]">): Promise<Metadata> {
  const { locale, slug, page } = await params;
  return collectionMetadata(locale, slug, pageParam(page));
}

/** F-021 CA-6: page 2, 3… of a collection. */
export default async function CollectionPageN({
  params,
}: PageProps<"/[locale]/collections/[slug]/page/[page]">) {
  const { locale, slug, page } = await params;
  return <CollectionView locale={locale} slug={slug} page={pageParam(page)} />;
}
