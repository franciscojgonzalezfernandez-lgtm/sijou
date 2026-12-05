import "server-only";

import { getTranslations } from "next-intl/server";

import type { Crumb } from "@/domain/catalog/tree";
import { breadcrumbJsonLd, type Thing } from "@/domain/seo/json-ld";
import { metaTitle } from "@/domain/seo/meta";
import { serverEnv } from "@/env";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

/**
 * F-025 CA-1: a page's `<title>`, «{name} · Sijôu» in at most 60 characters, or the admin's own
 * title. Pages 2… of a listing say their number (CA-2) and never use the admin's title as is.
 */
export async function pageTitle(
  locale: Locale,
  name: string,
  { override, page = 1 }: { override?: string | null; page?: number } = {},
): Promise<string> {
  const [m, l] = await Promise.all([
    getTranslations({ locale, namespace: "Metadata" }),
    getTranslations({ locale, namespace: "Listing" }),
  ]);
  if (page === 1) return metaTitle(name, m("brand"), override);
  return metaTitle(name, m("brand"), null, (title) => l("pageTitle", { title, page }));
}

/** An absolute URL on this site, for JSON-LD, sitemaps and Open Graph. */
export function absoluteUrl(path: string): string {
  return new URL(path, serverEnv().NEXT_PUBLIC_SITE_URL).toString();
}

/** CA-6: `BreadcrumbList` from the home page through the category chain (and the page itself). */
export function breadcrumbData(
  locale: Locale,
  home: string,
  crumbs: readonly Crumb[],
  current?: { name: string; url: string },
): Thing {
  return breadcrumbJsonLd([
    { name: home, url: absoluteUrl(getPathname({ locale, href: "/" })) },
    ...crumbs.map((crumb) => ({
      name: crumb.name,
      url: absoluteUrl(
        getPathname({ locale, href: { pathname: "/[...path]", params: { path: crumb.path } } }),
      ),
    })),
    ...(current ? [current] : []),
  ]);
}
