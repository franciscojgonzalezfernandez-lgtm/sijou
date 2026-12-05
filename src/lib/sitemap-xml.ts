import "server-only";

import { type SitemapUrl } from "@/domain/seo/sitemap";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { locales, type Locale } from "@/i18n/locales";

import { absoluteUrl } from "./seo";
import type { SitemapPage } from "./sitemap";

/** CA-3, CA-4: the pages that exist in `locale`, each with its other languages as alternates. */
export function sitemapUrls(pages: readonly SitemapPage[], locale: Locale): SitemapUrl[] {
  return pages.flatMap((page) => {
    const path = page.paths[locale];
    if (!path) return [];
    const paths = Object.fromEntries(
      locales.map((l) => [l, page.paths[l] ?? ""]),
    ) as LocalizedPaths;
    const languages = buildAlternates(locale, paths, (l) => Boolean(page.paths[l]))?.languages;
    return [
      {
        loc: absoluteUrl(path),
        lastmod: page.lastmod,
        alternates: Object.fromEntries(
          Object.entries(languages ?? {}).map(([lang, href]) => [
            lang,
            absoluteUrl(href as string),
          ]),
        ),
      },
    ];
  });
}
