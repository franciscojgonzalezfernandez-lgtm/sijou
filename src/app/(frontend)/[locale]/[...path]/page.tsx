import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ListingPage } from "@/components/listing/listing-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { Link } from "@/components/ui/link";
import { PAGE_SEGMENT, splitCategoryPage } from "@/domain/catalog/listing";
import { metaDescription } from "@/domain/seo/meta";
import { buildAlternates } from "@/i18n/alternates";
import { isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { pagedPaths } from "@/i18n/paths";
import { getCategoryListing } from "@/lib/listing";
import { getCategoryByPath, getCategoryPaths, type StoreCategory } from "@/lib/navigation";
import { breadcrumbData, pageTitle } from "@/lib/seo";

// Cache Components needs at least one param; this one never matches a category (404).
const NO_CATEGORY = ["__none__"];

/** Every visible category and its pages 2, 3… (F-021 CA-6). */
export async function generateStaticParams({ params }: { params: { locale: string } }) {
  if (!isLocale(params.locale)) return [{ path: NO_CATEGORY }];
  const locale = params.locale;
  const paths = await getCategoryPaths(locale);
  const all = await Promise.all(
    paths.map(async (path) => {
      const category = await getCategoryByPath(locale, path);
      if (!category) return [];
      const { pages } = await getCategoryListing(locale, category.id, 1);
      return [
        path,
        ...Array.from({ length: pages - 1 }, (_, i) => [
          ...path,
          PAGE_SEGMENT[locale],
          String(i + 2),
        ]),
      ];
    }),
  );
  const flat = all.flat();
  return (flat.length ? flat : [NO_CATEGORY]).map((path) => ({ path }));
}

/** Page `page` of the category in one language: its own path, plus the page segment from 2. */
function categoryHref(paths: StoreCategory["paths"]) {
  return (locale: Locale, page: number) =>
    paths[locale].length
      ? {
          pathname: "/[...path]" as const,
          params: {
            path:
              page === 1 ? paths[locale] : [...paths[locale], PAGE_SEGMENT[locale], String(page)],
          },
        }
      : ("/" as const);
}

async function load(params: Promise<{ locale: string; path: string[] }>) {
  const { locale, path } = await params;
  if (!isLocale(locale)) notFound();
  const split = splitCategoryPage(path.map(decodeURIComponent), locale);
  if (!split) notFound();
  const category = await getCategoryByPath(locale, split.path);
  if (!category) notFound();
  const listing = await getCategoryListing(locale, category.id, split.page);
  if (split.page > listing.pages) notFound();
  return { locale, category, listing };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/[...path]">): Promise<Metadata> {
  const { locale, category, listing } = await load(params);
  return {
    title: await pageTitle(locale, category.name, {
      override: category.seoTitle,
      page: listing.page,
    }),
    description: metaDescription(category.seoDescription) ?? undefined,
    alternates: buildAlternates(
      locale,
      pagedPaths(categoryHref(category.paths), listing.page),
      // F-025 CA-3: a category missing in a language links no page there.
      (l) => category.paths[l].length > 0,
    ),
    // CA-7: an empty category is not worth indexing.
    ...(listing.total === 0 && { robots: { index: false } }),
  };
}

/** A category listing (F-021): breadcrumbs, texts, subcategories and its products and theirs. */
export default async function CategoryPage({ params }: PageProps<"/[locale]/[...path]">) {
  const { locale, category, listing } = await load(params);
  const [t, l] = await Promise.all([
    getTranslations({ locale, namespace: "Category" }),
    getTranslations({ locale, namespace: "Listing" }),
  ]);
  const href = categoryHref(category.paths);
  const parent = category.breadcrumbs.at(-2);

  return (
    <PageShell paths={pagedPaths(href, listing.page)}>
      <ListingPage
        locale={locale}
        name={category.name}
        image={category.image}
        description={category.description}
        listing={listing}
        hrefFor={(n) => getPathname({ locale, href: href(locale, n) })}
        empty={{
          message: l("emptyCategory"),
          links: [
            parent
              ? {
                  label: l("parent", { name: parent.name }),
                  href: { pathname: "/[...path]", params: { path: parent.path } },
                }
              : { label: l("home"), href: "/" },
            { label: l("allProducts"), href: "/products" },
          ],
        }}
        before={
          <>
            <JsonLd data={breadcrumbData(locale, t("home"), category.breadcrumbs)} />
            <Breadcrumbs
              label={t("breadcrumbs")}
              items={[
                { label: t("home"), href: "/" },
                ...category.breadcrumbs.map((crumb) => ({
                  label: crumb.name,
                  href: { pathname: "/[...path]" as const, params: { path: crumb.path } },
                })),
              ]}
            />
          </>
        }
      >
        {category.children.length > 0 && (
          <section aria-labelledby="subcategories" className="flex flex-col gap-2">
            <h2 id="subcategories" className="type-subtitle text-brand">
              {t("subcategories")}
            </h2>
            <ul className="flex flex-wrap gap-x-6">
              {category.children.map((child) => (
                <li key={child.path.join("/")}>
                  <Link
                    variant="nav"
                    href={{ pathname: "/[...path]", params: { path: child.path } }}
                  >
                    {child.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </ListingPage>
    </PageShell>
  );
}
