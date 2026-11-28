import type { LocalizedPaths } from "./alternates";
import { defaultLocale, isLocale, locales, type Locale } from "./locales";
import { getPathname } from "./navigation";

type FixedPathname = Parameters<typeof getPathname>[0]["href"] & string;

/** A fixed page's URL in every language, for hreflang and the language switchers. */
export function fixedPaths(pathname: FixedPathname): LocalizedPaths {
  return Object.fromEntries(
    locales.map((locale) => [locale, getPathname({ locale, href: pathname })]),
  ) as LocalizedPaths;
}

/** The page's locale from its params (the layout already answered 404 for unknown ones). */
export async function localeOf(params: Promise<{ locale: string }>): Promise<Locale> {
  const { locale } = await params;
  return isLocale(locale) ? locale : defaultLocale;
}
