import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { PROMOTIONS, PROMOTIONS_TAG } from "@/collections/Promotions";
import { withAncestors } from "@/domain/catalog/tree";
import {
  type PromotedPrice,
  type Promotion,
  promotedPrice,
  type PromotionTarget,
  promotionTypes,
  secondsToNextChange,
} from "@/domain/promotions/price";

import { categoryTree } from "./navigation";

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

const ids = (list: unknown): number[] =>
  Array.isArray(list) ? list.map(idOf).filter((id) => id !== null) : [];

/** Active promotions that have not ended yet, uncached (CA-6: checkout reads them fresh). */
async function readPromotions(payload: Payload): Promise<Promotion[]> {
  const { docs } = await payload.find({
    collection: PROMOTIONS,
    where: {
      and: [{ active: { equals: true } }, { endsAt: { greater_than: new Date().toISOString() } }],
    },
    depth: 0,
    pagination: false,
  });
  return docs.flatMap((doc): Promotion[] =>
    promotionTypes.includes(doc.type)
      ? [
          {
            id: doc.id,
            name: doc.name,
            type: doc.type,
            value: doc.value,
            products: ids(doc.products),
            categories: ids(doc.categories),
            collections: ids(doc.collections),
            startsAt: doc.startsAt,
            endsAt: doc.endsAt,
            active: doc.active ?? false,
          },
        ]
      : [],
  );
}

/** D-3: the promotions the shop shows, cached until a promotion is saved. */
export async function getActivePromotions(): Promise<Promotion[]> {
  "use cache";
  cacheTag(PROMOTIONS_TAG);
  cacheLife("hours");
  return readPromotions(await getPayload({ config }));
}

/**
 * D-3: for a cached listing or product page. Tags it with the promotions and makes it live only
 * until the next promotion starts or ends (an explicit outer `cacheLife` wins over inner ones, so
 * each page sets its own). The page is regenerated on the first visit after that moment.
 */
export async function promotionsForPage(): Promise<{ promotions: Promotion[]; now: number }> {
  const promotions = await getActivePromotions();
  const now = Date.now();
  cacheTag(PROMOTIONS_TAG);
  cacheLife({ stale: 60, revalidate: secondsToNextChange(promotions, now), expire: 86_400 });
  return { promotions, now };
}

/** D-2: each product's categories (with their ancestors) and collections. */
export async function promotionTargets(
  payload: Payload,
  productIds: readonly number[],
): Promise<Map<number, PromotionTarget>> {
  const targets = new Map<number, PromotionTarget>();
  if (productIds.length === 0) return targets;
  const [{ docs: products }, { docs: collections }, tree] = await Promise.all([
    payload.find({
      collection: "products",
      where: { id: { in: [...productIds] } },
      select: { categories: true, status: true },
      depth: 0,
      pagination: false,
    }),
    payload.find({
      collection: "product-collections",
      where: { products: { in: [...productIds] } },
      select: { products: true },
      depth: 0,
      pagination: false,
    }),
    categoryTree(payload),
  ]);
  for (const product of products) {
    targets.set(product.id, {
      product: product.id,
      categories: withAncestors(tree, ids(product.categories)),
      collections: collections
        .filter((collection) => ids(collection.products).includes(product.id))
        .map((collection) => collection.id),
      archived: product.status === "archived",
    });
  }
  return targets;
}

/**
 * CA-6, CA-7, D-1: the price of one variant right now, read without any cache. The cart (F-030),
 * the checkout (F-032) and the payment webhook (F-033) call it, and an order line stores the
 * result as it is. `null` when the variant does not exist.
 */
export async function linePrice(
  variantId: number,
  now: number = Date.now(),
): Promise<PromotedPrice | null> {
  const payload = await getPayload({ config });
  const variant = await payload
    .findByID({ collection: "variants", id: variantId, depth: 0 })
    .catch(() => null);
  const product = idOf(variant?.product);
  if (!variant || product === null) return null;
  const [promotions, targets] = await Promise.all([
    readPromotions(payload),
    promotionTargets(payload, [product]),
  ]);
  const target = targets.get(product) ?? { product, categories: [], collections: [] };
  return promotedPrice(variant, target, promotions, now);
}
