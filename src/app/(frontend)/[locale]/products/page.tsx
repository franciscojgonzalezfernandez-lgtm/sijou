import type { Metadata } from "next";

import { FixedListingPage, fixedListingMetadata } from "@/components/listing/fixed-listing";
import { localeOf } from "@/i18n/paths";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/products">): Promise<Metadata> {
  return fixedListingMetadata("products", await localeOf(params), 1);
}

/** F-021 CA-5b: first page of the listing. */
export default async function AllProductsPage({ params }: PageProps<"/[locale]/products">) {
  return <FixedListingPage kind="products" locale={await localeOf(params)} page={1} />;
}
