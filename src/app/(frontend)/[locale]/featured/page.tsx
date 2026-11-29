import type { Metadata } from "next";

import { FixedListingPage, fixedListingMetadata } from "@/components/listing/fixed-listing";
import { localeOf } from "@/i18n/paths";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/featured">): Promise<Metadata> {
  return fixedListingMetadata("featured", await localeOf(params), 1);
}

/** F-021 CA-5b: first page of the listing. */
export default async function FeaturedPage({ params }: PageProps<"/[locale]/featured">) {
  return <FixedListingPage kind="featured" locale={await localeOf(params)} page={1} />;
}
