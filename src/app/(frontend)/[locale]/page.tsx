import type { Metadata } from "next";

import { getTranslations } from "next-intl/server";

import { Hero } from "@/components/home/hero";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { siteJsonLd } from "@/domain/seo/json-ld";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { defaultLocale, isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { absoluteUrl } from "@/lib/seo";

function homePaths(): LocalizedPaths {
  return Object.fromEntries(
    locales.map((locale) => [locale, getPathname({ locale, href: "/" })]),
  ) as LocalizedPaths;
}

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: buildAlternates(isLocale(locale) ? locale : defaultLocale, homePaths()) };
}

export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale: param } = await params;
  const locale = isLocale(param) ? param : defaultLocale;
  const m = await getTranslations({ locale, namespace: "Metadata" });
  const search = absoluteUrl(getPathname({ locale, href: "/search" }));
  return (
    <PageShell paths={homePaths()}>
      <main id="main" tabIndex={-1} className="flex w-full flex-1 flex-col">
        {/* F-025 CA-6: who we are and the search box, for search engines. */}
        <JsonLd
          data={siteJsonLd({
            name: m("brand"),
            url: absoluteUrl(homePaths()[locale]),
            logo: absoluteUrl("/apple-icon"),
            searchUrl: `${search}?q={search_term_string}`,
          })}
        />
        <Hero locale={locale} />
      </main>
    </PageShell>
  );
}
