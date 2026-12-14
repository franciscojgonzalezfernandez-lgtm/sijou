import type { Metadata } from "next";

import { getTranslations } from "next-intl/server";

import { Hero } from "@/components/home/hero";
import { HomeSections } from "@/components/home/home-sections";
import { PreviewNotice } from "@/components/home/preview-notice";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { siteJsonLd } from "@/domain/seo/json-ld";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { defaultLocale, isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getHome } from "@/lib/home";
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

/**
 * The home page (F-024): the blocks the admin published or, in draft mode, the latest draft
 * (CA-4). Until a home page is published, the «Brisa» hero of F-027.
 */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale: raw } = await params;
  const locale = isLocale(raw) ? raw : defaultLocale;
  const [home, m] = await Promise.all([
    getHome(locale),
    getTranslations({ locale, namespace: "Metadata" }),
  ]);
  const search = absoluteUrl(getPathname({ locale, href: "/search" }));
  return (
    <PageShell paths={homePaths()}>
      {home.preview && <PreviewNotice locale={locale} />}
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
        {home.sections.length > 0 ? (
          <HomeSections sections={home.sections} locale={locale} />
        ) : (
          <Hero locale={locale} />
        )}
      </main>
    </PageShell>
  );
}
