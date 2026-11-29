import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { parsePageNumber } from "@/domain/catalog/listing";
import { buildAlternates } from "@/i18n/alternates";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { pagedPaths } from "@/i18n/paths";
import { getAllProductsListing, getFeaturedListing, type Listing } from "@/lib/listing";

import { ListingPage } from "./listing-page";

/** The shop's own listings (F-021 CA-5b): «Todos los productos» and «Destacados». */
export type FixedListing = "products" | "featured";

const SOURCES: Record<FixedListing, (locale: Locale, page: number) => Promise<Listing>> = {
  products: getAllProductsListing,
  featured: getFeaturedListing,
};

const NAMESPACES = { products: "AllProducts", featured: "Featured" } as const;

function hrefOf(kind: FixedListing) {
  return (_locale: Locale, page: number) =>
    page === 1
      ? (`/${kind}` as const)
      : { pathname: `/${kind}/page/[page]` as const, params: { page: String(page) } };
}

/** Page number from the route: 1 without a segment, else 2…; anything else is a 404. */
export function pageParam(value: string | undefined): number {
  if (value === undefined) return 1;
  const page = parsePageNumber(value);
  if (page === null) notFound();
  return page;
}

async function load(kind: FixedListing, locale: Locale, page: number) {
  const listing = await SOURCES[kind](locale, page);
  if (page > listing.pages) notFound();
  return listing;
}

/** Pages 2… of a fixed listing, for `generateStaticParams` (at least one, as Next requires). */
export async function fixedPageParams(kind: FixedListing, locale: Locale) {
  const { pages } = await SOURCES[kind](locale, 1);
  const numbers = Array.from({ length: pages - 1 }, (_, i) => String(i + 2));
  return (numbers.length ? numbers : ["1"]).map((page) => ({ page }));
}

export async function fixedListingMetadata(
  kind: FixedListing,
  locale: Locale,
  page: number,
): Promise<Metadata> {
  const [t, l, listing] = await Promise.all([
    getTranslations({ locale, namespace: NAMESPACES[kind] }),
    getTranslations({ locale, namespace: "Listing" }),
    load(kind, locale, page),
  ]);
  return {
    title: page === 1 ? t("title") : l("pageTitle", { title: t("title"), page }),
    alternates: buildAlternates(locale, pagedPaths(hrefOf(kind), page)),
    // CA-7: an empty listing is not worth indexing.
    ...(listing.total === 0 && { robots: { index: false } }),
  };
}

export async function FixedListingPage({
  kind,
  locale,
  page,
}: {
  kind: FixedListing;
  locale: Locale;
  page: number;
}) {
  const [t, l, listing] = await Promise.all([
    getTranslations({ locale, namespace: NAMESPACES[kind] }),
    getTranslations({ locale, namespace: "Listing" }),
    load(kind, locale, page),
  ]);
  return (
    <PageShell paths={pagedPaths(hrefOf(kind), page)}>
      <ListingPage
        locale={locale}
        name={t("title")}
        image={null}
        description={null}
        listing={listing}
        hrefFor={(n) => getPathname({ locale, href: hrefOf(kind)(locale, n) })}
        empty={{
          message: t("empty"),
          links:
            kind === "products"
              ? [{ label: l("home"), href: "/" }]
              : [{ label: l("allProducts"), href: "/products" }],
        }}
        hideProductsHeading
      />
    </PageShell>
  );
}
