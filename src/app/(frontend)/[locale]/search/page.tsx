import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ProductGrid } from "@/components/listing/product-grid";
import { PageShell } from "@/components/shell/page-shell";
import { SearchForm } from "@/components/shell/search-form";
import { Link } from "@/components/ui/link";
import { Pagination } from "@/components/ui/pagination";
import { parsePageNumber } from "@/domain/catalog/listing";
import { cleanQuery, isSearchable } from "@/domain/search/search";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { getMenu } from "@/lib/navigation";
import { getSearchListing } from "@/lib/search";

type SearchParams = PageProps<"/[locale]/search">["searchParams"];

// CA-4: results pages stay out of search engines; their links are followed.
export async function generateMetadata({
  params,
}: PageProps<"/[locale]/search">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Search" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** CA-6: no results: a message and the top-level categories. */
async function NoResults({ locale, query }: { locale: Locale; query: string }) {
  const [t, menu] = await Promise.all([
    getTranslations({ locale, namespace: "Search" }),
    getMenu(locale),
  ]);
  return (
    <div className="flex flex-col gap-3">
      <p className="type-body measure">{t("noResults", { query })}</p>
      {menu.categories.length > 0 && (
        <ul className="flex flex-col">
          {menu.categories.map((category) => (
            <li key={category.id}>
              <Link
                variant="nav"
                href={{ pathname: "/[...path]", params: { path: category.path } }}
              >
                {category.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What was searched: request-time data, hence the Suspense boundary. */
async function Results({ locale, searchParams }: { locale: Locale; searchParams: SearchParams }) {
  const params = await searchParams;
  const query = cleanQuery(first(params.q));
  const requested = parsePageNumber(first(params.page) ?? "") ?? 1;
  const [t, p] = await Promise.all([
    getTranslations({ locale, namespace: "Search" }),
    getTranslations({ locale, namespace: "Pagination" }),
  ]);
  const form = (
    <div className="w-full max-w-2xl">
      <SearchForm id="search-page" locale={locale} defaultValue={query} />
    </div>
  );
  if (!isSearchable(query)) {
    return (
      <>
        {form}
        {query && <p className="type-body measure">{t("tooShort")}</p>}
      </>
    );
  }

  let listing = await getSearchListing(locale, query, requested);
  // A page past the end (an old link after the catalogue changed) shows the first one.
  if (listing.products.length === 0 && listing.total > 0) {
    listing = await getSearchListing(locale, query, 1);
  }
  const base = getPathname({ locale, href: "/search" });
  const hrefFor = (n: number) =>
    `${base}?${new URLSearchParams({ q: query, ...(n > 1 && { page: String(n) }) }).toString()}`;
  const heading = t("results", { query });

  return (
    <>
      {form}
      <section aria-labelledby="search-results" className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h2 id="search-results" className="type-subtitle text-brand">
            {heading}
          </h2>
          {listing.total > 0 && (
            <p className="type-body text-ink-muted">{t("count", { count: listing.total })}</p>
          )}
        </div>
        {listing.products.length === 0 ? (
          <NoResults locale={locale} query={query} />
        ) : (
          <ProductGrid locale={locale} products={listing.products} label={heading} priority />
        )}
        <Pagination
          page={listing.page}
          pageCount={listing.pages}
          hrefFor={hrefFor}
          labels={{
            nav: p("nav"),
            previous: p("previous"),
            next: p("next"),
            page: (n) => p("page", { page: n }),
          }}
        />
      </section>
    </>
  );
}

/** Search (F-023): the form and the results, ranked by relevance (CA-3, CA-4). */
export default async function SearchPage({ params, searchParams }: PageProps<"/[locale]/search">) {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Search" });
  return (
    <PageShell paths={fixedPaths("/search")}>
      <main
        id="main"
        tabIndex={-1}
        // A screenful tall: the results stream in below the form, and the footer must not be
        // painted first and then pushed down (CLS budget, as on collection pages).
        className="page-gutter mx-auto flex min-h-dvh w-full max-w-6xl flex-1 flex-col gap-6 py-10"
      >
        <h1 className="type-title text-brand">{t("title")}</h1>
        <Suspense fallback={<SearchForm id="search-page" locale={locale} />}>
          <Results locale={locale} searchParams={searchParams} />
        </Suspense>
      </main>
    </PageShell>
  );
}
