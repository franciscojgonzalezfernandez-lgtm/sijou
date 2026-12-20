import "server-only";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { type WishStatus, wishStatus } from "@/domain/account/account";
import { isVisibleInStore } from "@/domain/products/status";
import type { Locale } from "@/i18n/locales";

import { availabilityOf } from "./packs";

/** F-034 CA-3: a customer's wishlist, by account id from the session (plan D-10). */

/** More than any wishlist needs; keeps one account from growing the table without end. */
export const MAX_WISHES = 200;

/** The ids of the saved products, for the hearts of the page. */
export async function wishedIds(payload: Payload, userId: string): Promise<number[]> {
  const { rows } = await payload.db.drizzle.execute<{ product_id: number }>(
    sql`SELECT product_id FROM wishlist WHERE user_id = ${userId}`,
  );
  return rows.map((row) => Number(row.product_id));
}

/**
 * Saves the product, or removes it when it was saved. Returns whether it is saved now. A product
 * the shop does not show cannot be added (it can still be removed).
 */
export async function toggleWish(
  payload: Payload,
  userId: string,
  productId: number,
): Promise<boolean> {
  const db = payload.db.drizzle;
  const removed = await db.execute(
    sql`DELETE FROM wishlist WHERE user_id = ${userId} AND product_id = ${productId}`,
  );
  if ((removed.rowCount ?? 0) > 0) return false;
  const product = await payload.findByID({
    collection: "products",
    id: productId,
    depth: 0,
    select: { status: true, kind: true },
    disableErrors: true,
  });
  if (!product || !isVisibleInStore(product.status, product.kind)) return false;
  await db.execute(sql`
    INSERT INTO wishlist (user_id, product_id)
    SELECT ${userId}, ${productId}
    WHERE (SELECT count(*) FROM wishlist WHERE user_id = ${userId}) < ${MAX_WISHES}
    ON CONFLICT DO NOTHING`);
  return true;
}

export async function removeWish(
  payload: Payload,
  userId: string,
  productId: number,
): Promise<void> {
  await payload.db.drizzle.execute(
    sql`DELETE FROM wishlist WHERE user_id = ${userId} AND product_id = ${productId}`,
  );
}

export interface Wish {
  id: number;
  name: string;
  /** Null when the shop no longer shows the product: listed, but not linked. */
  slug: string | null;
  status: WishStatus;
}

/** CA-3: the saved products, newest first, each marked as it stands today. */
export async function wishlist(payload: Payload, userId: string, locale: Locale): Promise<Wish[]> {
  const { rows } = await payload.db.drizzle.execute<{ product_id: number }>(
    sql`SELECT product_id FROM wishlist WHERE user_id = ${userId} ORDER BY created_at DESC`,
  );
  const ids = rows.map((row) => Number(row.product_id));
  if (ids.length === 0) return [];
  const [{ docs: products }, { docs: variants }] = await Promise.all([
    payload.find({
      collection: "products",
      locale,
      where: { id: { in: ids } },
      select: { name: true, slug: true, status: true, kind: true },
      depth: 0,
      pagination: false,
    }),
    payload.find({
      collection: "variants",
      where: { and: [{ product: { in: ids } }, { active: { equals: true } }] },
      select: { product: true },
      depth: 0,
      pagination: false,
    }),
  ]);
  const { available } = await availabilityOf(payload, variants);
  const byId = new Map(products.map((product) => [product.id, product]));
  return ids.flatMap((id) => {
    const product = byId.get(id);
    if (!product?.name) return [];
    const visible = isVisibleInStore(product.status, product.kind) && Boolean(product.slug);
    const units = variants
      .filter((variant) => Number(variant.product) === id)
      .map((variant) => available.get(variant.id) ?? 0);
    return [
      {
        id,
        name: product.name,
        slug: visible ? (product.slug ?? null) : null,
        status: wishStatus(visible, units),
      },
    ];
  });
}
