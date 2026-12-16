import { FIXED_LINKS } from "@/domain/catalog/menu";

/** The fixed pages a home link can lead to (the blog is reached from the menu). */
type FixedLink = (typeof FIXED_LINKS)[number];

/** What a button or a link of the home page points to (F-024 D-4). */
export const LINK_TYPES = ["product", "category", "collection", "page", "url"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const LINK_TYPE_LABELS: Record<LinkType, string> = {
  product: "Producto",
  category: "Categoría",
  collection: "Colección",
  page: "Página fija",
  url: "URL externa",
};

export const FIXED_PAGE_LABELS: Record<FixedLink, string> = {
  products: "Todos los productos",
  featured: "Destacados",
  offers: "Ofertas",
};

/** The link as stored: a type and the one target that type uses. */
export interface LinkInput {
  type?: LinkType | null;
  product?: number | null;
  category?: number | null;
  collection?: number | null;
  page?: string | null;
  url?: string | null;
}

/** Where a link goes, in one language. The storefront turns it into an `href`. */
export type LinkTarget =
  | { kind: "product"; slug: string }
  | { kind: "category"; path: string[] }
  | { kind: "collection"; slug: string }
  | { kind: "page"; page: FixedLink }
  | { kind: "url"; url: string };

/** The visible targets in the page's language, read by the store layer. */
export interface LinkTargets {
  products: ReadonlyMap<number, string>;
  categories: ReadonlyMap<number, readonly string[]>;
  collections: ReadonlyMap<number, string>;
}

/** D-4: only absolute `https://` addresses leave the shop. */
export function isExternalUrl(value: string | null | undefined): value is string {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

const isFixedPage = (value: unknown): value is FixedLink =>
  FIXED_LINKS.includes(value as FixedLink);

/** Whether the stored link is set at all (no type = no link). */
export function hasLink(link: LinkInput | null | undefined): boolean {
  return Boolean(link?.type);
}

/** Whether a link that is set names its target (checked before publishing). */
export function isLinkComplete(link: LinkInput): boolean {
  switch (link.type) {
    case "product":
      return typeof link.product === "number";
    case "category":
      return typeof link.category === "number";
    case "collection":
      return typeof link.collection === "number";
    case "page":
      return isFixedPage(link.page);
    case "url":
      return isExternalUrl(link.url);
    default:
      return false;
  }
}

/**
 * The link's target in one language, or `null` when there is no link or its target is not
 * visible any more (an archived product, a hidden category): the button is then left out and
 * the block stays (F-024 edge case).
 */
export function resolveLink(
  link: LinkInput | null | undefined,
  targets: LinkTargets,
): LinkTarget | null {
  if (!link) return null;
  switch (link.type) {
    case "product": {
      const slug = typeof link.product === "number" ? targets.products.get(link.product) : null;
      return slug ? { kind: "product", slug } : null;
    }
    case "category": {
      const path = typeof link.category === "number" ? targets.categories.get(link.category) : null;
      return path?.length ? { kind: "category", path: [...path] } : null;
    }
    case "collection": {
      const slug =
        typeof link.collection === "number" ? targets.collections.get(link.collection) : null;
      return slug ? { kind: "collection", slug } : null;
    }
    case "page":
      return isFixedPage(link.page) ? { kind: "page", page: link.page } : null;
    case "url":
      return isExternalUrl(link.url) ? { kind: "url", url: link.url } : null;
    default:
      return null;
  }
}
