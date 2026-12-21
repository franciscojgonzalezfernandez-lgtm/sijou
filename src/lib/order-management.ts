import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest, Where } from "payload";

import {
  ORDER_STATUS_LABELS,
  canTransition,
  manualTransitions,
  parseNote,
  parseShipment,
  planShipment,
  statusAfterDelivery,
  type CsvOrder,
  type FieldError,
  type LineStatus,
  type ManagedLine,
  type ManagedShipment,
  type OrderState,
  type OrderStatus,
} from "@/domain/orders/management";

import {
  deliveredEmail,
  shippedEmail,
  type EmailLine,
  type LifecycleOrder,
} from "@/domain/orders/lifecycle-emails";
import { emailImage } from "@/domain/products/images";
import { PENDING_PAYMENT_MESSAGE } from "@/domain/orders/edits";
import { serverEnv } from "@/env";
import { isLocale } from "@/i18n/locales";

import { enqueueEmail } from "./email/outbox";
import { paymentBlocks } from "./payment-blocks";
import type { Tx } from "./stock";

/**
 * F-040: what the admin does with an order. Each action is one Postgres transaction that locks
 * the order row (`FOR UPDATE`), asks the pure rules (`src/domain/orders/management.ts`) and
 * writes the change together with its history row. Plain SQL, like the order itself (F-033): the
 * collection stays closed to Payload's generic update.
 */

/** Refused with a message for the admin, in the shape of Payload's validation errors. */
export class OrderError extends Error {
  constructor(
    readonly errors: FieldError[],
    readonly status: 400 | 404 | 409 | 502 = 400,
  ) {
    super(errors.map((error) => error.message).join(" "));
    this.name = "OrderError";
  }
}

const refuse = (path: string, message: string) => new OrderError([{ path, message }]);

export interface Actor {
  email: string;
}

interface Locked extends OrderState {
  id: number;
  lines: ManagedLine[];
  shipments: ManagedShipment[];
}

/** The order, locked until the transaction ends, with what the rules need of it. */
async function lock(tx: Tx, orderId: number): Promise<Locked> {
  const { rows } = await tx.execute<{ status: OrderStatus }>(
    sql`SELECT status FROM orders WHERE id = ${orderId} FOR UPDATE`,
  );
  const order = rows[0];
  if (!order) throw new OrderError([{ path: "id", message: "El pedido no existe." }], 404);
  const lines = await tx.execute<{ id: string; kind: ManagedLine["kind"]; status: LineStatus }>(
    sql`SELECT id, kind, status FROM orders_lines WHERE _parent_id = ${orderId} ORDER BY _order`,
  );
  const shipments = await tx.execute<{ id: string; delivered_at: string | null }>(
    sql`SELECT id, delivered_at FROM orders_shipments WHERE _parent_id = ${orderId}
        ORDER BY _order`,
  );
  return {
    id: orderId,
    status: order.status,
    lines: lines.rows.map((line) => ({ id: line.id, kind: line.kind, status: line.status })),
    shipments: shipments.rows.map((shipment) => ({
      id: shipment.id,
      deliveredAt: shipment.delivered_at,
    })),
  };
}

/** CA-3: who changed the state and when. `by` is null when the system did (the payment). */
export async function recordHistory(
  tx: Tx,
  orderId: number,
  from: OrderStatus | null,
  to: OrderStatus,
  by: string | null,
  at: Date,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO orders_history (_order, _parent_id, id, "from", "to", "by", at)
    VALUES (
      (SELECT coalesce(max(_order), 0) + 1 FROM orders_history WHERE _parent_id = ${orderId}),
      ${orderId}, ${randomUUID()}, ${from}, ${to}, ${by}, ${at.toISOString()})`);
}

async function setStatus(
  tx: Tx,
  order: Locked,
  to: OrderStatus,
  actor: Actor,
  now: Date,
): Promise<void> {
  if (to === order.status) return;
  await tx.execute(
    sql`UPDATE orders SET status = ${to}, updated_at = ${now.toISOString()} WHERE id = ${order.id}`,
  );
  await recordHistory(tx, order.id, order.status, to, actor.email, now);
}

/* -------------------------------------------------------------------------------------------- */
/* F-041: the customer's emails, queued in the transaction of the change they tell               */
/* -------------------------------------------------------------------------------------------- */

export const siteOrigin = (): string => serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");

/** What the emails need of the order; null when it cannot be written to (no valid language). */
export async function lifecycleOrder(tx: Tx, orderId: number): Promise<LifecycleOrder | null> {
  const { rows } = await tx.execute<{
    number: string;
    locale: string;
    email: string;
    shipping_name: string;
    access_token: string;
  }>(sql`
    SELECT number, locale, email, shipping_name, access_token FROM orders WHERE id = ${orderId}`);
  const row = rows[0];
  if (!row || !isLocale(row.locale)) return null;
  return {
    id: orderId,
    number: row.number,
    locale: row.locale,
    email: row.email,
    shippingName: row.shipping_name,
    accessToken: row.access_token,
  };
}

/** F-041 CA-1: «Tu pedido está en camino» for the parcel just registered. */
async function queueShippedEmail(
  payload: Payload,
  tx: Tx,
  orderId: number,
  parcel: {
    id: string;
    carrier: string;
    trackingNumber: string | null;
    trackingUrl: string | null;
  },
  lineIds: readonly string[],
): Promise<void> {
  const order = await lifecycleOrder(tx, orderId);
  if (!order) return;
  const { rows } = await tx.execute<{
    id: string;
    name: string;
    quantity: number;
    status: LineStatus;
    image: string | null;
  }>(sql`
    SELECT line.id, line.name, line.quantity, line.status, media.sizes_email_url AS image
    FROM orders_lines AS line
    LEFT JOIN media ON media.id = line.image_id
    WHERE line._parent_id = ${orderId}
    ORDER BY line._order`);
  const origin = siteOrigin();
  const sent = new Set(lineIds);
  const lines: EmailLine[] = rows
    .filter((line) => sent.has(line.id))
    .map((line) => ({
      name: line.name,
      quantity: Number(line.quantity),
      image: emailImage({ sizes: { email: { url: line.image } } }, origin),
    }));
  // D-2: lines still waiting for their parcel (read after this parcel's lines became «Enviada»).
  const moreToCome = rows.some((line) => line.status === "allocated");
  await enqueueEmail(payload, shippedEmail(order, parcel, lines, moreToCome, origin), tx);
}

/** F-041 CA-2, CA-5: the thank-you, once, when the order becomes «Entregado». */
async function queueDeliveredEmail(payload: Payload, tx: Tx, orderId: number): Promise<void> {
  const order = await lifecycleOrder(tx, orderId);
  if (!order) return;
  await enqueueEmail(payload, deliveredEmail(order, siteOrigin()), tx);
}

async function touch(tx: Tx, orderId: number, now: Date): Promise<void> {
  await tx.execute(sql`UPDATE orders SET updated_at = ${now.toISOString()} WHERE id = ${orderId}`);
}

/** CA-2: a transition the admin asks for with a button. */
export async function changeStatus(
  payload: Payload,
  actor: Actor,
  orderId: number,
  to: unknown,
  now = new Date(),
): Promise<{ status: OrderStatus }> {
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    // F-042 plan D-11: only «En preparación» while an edit's payment is open.
    if (to !== "preparing" && (await paymentBlocks(tx, orderId))) {
      throw new OrderError([{ path: "to", message: PENDING_PAYMENT_MESSAGE }], 409);
    }
    const target = manualTransitions(order).find((status) => status === to);
    if (!target || !canTransition(order.status, target)) {
      throw refuse(
        "to",
        `Un pedido «${ORDER_STATUS_LABELS[order.status]}» no puede pasar a ese estado.`,
      );
    }
    if (target === "delivered") {
      // CA-5: delivering the order by hand delivers the parcels still on their way.
      await tx.execute(sql`
        UPDATE orders_shipments SET delivered_at = ${now.toISOString()}
        WHERE _parent_id = ${orderId} AND delivered_at IS NULL`);
    }
    await setStatus(tx, order, target, actor, now);
    if (target === "delivered") await queueDeliveredEmail(payload, tx, orderId);
    return { status: target };
  });
}

/** CA-4: registers a parcel; its lines become «Enviada» and the order follows. */
export async function addShipment(
  payload: Payload,
  actor: Actor,
  orderId: number,
  input: Record<string, unknown>,
  now = new Date(),
): Promise<{ status: OrderStatus; shipmentId: string }> {
  const parsed = parseShipment(input);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const shipment = parsed.shipment;
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    if (await paymentBlocks(tx, orderId)) {
      throw new OrderError([{ path: "status", message: PENDING_PAYMENT_MESSAGE }], 409);
    }
    const plan = planShipment(order, shipment.lineIds);
    if (!plan.ok) throw new OrderError(plan.errors);
    const shipmentId = randomUUID();
    await tx.execute(sql`
      INSERT INTO orders_shipments
        (_order, _parent_id, id, carrier, tracking_number, tracking_url, paid_by_shop, line_ids,
         shipped_at, created_by)
      VALUES (
        ${order.shipments.length + 1}, ${orderId}, ${shipmentId}, ${shipment.carrier},
        ${shipment.trackingNumber}, ${shipment.trackingUrl}, ${shipment.paidByShop},
        ${JSON.stringify(plan.lineIds)}::jsonb, ${now.toISOString()}, ${actor.email})`);
    for (const lineId of plan.lineIds) {
      await tx.execute(sql`
        UPDATE orders_lines SET status = 'shipped'
        WHERE _parent_id = ${orderId} AND id = ${lineId}`);
    }
    await setStatus(tx, order, plan.status, actor, now);
    await touch(tx, orderId, now);
    await queueShippedEmail(
      payload,
      tx,
      orderId,
      {
        id: shipmentId,
        carrier: shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        trackingUrl: shipment.trackingUrl,
      },
      plan.lineIds,
    );
    return { status: plan.status, shipmentId };
  });
}

/** CA-5: a parcel arrived. With all of them in, a shipped order is «Entregado». */
export async function markShipmentDelivered(
  payload: Payload,
  actor: Actor,
  orderId: number,
  shipmentId: string,
  now = new Date(),
): Promise<{ status: OrderStatus }> {
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    const shipment = order.shipments.find((entry) => entry.id === shipmentId);
    if (!shipment) {
      throw new OrderError([{ path: "shipment", message: "El envío no existe." }], 404);
    }
    if (shipment.deliveredAt !== null) return { status: order.status };
    await tx.execute(sql`
      UPDATE orders_shipments SET delivered_at = ${now.toISOString()}
      WHERE _parent_id = ${orderId} AND id = ${shipmentId}`);
    const status = statusAfterDelivery(order, shipmentId);
    await setStatus(tx, order, status, actor, now);
    await touch(tx, orderId, now);
    if (status === "delivered" && order.status !== "delivered") {
      await queueDeliveredEmail(payload, tx, orderId);
    }
    return { status };
  });
}

/** CA-6: an internal note, kept with its author and time. */
export async function addNote(
  payload: Payload,
  actor: Actor,
  orderId: number,
  text: unknown,
  now = new Date(),
): Promise<{ id: string }> {
  const parsed = parseNote(text);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  return payload.db.drizzle.transaction(async (tx) => {
    const order = await lock(tx, orderId);
    const id = randomUUID();
    await tx.execute(sql`
      INSERT INTO orders_notes (_order, _parent_id, id, text, author, at)
      VALUES (
        (SELECT coalesce(max(_order), 0) + 1 FROM orders_notes WHERE _parent_id = ${orderId}),
        ${orderId}, ${id}, ${parsed.text}, ${actor.email}, ${now.toISOString()})`);
    await touch(tx, order.id, now);
    return { id };
  });
}

/* -------------------------------------------------------------------------------------------- */
/* CA-7: export                                                                                  */
/* -------------------------------------------------------------------------------------------- */

/** Plan D-5: more than this and the admin is asked to narrow the dates. */
export const EXPORT_LIMIT = 5000;

/** The list's filters: Payload's `where` from the URL plus the search box (CA-1). */
export function exportWhere(where: unknown, search: unknown): Where {
  const clauses: Where[] = [];
  if (typeof where === "object" && where !== null && Object.keys(where).length > 0) {
    clauses.push(where as Where);
  }
  const term = typeof search === "string" ? search.trim() : "";
  if (term) {
    clauses.push({
      or: [{ number: { like: term } }, { email: { like: term } }, { shippingName: { like: term } }],
    });
  }
  return clauses.length > 0 ? { and: clauses } : {};
}

interface OrderDoc {
  number: string;
  createdAt: string;
  status: OrderStatus;
  email: string;
  shippingName: string;
  company?: string | null;
  addressLine1: string;
  addressLine2?: string | null;
  postalCode: string;
  city: string;
  country: string;
  paymentMethod?: string | null;
  shipping: number;
  total: number;
  refunded: number;
  lines?:
    | {
        name: string;
        sku?: string | null;
        kind: "product" | "packaging";
        quantity: number;
        unitPrice: number;
        status: LineStatus;
      }[]
    | null;
  shipments?: { trackingNumber?: string | null }[] | null;
}

/**
 * CA-7: the filtered orders, newest first, ready for `ordersCsv`. The filter comes from the
 * browser, so it runs with the admin's own access (F-070): a field nobody can read, like the
 * order's secret link token, cannot be filtered on, nor guessed a character at a time.
 */
export async function ordersForExport(
  payload: Payload,
  where: Where,
  user: PayloadRequest["user"],
): Promise<CsvOrder[]> {
  const { docs, totalDocs } = await payload.find({
    collection: "orders",
    where,
    sort: "-createdAt",
    limit: EXPORT_LIMIT,
    depth: 0,
    overrideAccess: false,
    user,
  });
  if (totalDocs > EXPORT_LIMIT) {
    throw refuse(
      "export",
      `Hay ${totalDocs} pedidos con este filtro. Acota las fechas para exportar ${EXPORT_LIMIT} como máximo.`,
    );
  }
  return (docs as unknown as OrderDoc[]).map((doc) => ({
    number: doc.number,
    createdAt: doc.createdAt,
    status: doc.status,
    email: doc.email,
    shippingName: doc.shippingName,
    company: doc.company ?? null,
    addressLine1: doc.addressLine1,
    addressLine2: doc.addressLine2 ?? null,
    postalCode: doc.postalCode,
    city: doc.city,
    country: doc.country,
    paymentMethod: doc.paymentMethod ?? null,
    shipping: doc.shipping,
    total: doc.total,
    refunded: doc.refunded,
    tracking: (doc.shipments ?? [])
      .map((shipment) => shipment.trackingNumber)
      .filter((value): value is string => Boolean(value)),
    lines: (doc.lines ?? []).map((line) => ({
      name: line.name,
      sku: line.sku ?? null,
      kind: line.kind,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      status: line.status,
    })),
  }));
}
