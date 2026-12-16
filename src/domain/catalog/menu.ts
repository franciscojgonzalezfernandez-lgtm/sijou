import type { Locale } from "@/i18n/locales";

import { isCollectionVisible, type CollectionVisibility } from "./taxonomy";
import {
  buildBreadcrumbs,
  childrenOf,
  type CategoryTree,
  type Crumb,
  isCategoryVisible,
  MAX_DEPTH,
} from "./tree";

/**
 * What the shop menu shows (F-020 CA-3, HU-1): the fixed links, the visible category tree and
 * the collections chosen for the menu. Pure: the store layer reads the data, the header renders
 * the result.
 */
export const FIXED_LINKS = ["products", "featured", "offers"] as const;
/** F-051 D-5: «Blog» follows them once an article is visible. */
export type FixedLink = (typeof FIXED_LINKS)[number] | "blog";

export const FIXED_PATHNAMES = {
  products: "/products",
  featured: "/featured",
  offers: "/offers",
  blog: "/blog",
} as const satisfies Record<FixedLink, string>;

export interface MenuCategory {
  id: number;
  name: string;
  /** Slugs from the root to this category, in the menu's language. */
  path: string[];
  children: MenuCategory[];
}

export interface MenuCollection {
  id: number;
  name: string;
  slug: string;
}

/** A content page marked «Mostrar en el menú» (F-050 CA-7). */
export interface MenuPage {
  id: number;
  name: string;
  slug: string;
}

export interface Menu {
  fixed: readonly FixedLink[];
  categories: MenuCategory[];
  collections: MenuCollection[];
  pages: readonly MenuPage[];
}

/** A collection as read for one language, with its menu checkbox (D-2). */
export interface CollectionEntry extends CollectionVisibility {
  id: number;
  showInMenu?: boolean | null;
}

function branch(tree: CategoryTree, parent: number | null, locale: Locale, level: number) {
  if (level > MAX_DEPTH) return [];
  return childrenOf(tree, parent).flatMap((node): MenuCategory[] => {
    // CA-6 of F-012: a hidden or untranslated category takes its whole branch with it.
    if (!isCategoryVisible(tree, node.id, locale)) return [];
    // Visible means every level has this language, so the trail is complete.
    const { path } = buildBreadcrumbs(tree, node.id, locale).at(-1) as Crumb;
    return [
      {
        id: node.id,
        name: node.names[locale] as string,
        path,
        children: branch(tree, node.id, locale, level + 1),
      },
    ];
  });
}

export function buildMenu(
  tree: CategoryTree,
  collections: readonly CollectionEntry[],
  locale: Locale,
  now: Date,
): Omit<Menu, "pages"> {
  return {
    fixed: FIXED_LINKS,
    categories: branch(tree, null, locale, 1),
    collections: collections
      .filter((c) => c.showInMenu === true && isCollectionVisible(c, now))
      .map((c) => ({ id: c.id, name: (c.name as string).trim(), slug: c.slug as string }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
  };
}
