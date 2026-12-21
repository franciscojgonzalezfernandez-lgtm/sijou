import "server-only";

import config from "@payload-config";
import { sql } from "@payloadcms/db-postgres";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG, OFFERS_TAG, shopProductWhere } from "@/collections/shared";
import { serverEnv } from "@/env";
import type { CardPrice } from "@/domain/catalog/listing";
import { mainImage } from "@/domain/products/gallery";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import { zurichToday } from "@/domain/stock/lots";
import { unitPrice } from "@/domain/products/unit-price";
import { DEFAULT_OFFER_DISCOUNT, isValidOfferDiscount, offerPrice } from "@/domain/stock/offers";
import type { Locale } from "@/i18n/locales";

import { variantLabel } from "./restock-notices";

/** F-014 CA-2, D-9: one variant with units on offer. */
export interface OfferCard {
  variantId: number;
  product: string;
  variant: string;
  slug: string;
  sku: string;
  image: (ResponsiveImage & { alt: string }) | null;
  price: CardPrice;
  /** `YYYY-MM-DD`: the earliest expiry among its offer lots. */
  expiresAt: string;
  units: number;
}

interface OfferRow extends Record<string, unknown> {
  variant_id: number;
  units: number | string;
  day: string | Date;
}

const dayText = (value: string | Date) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

/** F-014 D-11: what a variant has on offer right now. */
export interface OfferStock {
  units: number;
  /** `YYYY-MM-DD`: the earliest expiry among its offer lots (D-12). */
  expiresAt: string;
}

/**
 * F-014 D-11: units on offer (not expired) of these variants, read now without cache for the cart
 * and the checkout (constitution IV). A pack has no lots of its own, so it is never on offer.
 */
export async function offerStock(
  payload: Payload,
  variantIds: readonly number[],
): Promise<Map<number, OfferStock>> {
  const stock = new Map<number, OfferStock>();
  if (variantIds.length === 0) return stock;
  const { rows } = await payload.db.drizzle.execute<OfferRow>(sql`
    SELECT l.variant_id, sum(l.quantity_available) AS units,
      min((l.expires_at AT TIME ZONE 'Europe/Zurich')::date) AS day
    FROM lots l
    WHERE l.variant_id IN (${sql.join(
      variantIds.map((id) => sql`${id}`),
      sql`, `,
    )})
      AND l.offer_since IS NOT NULL AND l.quantity_available > 0 AND l.expires_at IS NOT NULL
      AND (l.expires_at AT TIME ZONE 'Europe/Zurich')::date >= ${zurichToday()}::date
    GROUP BY l.variant_id`);
  for (const row of rows) {
    stock.set(Number(row.variant_id), { units: Number(row.units), expiresAt: dayText(row.day) });
  }
  return stock;
}

/**
 * F-014 CA-2, D-9: the variants with units on offer (not expired), of products the shop shows,
 * soonest expiry first. Cached; any stock change expires `OFFERS_TAG`, and the hour-long life
 * drops a lot the night it expires even before the daily job retires it.
 */
export async function getOffers(locale: Locale): Promise<OfferCard[]> {
  "use cache";
  cacheTag(CATALOG_TAG, OFFERS_TAG);
  cacheLife("hours");
  const payload = await getPayload({ config });
  const { rows } = await payload.db.drizzle.execute<OfferRow>(sql`
    SELECT l.variant_id, sum(l.quantity_available) AS units,
      min((l.expires_at AT TIME ZONE 'Europe/Zurich')::date) AS day
    FROM lots l
    WHERE l.offer_since IS NOT NULL AND l.quantity_available > 0 AND l.expires_at IS NOT NULL
      AND (l.expires_at AT TIME ZONE 'Europe/Zurich')::date >= ${zurichToday()}::date
    GROUP BY l.variant_id
    ORDER BY day, l.variant_id`);
  if (rows.length === 0) return [];

  const { docs: variants } = await payload.find({
    collection: "variants",
    where: {
      and: [
        { id: { in: rows.map((row) => Number(row.variant_id)) } },
        { active: { equals: true } },
      ],
    },
    depth: 0,
    pagination: false,
    select: {
      product: true,
      sku: true,
      price: true,
      netQuantity: true,
      netUnit: true,
      size: true,
      scent: true,
      color: true,
    },
  });
  const productIds = [...new Set(variants.map((v) => Number(v.product)))];
  const { docs: products } = await payload.find({
    collection: "products",
    locale,
    where: { and: [{ id: { in: productIds } }, shopProductWhere] },
    depth: 1,
    pagination: false,
    select: { name: true, slug: true, gallery: true, options: true, offerDiscount: true },
  });
  const productById = new Map(products.map((p) => [p.id, p]));
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;

  return rows.flatMap((row): OfferCard[] => {
    const variant = variantById.get(Number(row.variant_id));
    const product = variant && productById.get(Number(variant.product));
    if (!variant || !product?.slug || !product.name || typeof variant.price !== "number") {
      return [];
    }
    const first = mainImage(product.gallery);
    const media = typeof first === "object" && first !== null ? first : null;
    const image = responsiveImage(media, origin);
    const discount = isValidOfferDiscount(product.offerDiscount)
      ? product.offerDiscount
      : DEFAULT_OFFER_DISCOUNT;
    const amount = offerPrice(variant.price, discount);
    // PAngV (L-05): the price per 100 ml or 100 g goes with every price shown.
    const unit = unitPrice(amount, variant.netQuantity, variant.netUnit);
    return [
      {
        variantId: variant.id,
        product: product.name,
        variant: variantLabel(product, variant),
        slug: product.slug,
        sku: variant.sku,
        image: image && media ? { ...image, alt: media.alt ?? "" } : null,
        price: {
          amount,
          from: false,
          compareAt: variant.price,
          unit: unit && { amount: unit.rappen / 100, per: unit.per },
          discountPercent: discount,
        },
        expiresAt: dayText(row.day),
        units: Number(row.units),
      },
    ];
  });
}
