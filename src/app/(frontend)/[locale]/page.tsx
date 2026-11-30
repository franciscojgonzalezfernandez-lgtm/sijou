import type { Metadata } from "next";

import { Hero } from "@/components/home/hero";
import { PageShell } from "@/components/shell/page-shell";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { defaultLocale, isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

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
  const { locale } = await params;
  return (
    <PageShell paths={homePaths()}>
      <main id="main" tabIndex={-1} className="flex w-full flex-1 flex-col">
        <Hero locale={isLocale(locale) ? locale : defaultLocale} />
      </main>
    </PageShell>
  );
}
