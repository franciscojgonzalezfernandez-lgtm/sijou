import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG, stockTag } from "@/collections/shared";
import { serverEnv } from "@/env";
import {
  type OfferedPackaging,
  type PackagingChoice,
  resolvePackaging,
  sortPackaging,
} from "@/domain/packaging/packaging";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import type { Locale } from "@/i18n/locales";

import { availabilityOf } from "./packs";

/** A packaging option as the cart shows it (F-016 CA-1). */
export interface PackagingOption extends OfferedPackaging {
  productId: number;
  name: string;
  description: string;
  image: (ResponsiveImage & { alt: string }) | null;
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

/**
 * CA-1, CA-5: the packaging options offered now — published, with an active variant and stock
 * available — cheapest first (D-4). Read fresh: the checkout (F-032) and the webhook (F-033)
 * check the customer's choice with it.
 */
export async function offeredPackaging(
  payload: Payload,
  locale: Locale,
): Promise<{ options: PackagingOption[]; productIds: number[] }> {
  const { docs: products } = await payload.find({
    collection: "products",
    locale,
    where: { and: [{ kind: { equals: "packaging" } }, { status: { equals: "published" } }] },
    select: { name: true, shortDescription: true, gallery: true },
    depth: 1,
    pagination: false,
  });
  const productIds = products.map((product) => product.id);
  if (productIds.length === 0) return { options: [], productIds };

  const { docs: variants } = await payload.find({
    collection: "variants",
    where: { and: [{ product: { in: productIds } }, { active: { equals: true } }] },
    select: { product: true, price: true },
    depth: 0,
    pagination: false,
    sort: "id",
  });
  const { available } = await availabilityOf(
    payload,
    variants.flatMap((variant) => {
      const product = idOf(variant.product);
      return product === null ? [] : [{ id: variant.id, product }];
    }),
  );

  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;
  const options = products.flatMap((product): PackagingOption[] => {
    // A packaging option has a single variant (no attributes); the first active one counts.
    const variant = variants.find((v) => idOf(v.product) === product.id);
    if (!variant || (available.get(variant.id) ?? 0) < 1) return [];
    const media = product.gallery?.[0]?.image;
    const photo = typeof media === "object" ? media : null;
    const image = responsiveImage(photo, origin);
    return [
      {
        variantId: variant.id,
        price: variant.price,
        productId: product.id,
        name: product.name,
        description: product.shortDescription ?? "",
        image: image && photo ? { ...image, alt: photo.alt ?? "" } : null,
      },
    ];
  });
  return { options: sortPackaging(options, locale), productIds };
}

/**
 * The options for the cart page (F-030), cached until the catalog changes or a packaging's stock
 * does (a lot received, adjusted or sold); a lot expiring at midnight changes no tag, so at most
 * an hour.
 */
export async function packagingOptions(locale: Locale): Promise<PackagingOption[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("hours");
  const payload = await getPayload({ config });
  const { options, productIds } = await offeredPackaging(payload, locale);
  for (const id of productIds) cacheTag(stockTag(id));
  return options;
}

/**
 * The customer's choice checked on the server (constitution IV): none, one option offered now,
 * or `removed` when it was switched off or sold out (edge case: the cart drops it and says so).
 */
export async function resolveChosenPackaging(
  payload: Payload,
  locale: Locale,
  chosenId: number | null | undefined,
): Promise<PackagingChoice<PackagingOption>> {
  if (chosenId === null || chosenId === undefined) return { kind: "none" };
  const { options } = await offeredPackaging(payload, locale);
  return resolvePackaging(options, chosenId);
}
