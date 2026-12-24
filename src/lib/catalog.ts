import "server-only";

import config from "@payload-config";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload } from "payload";

import { CATALOG_TAG, shopProductWhere, stockTag } from "@/collections/shared";
import { serverEnv } from "@/env";
import { type CardPrice, cardPrice } from "@/domain/catalog/listing";
import { buildBreadcrumbs, type Crumb, isCategoryVisible } from "@/domain/catalog/tree";
import { openGraphImage, responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import { type PageOption, type PageVariant, sortByOptions } from "@/domain/products/product-page";
import { contentLocales } from "@/domain/products/readiness";
import type { RestockType } from "@/domain/products/status";
import { valuesOf } from "@/domain/products/variant-options";
import { isPack } from "@/domain/packs/packs";
import { promotedPrice } from "@/domain/promotions/price";
import type { Locale } from "@/i18n/locales";
import { reserveUntil } from "@/domain/orders/reservations";
import { expiryDay, zurichToday } from "@/domain/stock/lots";
import type { Product } from "@/payload-types";

import { categoryTree } from "./navigation";
import { promotionsForPage, promotionTargets } from "./promotions";
import { availabilityOf, type PackContentLine, packContents } from "./packs";

export interface ProductPageVariant extends PageVariant {
  /** F-060 CA-2: the latest day of a reservation, or null when it cannot be reserved. */
  reserveUntil: string | null;
  /** This variant's own price, «before» price and unit price (F-021 D-4). */
  price: CardPrice;
  /** F-025 CA-6: ISO end of the promotion that sets the price, if any. */
  priceValidUntil: string | null;
}

export interface ProductPhoto {
  image: ResponsiveImage & { alt: string };
  /** F-025 CA-7: absolute URL of the 1200×630 crop (or the best size there is), for sharing. */
  share: { url: string; width: number; height: number } | null;
  /** Variants this photo shows; empty = the whole product (F-011 CA-5). */
  variants: number[];
}

export interface StoreProduct {
  id: number;
  name: string;
  shortDescription: string | null;
  /** F-025 CA-1: title and description written in the admin, used before the automatic ones. */
  seo: { title: string | null; description: string | null };
  description: SerializedEditorState | null;
  slugs: Record<Locale, string>;
  restockType: RestockType;
  /** F-015 CA-5: what a pack contains; empty for any other product. */
  contents: PackContentLine[];
  /** Attributes with their values' labels in this language, in the admin's order. */
  options: PageOption[];
  /** Active variants in option order; the page opens on `defaultVariant` (D-6). */
  variants: ProductPageVariant[];
  photos: ProductPhoto[];
  /** The main (first visible) category, from the root, for the breadcrumbs. */
  breadcrumbs: Crumb[];
  details: {
    inci: string | null;
    usage: string | null;
    warnings: string | null;
    allergens: string | null;
    certifications: string | null;
    pao: string | null;
  };
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

function pageOptions(options: Product["options"]): PageOption[] {
  return (options ?? []).flatMap((option) => {
    const values = (option.values ?? []).flatMap((value) =>
      value.code && value.label ? [{ code: value.code, label: value.label }] : [],
    );
    return values.length ? [{ attribute: option.attribute, values }] : [];
  });
}

/**
 * A published product in one language, for its page (F-022). Cached until the catalog changes or
 * one of its variants' stock does (`stock:{product}`, F-021 D-3); a lot expiring at midnight
 * changes no tag, so the page lives at most an hour, and less when a promotion starts or ends
 * sooner (F-017 D-3).
 */
export async function getPublishedProduct(
  locale: Locale,
  slug: string,
): Promise<StoreProduct | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  // At most an hour, shorter when a promotion starts or ends sooner (F-017 D-3).
  const { promotions, now } = await promotionsForPage();

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "products",
    locale,
    where: { and: [{ slug: { equals: slug } }, shopProductWhere] },
    depth: 1,
    limit: 1,
    pagination: false,
  });
  const product = docs[0];
  if (!product?.slug) return null;
  cacheTag(stockTag(product.id));

  const [all, { docs: variantDocs }, tree, targets] = await Promise.all([
    payload.findByID({
      collection: "products",
      id: product.id,
      locale: "all",
      depth: 0,
      select: { slug: true },
    }),
    payload.find({
      collection: "variants",
      where: { and: [{ product: { equals: product.id } }, { active: { equals: true } }] },
      depth: 0,
      pagination: false,
    }),
    categoryTree(payload),
    promotionTargets(payload, [product.id]),
  ]);
  const target = targets.get(product.id) ?? {
    product: product.id,
    categories: [],
    collections: [],
  };

  const slugs = (all.slug ?? {}) as unknown as Partial<Record<Locale, string>>;
  if (contentLocales.some((l) => !slugs[l])) return null;

  const pack = isPack(product.kind);
  const [stock, contents] = await Promise.all([
    availabilityOf(payload, variantDocs),
    pack ? packContents(payload, product.components, locale) : [],
  ]);
  // F-015: a component's stock change refreshes its packs' pages too (F-021 D-3).
  if (stock.componentProducts.length) cacheTag(...stock.componentProducts.map(stockTag));
  const options = pageOptions(product.options);
  const today = zurichToday(new Date(now));
  const variants = sortByOptions(
    variantDocs.map((doc): ProductPageVariant => {
      const available = stock.available.get(doc.id) ?? 0;
      const promoted = promotedPrice(doc, target, promotions, now);
      return {
        id: doc.id,
        sku: doc.sku,
        values: valuesOf(doc),
        available,
        reserveUntil: reserveUntil(
          {
            status: product.status,
            kind: product.kind,
            restockType: product.restockType,
            active: true,
            available,
            restockBy: expiryDay(product.restockBy),
          },
          today,
        ),
        price: cardPrice([{ ...doc, ...promoted, available }]) as CardPrice,
        priceValidUntil: promoted.promotion?.endsAt ?? null,
      };
    }),
    options,
  );

  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;
  const photos = (product.gallery ?? []).flatMap((row): ProductPhoto[] => {
    const media = typeof row.image === "object" ? row.image : null;
    const image = responsiveImage(media, origin);
    if (!image || !media) return [];
    const ids = (row.variants ?? []).map(idOf).filter((id) => id !== null);
    const og = openGraphImage(media);
    const share = og && { ...og, url: new URL(og.url, origin).toString() };
    return [{ image: { ...image, alt: media.alt ?? "" }, share, variants: ids }];
  });

  const main = (product.categories ?? [])
    .map(idOf)
    .find((id) => id !== null && isCategoryVisible(tree, id, locale));

  return {
    id: product.id,
    name: product.name,
    shortDescription: product.shortDescription ?? null,
    seo: { title: product.seo?.title ?? null, description: product.seo?.description ?? null },
    description: (product.description as SerializedEditorState | null | undefined) ?? null,
    slugs: slugs as Record<Locale, string>,
    // F-015 CA-7: a sold-out pack promises no restock (no reservation, no «Avísame»).
    restockType: pack ? "limited" : (product.restockType ?? "replenishable"),
    contents,
    options,
    variants,
    photos,
    breadcrumbs: main === undefined || main === null ? [] : buildBreadcrumbs(tree, main, locale),
    details: {
      inci: product.inci ?? null,
      usage: product.usage ?? null,
      warnings: product.warnings ?? null,
      allergens: product.allergens ?? null,
      certifications: product.certifications ?? null,
      pao: product.pao ?? null,
    },
  };
}

/** Slugs of published products in one language, for `generateStaticParams`. */
export async function getPublishedSlugs(locale: Locale): Promise<string[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("max");

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "products",
    locale,
    where: shopProductWhere,
    select: { slug: true },
    depth: 0,
    pagination: false,
  });
  return docs.flatMap((doc) => (doc.slug ? [doc.slug] : []));
}
