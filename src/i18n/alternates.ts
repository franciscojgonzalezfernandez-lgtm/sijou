import type { Metadata } from "next";

import { defaultLocale, locales, type Locale } from "./locales";

/** Absolute or root-relative path of the same page in each language. */
export type LocalizedPaths = Record<Locale, string>;

/**
 * Canonical URL + hreflang alternates for one page (F-003 CA-5, RF-SEO-03).
 * Relative paths resolve against `metadataBase` (NEXT_PUBLIC_SITE_URL) set in the root layout.
 * F-025 CA-3 (plan D-8): only the languages where the page `exists` are linked; x-default is
 * English when it exists, else the first language that does.
 */
export function buildAlternates(
  locale: Locale,
  paths: LocalizedPaths,
  exists: (locale: Locale) => boolean = () => true,
): Metadata["alternates"] {
  const languages: Record<string, string> = {};
  const present = locales.filter((l) => l === locale || exists(l));
  for (const l of present) languages[l] = paths[l];
  const fallback = present.includes(defaultLocale) ? defaultLocale : (present[0] as Locale);
  languages["x-default"] = paths[fallback];
  return { canonical: paths[locale], languages };
}
