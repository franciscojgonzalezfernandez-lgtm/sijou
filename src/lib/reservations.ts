import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { reservationReadyEmail, type EmailLine } from "@/domain/orders/lifecycle-emails";
import { canReserve, reservationReady, serveQueue } from "@/domain/orders/reservations";
import { emailImage } from "@/domain/products/images";
import type { RestockType } from "@/domain/products/status";
import { expiryDay, zurichToday } from "@/domain/stock/lots";
import type { Locale } from "@/i18n/locales";

import { enqueueEmail } from "./email/outbox";
import { lifecycleOrder, recordHistory, siteOrigin } from "./order-management";
import { unitsAvailable, variantLink } from "./restock-notices";
import { consume, type Tx } from "./stock";

/**
 * F-060: the queue of prepaid reservations. Everything runs in the transaction that raised the
 * stock (plan D-9), so a unit is either in a reservation or on sale, never both.
 */

interface QueueRow extends Record<string, unknown> {
  order_id: number;
  line_id: string;
  units: number | string;
}

/**
 * Taken before any row by every transaction that can hand units to the queue (a lot, an
 * adjustment, a refund, a return, an edit). Those hold an order or a lot already when they reach
 * `assignReservations`, each in its own order, so without this two of them could deadlock, and a
 * refund would do it after Stripe gave the money back. A paid reservation takes it too, so a lot
 * arriving at that moment never misses it. Ordinary sales do not.
 */
export async function lockQueue(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('reservations'))`);
}

/**
 * CA-9, CA-10: gives the variant's normal units to its reservations, oldest order first and
 * whole lines only, with one `sale` movement per lot. `except`: the order whose returned units
 * these are, which its own caller has locked and saves. Returns how many lines were served and
 * the product whose stock went down, which the caller expires after its commit.
 */
export async function assignReservations(
  payload: Payload,
  tx: Tx,
  variantId: number,
  { except = null, now = new Date() }: { except?: number | null; now?: Date } = {},
): Promise<{ lines: number; productId: number | null }> {
  // The orders, in the queue's order: the panel cannot change one while it is served.
  await tx.execute(sql`
    SELECT id FROM orders
    WHERE status = 'reserved' AND id <> ${except ?? 0} AND id IN (
      SELECT _parent_id FROM orders_lines WHERE status = 'reserved' AND variant_id = ${variantId})
    ORDER BY created_at, id FOR UPDATE`);
  const { rows: queue } = await tx.execute<QueueRow>(sql`
    SELECT o.id AS order_id, line.id AS line_id,
           line.quantity - coalesce(line.refunded_quantity, 0) AS units
    FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
    WHERE o.status = 'reserved' AND line.status = 'reserved' AND line.variant_id = ${variantId}
      AND o.id <> ${except ?? 0}
    ORDER BY o.created_at, o.id, line._order`);
  if (queue.length === 0) return { lines: 0, productId: null };

  const lines = queue.map((row) => ({ ...row, quantity: Number(row.units) }));
  const served = serveQueue(await unitsAvailable(tx, variantId), lines);
  const orders = new Set<number>();
  let count = 0;
  let productId: number | null = null;
  for (const index of served) {
    const line = lines[index]!;
    const orderId = Number(line.order_id);
    const taken = await consume(
      payload,
      {
        variantId,
        quantity: line.quantity,
        reason: "sale",
        refType: "order",
        refId: String(orderId),
      },
      tx,
    );
    // A sale at the same time took them first: the line keeps its place.
    if (!taken.ok) continue;
    await tx.execute(sql`
      UPDATE orders_lines SET status = 'allocated'
      WHERE _parent_id = ${orderId} AND id = ${line.line_id}`);
    orders.add(orderId);
    count += 1;
    productId = taken.productId;
  }
  for (const orderId of orders) await completeReservation(payload, tx, orderId, now);
  return { lines: count, productId };
}

/** How many paid reservations of a product still wait for stock (archiving it does not end them). */
export async function waitingReservations(payload: Payload, productId: number): Promise<number> {
  if (!Number.isSafeInteger(productId)) return 0;
  const { rows } = await payload.db.drizzle.execute<{ count: string | number }>(sql`
    SELECT count(DISTINCT o.id) AS count
    FROM orders_lines AS line
    JOIN orders AS o ON o.id = line._parent_id
    JOIN variants ON variants.id = line.variant_id
    WHERE o.status = 'reserved' AND line.status = 'reserved'
      AND variants.product_id = ${productId}`);
  return Number(rows[0]?.count ?? 0);
}

/**
 * F-033 CA-5: the page where a variant that ran out while it was being paid can be reserved, or
 * null when it cannot.
 */
export async function reserveLink(
  payload: Payload,
  tx: Tx,
  variantId: number,
  locale: Locale,
): Promise<string | null> {
  const { rows } = await tx.execute<{
    status: string;
    kind: string | null;
    restock_type: RestockType | null;
    restock_by: string | Date | null;
    active: boolean | null;
  }>(sql`
    SELECT p.status, p.kind, p.restock_type, p.restock_by, v.active
    FROM variants AS v JOIN products AS p ON p.id = v.product_id WHERE v.id = ${variantId}`);
  const found = rows[0];
  if (!found) return null;
  const target = {
    status: found.status,
    kind: found.kind,
    restockType: found.restock_type,
    active: Boolean(found.active),
    available: await unitsAvailable(tx, variantId),
    restockBy: found.restock_by ? expiryDay(new Date(found.restock_by).toISOString()) : null,
  };
  return canReserve(target, zurichToday()) ? variantLink(payload, variantId, locale) : null;
}

/**
 * CA-11, plan D-10: a reservation with nothing left to wait for becomes «En preparación» and the
 * customer is told, once. The caller holds the order's lock. True when it did.
 */
export async function completeReservation(
  payload: Payload,
  tx: Tx,
  orderId: number,
  now = new Date(),
): Promise<boolean> {
  const { rows: found } = await tx.execute<{ status: string }>(
    sql`SELECT status FROM orders WHERE id = ${orderId} FOR UPDATE`,
  );
  if (found[0]?.status !== "reserved") return false;
  const { rows } = await tx.execute<{
    kind: "product" | "packaging";
    status: string;
    name: string;
    units: number | string;
    image: string | null;
  }>(sql`
    SELECT line.kind, line.status, line.name,
           line.quantity - coalesce(line.refunded_quantity, 0) AS units,
           media.sizes_email_url AS image
    FROM orders_lines AS line LEFT JOIN media ON media.id = line.image_id
    WHERE line._parent_id = ${orderId} ORDER BY line._order`);
  if (!reservationReady(rows)) return false;
  await tx.execute(sql`
    UPDATE orders SET status = 'preparing', updated_at = ${now.toISOString()} WHERE id = ${orderId}`);
  await recordHistory(tx, orderId, "reserved", "preparing", null, now);
  const order = await lifecycleOrder(tx, orderId);
  if (order) {
    const origin = siteOrigin();
    const lines: EmailLine[] = rows
      .filter((line) => line.kind === "product" && line.status === "allocated")
      .map((line) => ({
        name: line.name,
        quantity: Number(line.units),
        image: emailImage({ sizes: { email: { url: line.image } } }, origin),
      }));
    await enqueueEmail(payload, reservationReadyEmail(order, lines, origin), tx);
  }
  return true;
}
