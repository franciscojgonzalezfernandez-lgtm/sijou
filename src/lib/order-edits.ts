import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { describeActor } from "@/domain/audit/diff";
import {
  type CatalogVariant,
  type EditAddress,
  type EditInput,
  type EditPlan,
  type OrderForEdit,
  parseEdit,
  planEdit,
  settle,
  type Settlement,
} from "@/domain/orders/edits";
import { isOpen } from "@/domain/orders/exchanges";
import { myOrdersUrl, payUrl } from "@/domain/orders/lifecycle-emails";
import type { LineStatus, OrderStatus } from "@/domain/orders/management";
import { normalizeSku } from "@/domain/products/sku";

import { readCartCatalog } from "./cart";
import { addMovement, availableCredit, lockedAvailableCredit } from "./credit";
import { enqueueEmail } from "./email/outbox";
import { type Actor, OrderError, lifecycleOrder, siteOrigin } from "./order-management";
import { liveStripe, type StripeApi } from "./orders";
import { createPayment, snapshotOrder, type Snapshot } from "./order-payments";
import { paymentBlocks } from "./payment-blocks";
import { packParts, sell } from "./packs";
import { readShippingRules } from "./shipping";
import { lockQueue } from "./reservations";
import { returnToLots, type Tx } from "./stock";

/**
 * F-042: editing an order before it ships. The preview and the confirmation run the same pure
 * plan (`src/domain/orders/edits.ts`); the confirmation does it again inside one transaction
 * that locks the order, moves the stock, rewrites the lines and totals, settles the difference
 * and records the edit, the audit row and the email. Stripe, when the difference goes back to
 * the card, is asked last, so a refusal leaves everything as it was (plan D-4, D-5).
 */

const refuse = (path: string, message: string, status: 400 | 404 | 409 | 502 = 400) =>
  new OrderError([{ path, message }], status);

interface LockedLine {
  id: string;
  name: string;
  sku: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  unitPrice: number;
  originalPrice: number;
  refundedQuantity: number;
  variantId: number | null;
}

interface RecordedEdit {
  requestId: string;
  difference: number;
  totalAfter: number;
  settlement: string;
}

interface Locked extends OrderForEdit {
  id: number;
  number: string;
  email: string;
  /** The order's money, for the card's share of a cheaper edit (F-045 D-14). */
  credit: number;
  creditBack: number;
  refunded: number;
  paymentIntentId: string | null;
  /** What earlier edits gave back as credit and to the card. */
  editCredit: number;
  editCard: number;
  /** Plan D-16: what dearer edits still in force added, and the credit they took. */
  editCharged: number;
  editCreditUsed: number;
  lines: LockedLine[];
  edits: RecordedEdit[];
}

const text = (value: string | null | undefined): string => value ?? "";

/** The order, locked until the transaction ends (or read without a lock, for the preview). */
async function lock(tx: Tx, orderId: number, forUpdate: boolean): Promise<Locked | null> {
  const { rows } = await tx.execute<{
    id: number;
    number: string;
    status: OrderStatus;
    email: string;
    subtotal: string | number;
    discount: string | number;
    shipping: string | number;
    total: string | number;
    credit: string | number | null;
    refunded: string | number;
    stripe_payment_intent_id: string | null;
    shipping_name: string;
    address_line1: string;
    address_line2: string | null;
    postal_code: string;
    city: string;
    state: string | null;
    country: string;
    phone: string | null;
    company: string | null;
  }>(sql`
    SELECT id, number, status, email, subtotal, discount, shipping, total, credit, refunded,
           stripe_payment_intent_id, shipping_name, address_line1, address_line2, postal_code,
           city, state, country, phone, company
    FROM orders WHERE id = ${orderId} ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  const order = rows[0];
  if (!order) return null;
  const lines = await tx.execute<{
    id: string;
    name: string;
    sku: string | null;
    kind: LockedLine["kind"];
    status: LineStatus;
    quantity: string | number;
    unit_price: string | number;
    original_price: string | number | null;
    refunded_quantity: string | number | null;
    variant_id: number | null;
  }>(sql`
    SELECT id, name, sku, kind, status, quantity, unit_price, original_price, refunded_quantity,
           variant_id
    FROM orders_lines WHERE _parent_id = ${orderId} ORDER BY _order`);
  const exchanges = await tx.execute<{ status: string }>(
    sql`SELECT status FROM orders_exchanges WHERE _parent_id = ${orderId}`,
  );
  const edits = await tx.execute<{
    request_id: string;
    difference: string | number;
    total_after: string | number;
    settlement: string;
    credit: string | number | null;
    card: string | number | null;
    credit_used: string | number | null;
    due: string | number | null;
    waived: string | number | null;
    reverted_at: string | null;
  }>(sql`
    SELECT request_id, difference, total_after, settlement, credit, card, credit_used, due,
           waived, reverted_at
    FROM orders_edits WHERE _parent_id = ${orderId} ORDER BY _order`);
  const inForce = edits.rows.filter((edit) => edit.reverted_at === null);
  const pendingPayment = await paymentBlocks(tx, orderId);
  const back = await tx.execute<{ amount: string | number | null }>(sql`
    SELECT coalesce(sum(amount), 0) AS amount FROM credit_movements
    WHERE order_id = ${orderId} AND reason = 'purchaseReturn'`);
  return {
    id: Number(order.id),
    number: order.number,
    status: order.status,
    email: order.email,
    subtotal: Number(order.subtotal),
    discount: Number(order.discount),
    shipping: Number(order.shipping),
    total: Number(order.total),
    credit: Number(order.credit ?? 0),
    creditBack: Number(back.rows[0]?.amount ?? 0),
    refunded: Number(order.refunded),
    paymentIntentId: order.stripe_payment_intent_id,
    openExchange: exchanges.rows.some((exchange) => isOpen({ status: exchange.status as never })),
    pendingPayment,
    address: {
      shippingName: order.shipping_name,
      addressLine1: order.address_line1,
      addressLine2: text(order.address_line2),
      postalCode: order.postal_code,
      city: order.city,
      state: text(order.state),
      country: order.country,
      phone: text(order.phone),
      company: text(order.company),
    },
    lines: lines.rows.map((line) => ({
      id: line.id,
      name: line.name,
      sku: text(line.sku),
      kind: line.kind,
      status: line.status,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      originalPrice: Number(line.original_price ?? line.unit_price),
      refundedQuantity: Number(line.refunded_quantity ?? 0),
      variantId: line.variant_id === null ? null : Number(line.variant_id),
    })),
    editCredit: edits.rows.reduce((sum, edit) => sum + Number(edit.credit ?? 0), 0),
    editCard: edits.rows.reduce((sum, edit) => sum + Number(edit.card ?? 0), 0),
    editCharged: inForce.reduce(
      (sum, edit) =>
        sum + Number(edit.credit_used ?? 0) + Number(edit.due ?? 0) + Number(edit.waived ?? 0),
      0,
    ),
    editCreditUsed: inForce.reduce((sum, edit) => sum + Number(edit.credit_used ?? 0), 0),
    edits: edits.rows.map((edit) => ({
      requestId: edit.request_id,
      difference: Number(edit.difference),
      totalAfter: Number(edit.total_after),
      settlement: edit.settlement,
    })),
  };
}

/**
 * Plan D-5: what Stripe charged and has not given back yet. Edits lower `total` without adding to
 * `refunded`, so what they gave back is added again to get what the card paid.
 */
export function cardLeft(order: {
  total: number;
  credit: number;
  creditBack: number;
  refunded: number;
  editCredit: number;
  editCharged: number;
  paymentIntentId: string | null;
}): number {
  if (!order.paymentIntentId) return 0;
  return Math.max(
    0,
    order.total +
      order.editCredit -
      order.editCharged -
      order.credit -
      (order.refunded - order.creditBack),
  );
}

/**
 * Plan D-2: the variants the form added, as the shop sells them today, by SKU. Only variants the
 * shop still sells are found; the plan says which SKU is missing.
 */
async function readCatalog(
  payload: Payload,
  skus: readonly string[],
): Promise<Map<string, CatalogVariant>> {
  const catalog = new Map<string, CatalogVariant>();
  const wanted = [...new Set(skus.map(normalizeSku))];
  if (wanted.length === 0) return catalog;
  const { docs } = await payload.find({
    collection: "variants",
    where: { sku: { in: wanted } },
    depth: 0,
    pagination: false,
    select: { sku: true },
  });
  const read = await readCartCatalog(
    payload,
    {
      lines: docs.map((variant) => ({ variantId: variant.id, quantity: 1, seenPrice: 0 })),
      country: null,
      packaging: null,
    },
    "es",
  );
  for (const variant of docs) {
    const entry = read.entries.get(variant.id);
    const details = read.details.get(variant.id);
    if (!entry?.sellable || !details || typeof variant.sku !== "string") continue;
    catalog.set(variant.sku, {
      variantId: variant.id,
      sku: variant.sku,
      name: details.variant ? `${details.name} · ${details.variant}` : details.name,
      price: entry.original,
      unitPrice: entry.price,
    });
  }
  return catalog;
}

/** The SKUs as the form typed them map to the catalog's normalized ones. */
const normalized = (input: EditInput): EditInput => ({
  ...input,
  add: input.add.map((line) => ({ ...line, sku: normalizeSku(line.sku) })),
});

export interface EditPreview {
  plan: EditPlan;
  settlement: Settlement;
}

function planned(
  order: Locked,
  input: EditInput,
  catalog: ReadonlyMap<string, CatalogVariant>,
  rules: Awaited<ReturnType<typeof readShippingRules>>,
  available: number,
): EditPreview {
  const result = planEdit(order, input, catalog, rules);
  if (!result.ok) {
    const status = result.errors.some((error) => error.path === "status") ? 409 : 400;
    throw new OrderError(result.errors, status);
  }
  return {
    plan: result.plan,
    settlement: settle(result.plan.difference, input.toCard, cardLeft(order), available),
  };
}

/** The panel's «Calcular»: the plan of an edit, without writing anything. */
export async function previewEdit(
  payload: Payload,
  orderId: number,
  input: Record<string, unknown>,
): Promise<EditPreview> {
  const parsed = parseEdit(input);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const form = normalized(parsed.edit);
  const [catalog, rules] = await Promise.all([
    readCatalog(
      payload,
      form.add.map((line) => line.sku),
    ),
    readShippingRules(payload),
  ]);
  const order = await lock(payload.db.drizzle as unknown as Tx, orderId, false);
  if (!order) throw refuse("id", "El pedido no existe.", 404);
  return planned(order, form, catalog, rules, await availableCredit(payload, order.email));
}

export interface EditResult {
  requestId: string;
  difference: number;
  total: number;
  settlement: string;
  /** Plan D-10: what is left to pay through the link, and until when. */
  payment?: { amount: number; expiresAt: string };
}

/** Plan D-7: the address, lines, shipping and total before and after, for the audit log. */
function auditChanges(plan: EditPlan) {
  const changes: { path: string; before: unknown; after: unknown }[] = [];
  if (plan.address) {
    changes.push({ path: "address", before: plan.address.before, after: plan.address.after });
  }
  for (const line of plan.removed) {
    changes.push({
      path: `lines.${line.sku || line.name}`,
      before: line.quantity + line.remaining,
      after: line.remaining,
    });
  }
  for (const line of plan.added) {
    changes.push({ path: `lines.${line.sku}`, before: 0, after: line.quantity });
  }
  if (plan.shippingAfter !== plan.shippingBefore) {
    changes.push({ path: "shipping", before: plan.shippingBefore, after: plan.shippingAfter });
  }
  changes.push({ path: "total", before: plan.totalBefore, after: plan.totalAfter });
  return changes;
}

async function photoOf(tx: Tx, variantId: number): Promise<number | null> {
  const { rows } = await tx.execute<{ id: number }>(sql`
    SELECT media.id FROM variants
    JOIN products_gallery AS gallery ON gallery._parent_id = variants.product_id
    JOIN media ON media.id = gallery.image_id
    WHERE variants.id = ${variantId}
    ORDER BY gallery._order LIMIT 1`);
  return rows[0] ? Number(rows[0].id) : null;
}

/**
 * CA-1…CA-3, CA-5, CA-6: the panel's «Confirmar edición». `expectedDifference` is the one the
 * preview showed: if prices or stock moved since, the edit is refused with the new one.
 */
export async function applyEdit(
  payload: Payload,
  actor: Actor,
  orderId: number,
  input: Record<string, unknown>,
  stripe: StripeApi = liveStripe(),
  now = new Date(),
): Promise<EditResult> {
  const parsed = parseEdit(input);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const form = normalized(parsed.edit);
  const expected = typeof input.expectedDifference === "number" ? input.expectedDifference : null;
  const [catalog, rules] = await Promise.all([
    readCatalog(
      payload,
      form.add.map((line) => line.sku),
    ),
    readShippingRules(payload),
  ]);
  const productIds = new Set<number>();

  const result = await payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const order = await lock(tx, orderId, true);
    if (!order) throw refuse("id", "El pedido no existe.", 404);
    // The same form sent twice is the edit it already made.
    const again = order.edits.find((edit) => edit.requestId === form.requestId);
    if (again) {
      return {
        requestId: again.requestId,
        difference: again.difference,
        total: again.totalAfter,
        settlement: again.settlement,
      };
    }

    const available = await lockedAvailableCredit(tx, order.email, now);
    const { plan, settlement } = planned(order, form, catalog, rules, available);
    if (expected !== null && expected !== plan.difference) {
      throw refuse(
        "status",
        `Los precios o el envío han cambiado: la diferencia ahora es ${(plan.difference / 100).toFixed(2)} CHF. Vuelve a calcular.`,
        409,
      );
    }

    // Plan D-14: a dearer edit that leaves something to pay keeps the order as it was, to undo it.
    const charge = settlement.kind === "charge" ? settlement : null;
    const before =
      charge && charge.due > 0
        ? await snapshotOrder(
            tx,
            orderId,
            plan.removed.map((line) => line.lineId),
          )
        : null;

    // CA-3, plan D-4: what is removed goes back to its lots first, then what is added is sold
    // FEFO, each in variant order so two edits never wait on each other's rows.
    const who = describeActor(actor);
    const removed = [...plan.removed].sort((a, b) => (a.variantId ?? 0) - (b.variantId ?? 0));
    for (const line of removed) {
      if (line.variantId === null) continue;
      const pack = await packParts(tx, line.variantId);
      for (const part of pack ?? [{ variant: line.variantId, quantity: 1 }]) {
        const back = await returnToLots(payload, tx, {
          variantId: part.variant,
          quantity: part.quantity * line.quantity,
          orderId,
          actor: who,
        });
        if (!back.ok) {
          throw refuse(
            "remove",
            `No se sabe de qué lote salió «${line.name}»: no se puede quitar.`,
          );
        }
        if (back.productId !== null) productIds.add(back.productId);
      }
    }
    const added = [...plan.added].sort((a, b) => a.variantId - b.variantId);
    for (const line of added) {
      const sold = await tx.transaction((savepoint) =>
        sell(
          payload,
          { variantId: line.variantId, quantity: line.quantity, refId: String(orderId) },
          savepoint,
        ),
      );
      if (!sold.ok) {
        throw refuse("add", `No hay stock suficiente de «${line.name}» para añadirlo.`, 409);
      }
      for (const id of sold.productIds) productIds.add(id);
    }

    // The lines: fewer units, deleted when none is left, and the new ones at the end.
    for (const line of plan.removed) {
      if (line.remaining > 0) {
        await tx.execute(sql`
          UPDATE orders_lines SET quantity = ${line.remaining}
          WHERE _parent_id = ${orderId} AND id = ${line.lineId}`);
      } else {
        await tx.execute(
          sql`DELETE FROM orders_lines WHERE _parent_id = ${orderId} AND id = ${line.lineId}`,
        );
      }
    }
    const addedIds: string[] = [];
    for (const line of plan.added) {
      const lineId = randomUUID();
      addedIds.push(lineId);
      await tx.execute(sql`
        INSERT INTO orders_lines
          (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
           refunded_amount, refunded_quantity, variant_id, image_id, offer)
        VALUES (
          (SELECT coalesce(max(_order), 0) + 1 FROM orders_lines WHERE _parent_id = ${orderId}),
          ${orderId}, ${lineId}, ${line.name}, ${line.sku}, 'product', ${line.quantity},
          ${line.unitPrice}, ${line.originalPrice}, 'allocated', 0, 0, ${line.variantId},
          ${await photoOf(tx, line.variantId)}, false)`);
    }

    const address: EditAddress = plan.address?.after ?? order.address;
    await tx.execute(sql`
      UPDATE orders SET
        subtotal = ${plan.subtotal}, discount = ${plan.discount}, shipping = ${plan.shippingAfter},
        total = ${plan.totalAfter}, shipping_name = ${address.shippingName},
        address_line1 = ${address.addressLine1}, address_line2 = ${address.addressLine2 || null},
        postal_code = ${address.postalCode}, city = ${address.city},
        state = ${address.state || null}, country = ${address.country},
        phone = ${address.phone || null}, company = ${address.company || null},
        shipping_zone = coalesce(${plan.zone}, shipping_zone), updated_at = ${now.toISOString()}
      WHERE id = ${orderId}`);

    // CA-5, plan D-5: the difference, as credit to the order's email or back to the card.
    const credit = settlement.kind === "refund" ? settlement.credit : 0;
    const card = settlement.kind === "refund" ? settlement.card : 0;
    if (credit > 0) {
      await addMovement(tx, {
        email: order.email,
        amount: credit,
        reason: "orderEdit",
        orderId,
        comment: `Edición del pedido ${order.number}`,
        author: actor.email,
        at: now,
      });
    }
    let stripeRefundId: string | null = null;
    if (card > 0) {
      try {
        const done = await stripe.refund(
          {
            // `cardLeft` is 0 without a payment intent, so there is one here.
            payment_intent: order.paymentIntentId ?? "",
            amount: card,
            reason: "requested_by_customer",
            metadata: { order: order.number, edit: form.requestId, cause: "order_edit" },
          },
          `order-${orderId}-edit-${form.requestId}`,
        );
        stripeRefundId = done.id;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw refuse("stripe", `Stripe no ha hecho el reembolso: ${message}`, 502);
      }
    }
    // CA-4, plan D-10: a dearer order takes the customer's credit first and asks for the rest.
    const creditUsed = charge?.creditUsed ?? 0;
    if (creditUsed > 0) {
      await addMovement(tx, {
        email: order.email,
        amount: -creditUsed,
        reason: "orderEdit",
        orderId,
        comment: `Edición del pedido ${order.number}`,
        author: actor.email,
        at: now,
      });
    }
    const due = charge?.due ?? 0;
    const payment =
      before && due > 0
        ? await createPayment(
            tx,
            {
              orderId,
              edit: form.requestId,
              email: order.email,
              amount: due,
              creditUsed,
              snapshot: {
                ...before,
                added: addedIds,
                removed: plan.removed.flatMap((line) =>
                  line.variantId === null
                    ? []
                    : [{ variantId: line.variantId, quantity: line.quantity }],
                ),
                sold: plan.added.map((line) => ({
                  variantId: line.variantId,
                  quantity: line.quantity,
                })),
              } satisfies Snapshot,
            },
            now,
          )
        : null;
    const kind =
      card > 0
        ? "card"
        : credit > 0
          ? "credit"
          : payment
            ? "payment"
            : creditUsed > 0
              ? "paidWithCredit"
              : "none";

    // CA-6, plan D-7: the edit in the order, in the audit log and in the customer's email.
    await tx.execute(sql`
      INSERT INTO orders_edits
        (_order, _parent_id, id, request_id, address, removed, added, shipping_before,
         shipping_after, total_before, total_after, difference, settlement, credit, card,
         credit_used, due, waived, stripe_refund_id, created_at, created_by)
      VALUES (
        (SELECT coalesce(max(_order), 0) + 1 FROM orders_edits WHERE _parent_id = ${orderId}),
        ${orderId}, ${randomUUID()}, ${form.requestId},
        ${plan.address ? JSON.stringify(plan.address) : null}::jsonb,
        ${JSON.stringify(plan.removed)}::jsonb, ${JSON.stringify(plan.added)}::jsonb,
        ${plan.shippingBefore}, ${plan.shippingAfter}, ${plan.totalBefore}, ${plan.totalAfter},
        ${plan.difference}, ${kind}, ${credit}, ${card}, ${creditUsed}, ${due},
        ${charge?.waived ?? 0}, ${stripeRefundId}, ${now.toISOString()},
        ${actor.email})`);
    await tx.execute(sql`
      INSERT INTO audit_log
        (at, actor_email, actor_id, entity, entity_id, entity_label, action, changes)
      VALUES (
        ${now.toISOString()}, ${who.actorEmail}, ${who.actorId}, 'orders', ${String(orderId)},
        ${order.number}, 'update', ${JSON.stringify(auditChanges(plan))}::jsonb)`);

    const customer = await lifecycleOrder(tx, orderId);
    if (customer) {
      const { rows: lines } = await tx.execute<{
        name: string;
        quantity: string | number;
        unit_price: string | number;
      }>(sql`
        SELECT name, quantity, unit_price FROM orders_lines
        WHERE _parent_id = ${orderId} AND status <> 'refunded' ORDER BY _order`);
      await enqueueEmail(
        payload,
        {
          key: `order-edit:${form.requestId}`,
          template: "order-edited",
          locale: customer.locale,
          to: customer.email,
          orderId,
          // Plan D-12: the payment link is a secret, dropped from the outbox once sent (H-6).
          sensitive: payment !== null,
          data: {
            number: order.number,
            addressChanged: plan.address !== null,
            removed: plan.removed.map((line) => ({ name: line.name, quantity: line.quantity })),
            added: plan.added.map((line) => ({ name: line.name, quantity: line.quantity })),
            lines: lines.map((line) => ({
              name: line.name,
              quantity: Number(line.quantity),
              amount: Number(line.unit_price) * Number(line.quantity),
            })),
            shipping: plan.shippingAfter,
            total: plan.totalAfter,
            credit,
            card,
            creditUsed,
            due: payment ? due : 0,
            ...(payment
              ? {
                  payUrl: payUrl(siteOrigin(), customer.locale, payment.token),
                  expiresAt: payment.expiresAt.toISOString(),
                }
              : {}),
            myOrdersUrl: myOrdersUrl(siteOrigin(), customer.locale, customer.accessToken),
          },
        },
        tx,
      );
    }
    return {
      requestId: form.requestId,
      difference: plan.difference,
      total: plan.totalAfter,
      settlement: kind,
      ...(payment ? { payment: { amount: due, expiresAt: payment.expiresAt.toISOString() } } : {}),
    };
  });
  for (const id of productIds) expireProductStock(id);
  return result;
}
