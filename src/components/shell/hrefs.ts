import { FIXED_PATHNAMES, type FixedLink, type MenuCategory } from "@/domain/catalog/menu";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

export const fixedHref = (link: FixedLink) => FIXED_PATHNAMES[link];

export const categoryHref = (category: Pick<MenuCategory, "path">) => ({
  pathname: "/[...path]" as const,
  params: { path: category.path },
});

export const collectionHref = (slug: string) => ({
  pathname: "/collections/[slug]" as const,
  params: { slug },
});

export const pageHref = (slug: string) => ({
  pathname: "/pages/[slug]" as const,
  params: { slug },
});

type Href = Parameters<typeof getPathname>[0]["href"];

/** Marks the link to the page being shown (`aria-current="page"`). */
export function isCurrent(locale: Locale, href: Href, current: string): boolean {
  const same = (path: string) => decodeURI(path).replace(/\/$/, "");
  return same(getPathname({ locale, href })) === same(current);
}
