import type { Metadata } from "next";

import { Hero } from "@/components/home/hero";
import { HomeSections } from "@/components/home/home-sections";
import { PreviewNotice } from "@/components/home/preview-notice";
import { PageShell } from "@/components/shell/page-shell";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { defaultLocale, isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getHome } from "@/lib/home";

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
  const home = await getHome(locale);
  return (
    <PageShell paths={homePaths()}>
      {home.preview && <PreviewNotice locale={locale} />}
      <main id="main" tabIndex={-1} className="flex w-full flex-1 flex-col">
        {home.sections.length > 0 ? (
          <HomeSections sections={home.sections} locale={locale} />
        ) : (
          <Hero locale={locale} />
        )}
      </main>
    </PageShell>
  );
}
