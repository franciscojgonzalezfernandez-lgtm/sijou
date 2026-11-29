import type { Metadata } from "next";

import {
  FixedListingPage,
  fixedListingMetadata,
  fixedPageParams,
  pageParam,
} from "@/components/listing/fixed-listing";
import { isLocale } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  return isLocale(params.locale) ? fixedPageParams("featured", params.locale) : [{ page: "1" }];
}

async function read(params: Promise<{ locale: string; page: string }>) {
  const { page } = await params;
  return { locale: await localeOf(params), page: pageParam(page) };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/featured/page/[page]">): Promise<Metadata> {
  const { locale, page } = await read(params);
  return fixedListingMetadata("featured", locale, page);
}

/** F-021 CA-6: page 2, 3… of the listing. */
export default async function FeaturedPageN({
  params,
}: PageProps<"/[locale]/featured/page/[page]">) {
  const { locale, page } = await read(params);
  return <FixedListingPage kind="featured" locale={locale} page={page} />;
}
