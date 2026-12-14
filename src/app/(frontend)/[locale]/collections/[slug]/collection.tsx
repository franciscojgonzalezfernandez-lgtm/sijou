import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ListingPage } from "@/components/listing/listing-page";
import { PageShell } from "@/components/shell/page-shell";
import { metaDescription } from "@/domain/seo/meta";
import { buildAlternates } from "@/i18n/alternates";
import { isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { pagedPaths } from "@/i18n/paths";
import { getCollectionListing } from "@/lib/listing";
import {
  type CollectionHead,
  getCollectionHead,
  getCollectionSlugs,
  getVisibleCollection,
} from "@/lib/navigation";
import { pageTitle } from "@/lib/seo";

/** Shared by the collection's first page and its pages 2, 3… (F-012, F-021). */

function collectionHref(slugs: CollectionHead["slugs"]) {
  return (locale: Locale, page: number) =>
    page === 1
      ? { pathname: "/collections/[slug]" as const, params: { slug: slugs[locale] } }
      : {
          pathname: "/collections/[slug]/page/[page]" as const,
          params: { slug: slugs[locale], page: String(page) },
        };
}

export async function load(locale: string, slug: string) {
  if (!isLocale(locale)) notFound();
  const decoded = decodeURIComponent(slug);
  const head = await getCollectionHead(locale, decoded);
  if (!head) notFound();
  return { locale, slug: decoded, head };
}

/** Slugs of the visible collections in one language (at least one, as Next requires). */
export async function collectionSlugs(locale: string): Promise<string[]> {
  const slugs = isLocale(locale) ? await getCollectionSlugs(locale) : [];
  return slugs.length ? slugs : ["__none__"];
}

/** Pages 2… of every visible collection. */
export async function collectionPageParams(locale: string) {
  if (!isLocale(locale)) return [{ slug: "__none__", page: "1" }];
  const params = (
    await Promise.all(
      (await getCollectionSlugs(locale)).map(async (slug) => {
        const { pages } = await getCollectionListing(locale, slug, 1);
        return Array.from({ length: pages - 1 }, (_, i) => ({ slug, page: String(i + 2) }));
      }),
    )
  ).flat();
  return params.length ? params : [{ slug: "__none__", page: "1" }];
}

export async function collectionMetadata(
  locale: string,
  slug: string,
  page: number,
): Promise<Metadata> {
  const loaded = await load(locale, slug);
  const listing = await getCollectionListing(loaded.locale, loaded.slug, page);
  if (page > listing.pages) notFound();
  const { head } = loaded;
  return {
    title: await pageTitle(loaded.locale, head.name, { override: head.seoTitle, page }),
    description: metaDescription(head.seoDescription) ?? undefined,
    alternates: buildAlternates(loaded.locale, pagedPaths(collectionHref(head.slugs), page)),
    ...(listing.total === 0 && { robots: { index: false } }),
  };
}

/**
 * The texts and products, only while the collection is visible. Near a visibility date its cache
 * lives only until that date, which makes it request-time data: hence the Suspense boundary.
 */
async function CollectionBody({
  locale,
  slug,
  head,
  page,
}: {
  locale: Locale;
  slug: string;
  head: CollectionHead;
  page: number;
}) {
  const [collection, listing, t] = await Promise.all([
    getVisibleCollection(locale, slug),
    getCollectionListing(locale, slug, page),
    getTranslations({ locale, namespace: "Listing" }),
  ]);
  if (!collection || page > listing.pages) notFound();
  const href = collectionHref(head.slugs);
  return (
    <ListingPage
      locale={locale}
      name={collection.name}
      image={collection.image}
      description={collection.description}
      listing={listing}
      hrefFor={(n) => getPathname({ locale, href: href(locale, n) })}
      empty={{
        message: t("emptyCollection"),
        links: [
          { label: t("allProducts"), href: "/products" },
          { label: t("home"), href: "/" },
        ],
      }}
    />
  );
}

export async function CollectionView({
  locale,
  slug,
  page,
}: {
  locale: string;
  slug: string;
  page: number;
}) {
  const loaded = await load(locale, slug);
  return (
    <PageShell paths={pagedPaths(collectionHref(loaded.head.slugs), page)}>
      {/* A screenful tall, so the footer waits below the fold instead of being pushed down when
          the products arrive (CLS < 0.1, constitution I). */}
      <Suspense fallback={<main id="main" tabIndex={-1} className="min-h-dvh flex-1" />}>
        <CollectionBody locale={loaded.locale} slug={loaded.slug} head={loaded.head} page={page} />
      </Suspense>
    </PageShell>
  );
}
