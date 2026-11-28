import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageShell } from "@/components/shell/page-shell";
import { SearchForm } from "@/components/shell/search-form";
import { SimpleMain } from "@/components/shell/simple-main";
import { Link } from "@/components/ui/link";
import type { Locale } from "@/i18n/locales";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { getMenu } from "@/lib/navigation";

// F-020 D-4: placeholder until F-023, kept out of search engines.
export async function generateMetadata({
  params,
}: PageProps<"/[locale]/search">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Search" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

/** What was searched: request-time data, hence the Suspense boundary. */
async function Results({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: PageProps<"/[locale]/search">["searchParams"];
}) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? "";
  const [t, menu] = await Promise.all([
    getTranslations({ locale, namespace: "Search" }),
    getMenu(locale),
  ]);
  return (
    <>
      <SearchForm id="search-page" locale={locale} defaultValue={query} />
      {query && (
        <section aria-labelledby="search-results" className="flex flex-col gap-2">
          <h2 id="search-results" className="type-subtitle text-brand">
            {t("results", { query })}
          </h2>
          <p className="type-body measure">{t("soon")}</p>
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
        </section>
      )}
    </>
  );
}

/** Search (F-020 D-4): the form and, until F-023, a "coming soon" with the categories. */
export default async function SearchPage({ params, searchParams }: PageProps<"/[locale]/search">) {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Search" });
  return (
    <PageShell paths={fixedPaths("/search")}>
      <SimpleMain title={t("title")}>
        <Suspense fallback={<SearchForm id="search-page" locale={locale} />}>
          <Results locale={locale} searchParams={searchParams} />
        </Suspense>
      </SimpleMain>
    </PageShell>
  );
}
