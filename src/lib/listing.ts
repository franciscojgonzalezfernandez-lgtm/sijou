import "server-only";

import config from "@payload-config";
import { cacheTag } from "next/cache";
import { getPayload, type Payload, type Where } from "payload";

import { CATALOG_TAG, shopProductWhere, stockTag } from "@/collections/shared";
import { SETTINGS_TAG } from "@/globals/Settings";
import { serverEnv } from "@/env";
import {
  byNewest,
  type CardPrice,
  cardPrice,
  categoryScope,
  pageCount,
  pageSlice,
  stockBadge,
  type StockBadge,
} from "@/domain/catalog/listing";
import { mainImage } from "@/domain/products/gallery";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import type { NetUnit } from "@/domain/products/unit-price";
import { canReserve } from "@/domain/orders/reservations";
import { expiryDay, zurichToday } from "@/domain/stock/lots";
import { promotedPrice } from "@/domain/promotions/price";
import type { Locale } from "@/i18n/locales";

import { categoryTree } from "./navigation";
import { promotionsForPage, promotionTargets } from "./promotions";
import { getSettings } from "./settings";
import { availabilityOf } from "./packs";

/** One product card (F-021 CA-4). */
export interface ProductCard {
  id: number;
  name: string;
  slug: string;
  image: (ResponsiveImage & { alt: string }) | null;
  price: CardPrice | null;
  badge: StockBadge;
}

/** One page of a listing (CA-6). `page` beyond `pages` means the URL is a 404. */
export interface Listing {
  products: ProductCard[];
  page: number;
  pages: number;
  total: number;
}

/** A product in a listing's order, before its card is read. */
export interface Entry {
  id: number;
  name: string;
  publishedAt: string | null;
}

interface VariantRow {
  id: number;
  product: number;
  price: number;
  compareAtPrice: number | null;
  netQuantity: number | null;
  netUnit: NetUnit | null;
}

const productId = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

/** Published products matching `where`, as light entries, in that language. */
async function entries(payload: Payload, locale: Locale, where: Where): Promise<Entry[]> {
  const { docs } = await payload.find({
    collection: "products",
    locale,
    where: { and: [where, shopProductWhere] },
    select: { name: true, slug: true, publishedAt: true },
    depth: 0,
    pagination: false,
  });
  return docs.flatMap((doc) =>
    doc.name && doc.slug
      ? [{ id: doc.id, name: doc.name, publishedAt: doc.publishedAt ?? null }]
      : [],
  );
}

/** Active variants of these products, keyed by product. */
async function activeVariants(
  payload: Payload,
  ids: readonly number[],
): Promise<Map<number, VariantRow[]>> {
  const byProduct = new Map<number, VariantRow[]>();
  if (ids.length === 0) return byProduct;
  const { docs } = await payload.find({
    collection: "variants",
    where: { and: [{ product: { in: [...ids] } }, { active: { equals: true } }] },
    select: { product: true, price: true, compareAtPrice: true, netQuantity: true, netUnit: true },
    depth: 0,
    pagination: false,
  });
  for (const doc of docs) {
    const product = productId(doc.product);
    if (product === null || typeof doc.price !== "number") continue;
    const list = byProduct.get(product) ?? [];
    list.push({
      id: doc.id,
      product,
      price: doc.price,
      compareAtPrice: doc.compareAtPrice ?? null,
      netQuantity: doc.netQuantity ?? null,
      netUnit: doc.netUnit ?? null,
    });
    byProduct.set(product, list);
  }
  return byProduct;
}

/**
 * One page of `ordered` (already in the listing's order): leaves out products without an active
 * variant, then reads the cards of that page only. Tags the cache entry with each shown
 * product's stock tag (D-3).
 */
export async function listingPage(
  payload: Payload,
  locale: Locale,
  ordered: readonly Entry[],
  page: number,
): Promise<Listing> {
  const { promotions, now } = await promotionsForPage();
  const variants = await activeVariants(
    payload,
    ordered.map((entry) => entry.id),
  );
  const sellable = ordered.filter((entry) => variants.has(entry.id));
  const shown = pageSlice(sellable, page);
  const result: Listing = {
    products: [],
    page,
    pages: pageCount(sellable.length),
    total: sellable.length,
  };
  if (shown.length === 0) return result;

  cacheTag(...shown.map((entry) => stockTag(entry.id)));
  const ids = shown.map((entry) => entry.id);
  const [{ docs }, stock, targets] = await Promise.all([
    payload.find({
      collection: "products",
      locale,
      where: { id: { in: ids } },
      select: {
        name: true,
        slug: true,
        gallery: true,
        status: true,
        kind: true,
        restockType: true,
        restockBy: true,
      },
      depth: 1,
      pagination: false,
    }),
    // F-015 CA-3: packs count what their components allow.
    availabilityOf(
      payload,
      ids.flatMap((id) => variants.get(id) ?? []),
    ),
    promotionTargets(payload, ids),
  ]);
  // A component's stock change refreshes the listings that show its packs (F-021 D-3).
  if (stock.componentProducts.length) cacheTag(...stock.componentProducts.map(stockTag));
  const unitsOf = (id: number) => stock.available.get(id) ?? 0;
  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const today = zurichToday(new Date(now));

  result.products = shown.flatMap((entry): ProductCard[] => {
    const doc = byId.get(entry.id);
    if (!doc?.slug) return [];
    const own = variants.get(entry.id) ?? [];
    const first = mainImage(doc.gallery);
    const media = typeof first === "object" && first !== null ? first : null;
    const image = responsiveImage(media, origin);
    return [
      {
        id: doc.id,
        name: doc.name,
        slug: doc.slug,
        image: image && media ? { ...image, alt: media.alt ?? "" } : null,
        price: cardPrice(
          own.map((v) => ({
            ...v,
            ...promotedPrice(v, targets.get(doc.id) ?? noTarget(doc.id), promotions, now),
            available: unitsOf(v.id),
          })),
        ),
        // F-060 CA-14: only shown when no variant has stock, so any of them will do.
        badge: stockBadge(
          own.map((v) => unitsOf(v.id)),
          canReserve(
            {
              status: doc.status,
              kind: doc.kind,
              restockType: doc.restockType,
              active: true,
              available: 0,
              restockBy: expiryDay(doc.restockBy),
            },
            today,
          ),
        ),
      },
    ];
  });
  return result;
}

/** Without catalogue data, a product is only reached by promotions on the product itself. */
const noTarget = (product: number) => ({ product, categories: [], collections: [] });

/**
 * Common cache tags of every listing (CA-8, D-3). The lifetime comes from `listingPage`: at most
 * an hour, since a lot expires at midnight without any write (F-014 sharpens it), and shorter
 * when a promotion starts or ends sooner (F-017 D-3).
 */
function listingCache(...tags: string[]): void {
  cacheTag(CATALOG_TAG, ...tags);
}

/** CA-3, CA-5: a visible category with all its visible subcategories, newest first. */
export async function getCategoryListing(
  locale: Locale,
  categoryId: number,
  page: number,
): Promise<Listing> {
  "use cache";
  listingCache();
  const payload = await getPayload({ config });
  const scope = categoryScope(await categoryTree(payload), categoryId, locale);
  const found =
    scope.length === 0 ? [] : await entries(payload, locale, { categories: { in: scope } });
  return listingPage(payload, locale, found.sort(byNewest(locale)), page);
}

/** Products of a collection in its hand-made order (CA-5). */
async function collectionEntries(payload: Payload, locale: Locale, where: Where): Promise<Entry[]> {
  const { docs } = await payload.find({
    collection: "product-collections",
    locale,
    where: { and: [where, { status: { equals: "published" } }] },
    select: { products: true },
    depth: 0,
    limit: 1,
    pagination: false,
  });
  const order = (docs[0]?.products ?? []).map(productId).filter((id) => id !== null);
  return orderedEntries(payload, locale, order);
}

/**
 * The shop products among `ids`, in that hand-made order (collections, the home page's
 * featured products). Archived, hidden or packaging products drop out (F-024 edge case).
 */
export async function orderedEntries(
  payload: Payload,
  locale: Locale,
  ids: readonly number[],
): Promise<Entry[]> {
  if (ids.length === 0) return [];
  const found = new Map(
    (await entries(payload, locale, { id: { in: [...ids] } })).map((entry) => [entry.id, entry]),
  );
  return ids.flatMap((id) => {
    const entry = found.get(id);
    return entry ? [entry] : [];
  });
}

/**
 * A collection's products in its hand-made order (CA-5). The collection page checks its dates
 * (F-012) before showing this.
 */
export async function getCollectionListing(
  locale: Locale,
  slug: string,
  page: number,
): Promise<Listing> {
  "use cache";
  listingCache();
  const payload = await getPayload({ config });
  return listingPage(
    payload,
    locale,
    await collectionEntries(payload, locale, { slug: { equals: slug } }),
    page,
  );
}

/** «Todos los productos» (CA-5b): every published product, newest first. */
export async function getAllProductsListing(locale: Locale, page: number): Promise<Listing> {
  "use cache";
  listingCache();
  const payload = await getPayload({ config });
  const found = await entries(payload, locale, { id: { exists: true } });
  return listingPage(payload, locale, found.sort(byNewest(locale)), page);
}

/**
 * «Destacados» (CA-5b, F-020 D-1): the collection chosen in Configuración, in its hand-made
 * order. Its dates do not apply: the page is the menu's own.
 */
export async function getFeaturedListing(locale: Locale, page: number): Promise<Listing> {
  "use cache";
  listingCache(SETTINGS_TAG);
  const { featuredCollection } = await getSettings();
  const payload = await getPayload({ config });
  const found =
    featuredCollection === null
      ? []
      : await collectionEntries(payload, locale, { id: { equals: featuredCollection } });
  return listingPage(payload, locale, found, page);
}
