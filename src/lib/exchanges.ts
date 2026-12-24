import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { describeActor } from "@/domain/audit/diff";
import {
  canClose,
  canReplace,
  type Exchange,
  type ExchangeKind,
  type ExchangeLine,
  type ExchangeStatus,
  type OrderForExchange,
  parseExchange,
  parseReceipt,
  planExchange,
  withdrawalRefund,
} from "@/domain/orders/exchanges";
import { shippedEmail, type EmailLine } from "@/domain/orders/lifecycle-emails";
import { type LineStatus, type OrderStatus, parseShipment } from "@/domain/orders/management";
import { emailImage } from "@/domain/products/images";
import { zurichToday } from "@/domain/stock/lots";
import { PENDING_PAYMENT_MESSAGE } from "@/domain/orders/edits";

import { enqueueEmail } from "./email/outbox";
import {
  type Actor,
  OrderError,
  lifecycleOrder,
  recordHistory,
  siteOrigin,
} from "./order-management";
import { packParts, sell } from "./packs";
import { paymentBlocks } from "./payment-blocks";
import { lockQueue } from "./reservations";
import { returnToLots, type Tx } from "./stock";

/**
 * F-044: exchanges and EU withdrawals. Like the rest of the order's management (F-040), each
 * action is one transaction that locks the order, asks the pure rules
 * (`src/domain/orders/exchanges.ts`) and saves the change with its history; the stock moves in
 * the same transaction (constitution IV).
 */

const refuse = (path: string, message: string) => new OrderError([{ path, message }]);

interface LockedLine {
  id: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  unitPrice: number;
  variantId: number;
  name: string;
  image: string | null;
}

interface Locked extends OrderForExchange {
  id: number;
  status: OrderStatus;
  lines: LockedLine[];
}

/** The order, locked until the transaction ends, with what the rules need of it. */
async function lock(tx: Tx, orderId: number): Promise<Locked> {
  const { rows } = await tx.execute<{
    status: OrderStatus;
    country: string;
    shipping: string | number;
    packaging_amount: string | number;
  }>(sql`
    SELECT status, country, shipping, packaging_amount FROM orders WHERE id = ${orderId}
    FOR UPDATE`);
  const order = rows[0];
  if (!order) throw new OrderError([{ path: "id", message: "El pedido no existe." }], 404);
  const lines = await tx.execute<{
    id: string;
    kind: LockedLine["kind"];
    status: LineStatus;
    quantity: number;
    unit_price: string | number;
    variant_id: number;
    name: string;
    image: string | null;
  }>(sql`
      SELECT line.id, line.kind, line.status, line.quantity, line.unit_price, line.variant_id,
             line.name, media.sizes_email_url AS image
      FROM orders_lines AS line LEFT JOIN media ON media.id = line.image_id
      WHERE line._parent_id = ${orderId} ORDER BY line._order`);
  const shipments = await tx.execute<{
    line_ids: string[] | null;
    delivered_at: string | Date | null;
  }>(sql`
      SELECT line_ids, delivered_at FROM orders_shipments WHERE _parent_id = ${orderId}
      ORDER BY _order`);
  const exchanges = await tx.execute<{
    id: string;
    kind: ExchangeKind;
    status: ExchangeStatus;
    lines: unknown;
  }>(sql`
      SELECT id, kind, status, lines FROM orders_exchanges WHERE _parent_id = ${orderId}
      ORDER BY _order`);
  return {
    id: orderId,
    status: order.status,
    country: order.country,
    shipping: Number(order.shipping),
    packagingAmount: Number(order.packaging_amount),
    lines: lines.rows.map((line) => ({
      id: line.id,
      kind: line.kind,
      status: line.status,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      variantId: Number(line.variant_id),
      name: line.name,
      image: line.image,
    })),
    shipments: shipments.rows.map((shipment) => ({
      lineIds: Array.isArray(shipment.line_ids) ? shipment.line_ids : [],
      deliveredAt:
        shipment.delivered_at === null ? null : new Date(shipment.delivered_at).toISOString(),
    })),
    exchanges: exchanges.rows.map((exchange) => ({
      id: exchange.id,
      kind: exchange.kind,
      status: exchange.status,
      lines: Array.isArray(exchange.lines) ? (exchange.lines as ExchangeLine[]) : [],
    })),
  };
}

function caseOf(order: Locked, exchangeId: string): Exchange {
  const exchange = order.exchanges.find((entry) => entry.id === exchangeId);
  if (!exchange) throw new OrderError([{ path: "exchange", message: "El caso no existe." }], 404);
  return exchange;
}

async function setStatus(
  tx: Tx,
  order: Locked,
  to: OrderStatus,
  actor: Actor,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    UPDATE orders SET status = ${to}, updated_at = ${now.toISOString()} WHERE id = ${order.id}`);
  await recordHistory(tx, order.id, order.status, to, actor.email, now);
}

/** CA-1, CA-5, CA-7: opens a case; the order becomes «Cambio / devolución». */
export async function openExchange(
  payload: Payload,
  actor: Actor,
  orderId: number,
  input: Record<string, unknown>,
  now = new Date(),
): Promise<{ id: string }> {
  const parsed = parseExchange(input);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const exchange = parsed.exchange;
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    // F-042 plan D-11.
    if (await paymentBlocks(tx, orderId)) {
      throw new OrderError([{ path: "status", message: PENDING_PAYMENT_MESSAGE }], 409);
    }
    const plan = planExchange(order, exchange, zurichToday(now));
    if (!plan.ok) throw new OrderError(plan.errors);
    const id = randomUUID();
    const lines: ExchangeLine[] = exchange.lines.map((line) => ({ ...line, outcome: null }));
    await tx.execute(sql`
      INSERT INTO orders_exchanges
        (_order, _parent_id, id, kind, reason, comment, status, lines, return_cost, created_at,
         created_by)
      VALUES (
        ${order.exchanges.length + 1}, ${orderId}, ${id}, ${exchange.kind}, ${exchange.reason},
        ${exchange.comment}, 'requested', ${JSON.stringify(lines)}::jsonb, ${exchange.returnCost},
        ${now.toISOString()}, ${actor.email})`);
    await setStatus(tx, order, "exchange", actor, now);
    return { id };
  });
}

/**
 * CA-3, CA-5, CA-8: the parcel is back. Each line goes back to its lots or is written off (plan
 * D-2, D-5); a withdrawal gets the amount to refund (D-4).
 */
export async function receiveExchange(
  payload: Payload,
  actor: Actor,
  orderId: number,
  exchangeId: string,
  input: Record<string, unknown>,
  now = new Date(),
): Promise<{ refundDue: number | null }> {
  const productIds = new Set<number>();
  const result = await payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const order = await lock(tx, orderId);
    const exchange = caseOf(order, exchangeId);
    const receipt = parseReceipt(exchange, input);
    if (!receipt.ok) throw new OrderError(receipt.errors);
    const byId = new Map(order.lines.map((line) => [line.id, line]));
    const who = describeActor(actor);
    for (const entry of receipt.lines) {
      const line = byId.get(entry.lineId);
      if (entry.outcome !== "restocked" || !line) continue;
      const parts = (await packParts(tx, line.variantId)) ?? [
        { variant: line.variantId, quantity: 1 },
      ];
      for (const part of parts) {
        const back = await returnToLots(payload, tx, {
          variantId: part.variant,
          quantity: part.quantity * entry.quantity,
          orderId,
          actor: who,
        });
        if (!back.ok) {
          throw refuse(
            "lines",
            `No se sabe de qué lote salió «${line.name}»: márcalo como devolución dañada y súbelo con «Mover stock».`,
          );
        }
        if (back.productId !== null) productIds.add(back.productId);
      }
    }
    const refundDue =
      exchange.kind === "withdrawal" ? withdrawalRefund(order, receipt.lines) : null;
    const cost = receipt.returnCost === undefined ? sql`return_cost` : sql`${receipt.returnCost}`;
    await tx.execute(sql`
      UPDATE orders_exchanges SET
        status = 'received', lines = ${JSON.stringify(receipt.lines)}::jsonb,
        return_cost = ${cost}, refund_due = ${refundDue}, received_at = ${now.toISOString()}
      WHERE _parent_id = ${orderId} AND id = ${exchangeId}`);
    await tx.execute(
      sql`UPDATE orders SET updated_at = ${now.toISOString()} WHERE id = ${orderId}`,
    );
    return { refundDue };
  });
  // F-021 D-3: after the commit, so the shop sees the units at once.
  for (const id of productIds) expireProductStock(id);
  return result;
}

/**
 * CA-4: the replacement leaves. Its units are taken earliest expiry first as `exchange`, the
 * parcel is paid by the shop (plan D-6) and the customer gets «Tu pedido está en camino».
 */
export async function sendReplacement(
  payload: Payload,
  actor: Actor,
  orderId: number,
  exchangeId: string,
  input: Record<string, unknown>,
  now = new Date(),
): Promise<{ shipmentId: string }> {
  // The lines are the case's: the form only names the carrier and the tracking.
  const parsed = parseShipment({ ...input, lineIds: ["replacement"] });
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const parcel = parsed.shipment;
  const productIds = new Set<number>();
  const result = await payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    const exchange = caseOf(order, exchangeId);
    if (!canReplace(exchange)) {
      throw refuse("status", "La sustitución se envía cuando el cambio está recibido.");
    }
    const byId = new Map(order.lines.map((line) => [line.id, line]));
    const sent: EmailLine[] = [];
    for (const entry of exchange.lines) {
      const line = byId.get(entry.lineId);
      if (!line) continue;
      const sold = await tx.transaction((savepoint) =>
        sell(
          payload,
          {
            variantId: line.variantId,
            quantity: entry.quantity,
            refId: String(orderId),
            reason: "exchange",
          },
          savepoint,
        ),
      );
      if (!sold.ok) {
        throw refuse(
          "stock",
          `No hay stock de «${line.name}» para la sustitución: ofrece un reembolso o espera a reponer.`,
        );
      }
      for (const id of sold.productIds) productIds.add(id);
      sent.push({
        name: line.name,
        quantity: entry.quantity,
        image: emailImage({ sizes: { email: { url: line.image } } }, siteOrigin()),
      });
    }
    const shipmentId = randomUUID();
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM orders_shipments WHERE _parent_id = ${orderId}`,
    );
    await tx.execute(sql`
      INSERT INTO orders_shipments
        (_order, _parent_id, id, carrier, tracking_number, tracking_url, paid_by_shop, line_ids,
         shipped_at, created_by)
      VALUES (
        ${Number(rows[0]?.n ?? 0) + 1}, ${orderId}, ${shipmentId}, ${parcel.carrier},
        ${parcel.trackingNumber}, ${parcel.trackingUrl}, true, '[]'::jsonb, ${now.toISOString()},
        ${actor.email})`);
    await tx.execute(sql`
      UPDATE orders_exchanges SET status = 'replacementSent', shipment_id = ${shipmentId}
      WHERE _parent_id = ${orderId} AND id = ${exchangeId}`);
    await tx.execute(
      sql`UPDATE orders SET updated_at = ${now.toISOString()} WHERE id = ${orderId}`,
    );
    const customer = await lifecycleOrder(tx, orderId);
    if (customer) {
      await enqueueEmail(
        payload,
        shippedEmail(
          customer,
          {
            id: shipmentId,
            carrier: parcel.carrier,
            trackingNumber: parcel.trackingNumber,
            trackingUrl: parcel.trackingUrl,
          },
          sent,
          false,
          siteOrigin(),
        ),
        tx,
      );
    }
    return { shipmentId };
  });
  for (const id of productIds) expireProductStock(id);
  return result;
}

/** CA-2: the case is over; the order is «Entregado» again. */
export async function closeExchange(
  payload: Payload,
  actor: Actor,
  orderId: number,
  exchangeId: string,
  now = new Date(),
): Promise<{ status: OrderStatus }> {
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    const exchange = caseOf(order, exchangeId);
    if (!canClose(exchange)) {
      throw refuse(
        "status",
        exchange.kind === "exchange"
          ? "Un cambio se cierra cuando la sustitución ha salido."
          : "Un desistimiento se cierra cuando el producto ha vuelto.",
      );
    }
    await tx.execute(sql`
      UPDATE orders_exchanges SET status = 'closed', closed_at = ${now.toISOString()}
      WHERE _parent_id = ${orderId} AND id = ${exchangeId}`);
    if (order.status === "exchange") await setStatus(tx, order, "delivered", actor, now);
    return { status: "delivered" };
  });
}
