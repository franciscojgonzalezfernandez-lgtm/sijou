import type { Locale } from "@/i18n/locales";
import { isValidCompareAtPrice, type NetUnit, unitPrice } from "@/domain/products/unit-price";

import { childrenOf, type CategoryTree, isCategoryVisible } from "./tree";

/**
 * Product listings (F-021): what a product card shows and how a listing is paged. Pure: the
 * store layer reads products, variants and lots, the components render the result.
 */
export const PAGE_SIZE = 24;

/** D-2: the translated path segment before the page number (`/es/rostro/pagina/2`). */
export const PAGE_SEGMENT = { es: "pagina", en: "page", de: "seite" } as const satisfies Record<
  Locale,
  string
>;

/** True when `slug` is the page segment in `locale`: such a category would hide its pages. */
export function isPageSegment(slug: string | null | undefined, locale: Locale): boolean {
  return slug === PAGE_SEGMENT[locale];
}

/** An active variant as a card needs it, with its stock available now (F-013). */
export interface CardVariant {
  price: number;
  compareAtPrice?: number | null;
  netQuantity?: number | null;
  netUnit?: NetUnit | null;
  available: number;
  /** F-017: whole percent off, when a promotion lowered the price. */
  discountPercent?: number | null;
}

export interface CardPrice {
  /** CHF. */
  amount: number;
  /** The variants do not all cost the same: «Desde 24,90 CHF». */
  from: boolean;
  /** CHF, the cheapest variant's «before» price (F-011), only when higher than the price. */
  compareAt: number | null;
  /** PAngV (L-05, D-4): the cheapest variant's price per 100 ml or 100 g. */
  unit: { amount: number; per: `100 ${NetUnit}` } | null;
  /** F-017 CA-5: the cheapest variant's percent off, with a promotion. */
  discountPercent: number | null;
}

/** D-4: the cheapest active variant's price, with its «before» and unit prices. */
export function cardPrice(variants: readonly CardVariant[]): CardPrice | null {
  const [cheapest] = [...variants].sort((a, b) => a.price - b.price);
  if (!cheapest) return null;
  const compareAt = cheapest.compareAtPrice ?? null;
  const unit = unitPrice(cheapest.price, cheapest.netQuantity, cheapest.netUnit);
  return {
    amount: cheapest.price,
    from: new Set(variants.map((v) => Math.round(v.price * 100))).size > 1,
    compareAt:
      compareAt !== null && isValidCompareAtPrice(cheapest.price, compareAt) ? compareAt : null,
    unit: unit && { amount: unit.rappen / 100, per: unit.per },
    discountPercent: cheapest.discountPercent ?? null,
  };
}

export const LOW_STOCK = 5;

export type StockBadge =
  { kind: "soldOut" } | { kind: "reservable" } | { kind: "few"; count: number } | null;

/**
 * D-3: each variant has its own stock. Sold out when no active variant has units; «only X left»
 * when exactly one variant has stock and it is 5 or fewer (X is that variant's own stock). With
 * stock in two or more variants, no badge: the product page shows each one (F-022). Without
 * any, «Se puede reservar» while the shop takes reservations (F-060).
 */
export function stockBadge(available: readonly number[], reservable = false): StockBadge {
  const inStock = available.filter((units) => units > 0);
  if (inStock.length === 0) return reservable ? { kind: "reservable" } : { kind: "soldOut" };
  const [only] = inStock;
  return inStock.length === 1 && only !== undefined && only <= LOW_STOCK
    ? { kind: "few", count: only }
    : null;
}

/**
 * CA-3: the category and every visible category below it, in one language. A hidden or
 * untranslated subcategory takes its whole branch with it, as in the menu.
 */
export function categoryScope(tree: CategoryTree, id: number, locale: Locale): number[] {
  if (!isCategoryVisible(tree, id, locale)) return [];
  const scope: number[] = [];
  const pending = [id];
  const seen = new Set<number>();
  while (pending.length > 0) {
    const current = pending.pop() as number;
    if (seen.has(current)) continue;
    seen.add(current);
    scope.push(current);
    for (const child of childrenOf(tree, current)) {
      if (isCategoryVisible(tree, child.id, locale)) pending.push(child.id);
    }
  }
  return scope;
}

/** Number of pages of a listing: an empty one still has its first page (CA-7). */
export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** Page numbers from the URL: «2», «3»… Page 1 is the base URL, never `/pagina/1` (CA-6). */
export function parsePageNumber(value: string): number | null {
  return /^[1-9]\d*$/.test(value) && Number(value) >= 2 ? Number(value) : null;
}

/**
 * Splits a category URL into its slug path and page (D-2): `["rostro", "pagina", "2"]` is page 2
 * of `["rostro"]`. Null when the page part is invalid (`pagina/1`, `pagina/x`): a 404.
 */
export function splitCategoryPage(
  segments: readonly string[],
  locale: Locale,
): { path: string[]; page: number } | null {
  const index = segments.length - 2;
  if (index < 1 || segments[index] !== PAGE_SEGMENT[locale]) {
    return { path: [...segments], page: 1 };
  }
  const page = parsePageNumber(segments[index + 1] as string);
  return page === null ? null : { path: segments.slice(0, index), page };
}

/** The products of one page, from a full ordered list. */
export function pageSlice<T>(items: readonly T[], page: number): T[] {
  return items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
}

/** CA-5: newest first by first publication (D-1), then by name in that language. */
export function byNewest<T extends { publishedAt?: string | null; name: string }>(
  locale: Locale,
): (a: T, b: T) => number {
  return (a, b) =>
    (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") ||
    a.name.localeCompare(b.name, locale);
}
