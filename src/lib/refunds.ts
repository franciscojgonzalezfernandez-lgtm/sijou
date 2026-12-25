import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { describeActor } from "@/domain/audit/diff";
import { moneyLeft, refundParts, splitRefund } from "@/domain/credit/credit";
import { PENDING_PAYMENT_MESSAGE } from "@/domain/orders/edits";
import { myOrdersUrl } from "@/domain/orders/lifecycle-emails";
import type { LineStatus, OrderStatus } from "@/domain/orders/management";
import {
  afterRefund,
  missingRefunds,
  routeRefund,
  stripeIdOf,
  parseRefund,
  planRefund,
  type OrderForRefund,
  type RecordedRefund,
  type RefundLine,
  type RefundSource,
} from "@/domain/orders/refunds";

import { addMovement } from "./credit";
import { enqueueEmail } from "./email/outbox";
import {
  type Actor,
  OrderError,
  lifecycleOrder,
  recordHistory,
  siteOrigin,
} from "./order-management";
import {
  liveStripe,
  shortageRefund,
  type CheckoutEvent,
  type EventOutcome,
  type StripeApi,
} from "./orders";
import { reportAlert } from "./observability";
import { packParts } from "./packs";
import { paymentBlocks } from "./payment-blocks";
import { assignReservations, completeReservation, lockQueue } from "./reservations";
import { returnToLots, type Tx } from "./stock";

/**
 * F-043: refunds. A refund from the panel is one transaction that locks the order, checks the form
 * against what is left (`src/domain/orders/refunds.ts`), puts the units back on the shelf, asks
 * Stripe and, only once Stripe has said yes, writes the refund, the lines, the status and the
 * email (plan D-3). Stripe is asked last, so a refusal of ours never leaves money given back.
 */

const refuse = (path: string, message: string, status: 400 | 404 | 409 | 502 = 400) =>
  new OrderError([{ path, message }], status);

interface LockedLine extends RefundLine {
  variantId: number;
}

interface Withdrawal {
  id: string;
  kind: string;
  status: string;
  refundDue: number | null;
}

interface Locked extends OrderForRefund {
  id: number;
  number: string;
  kind: "sale" | "reservation";
  /** F-045 D-14: the credit the checkout applied, and what the ledger shows for this order. */
  credit: number;
  creditTaken: number;
  creditBack: number;
  /** The balance the order's credit came from. */
  creditEmail: string | null;
  /** F-042 D-5: what edits gave back, and the Stripe refunds they made. */
  editCredit: number;
  editCard: number;
  editCharged: number;
  editCreditUsed: number;
  editDue: number;
  editRefundIds: string[];
  paymentIntentId: string | null;
  refundStatus: string;
  lines: LockedLine[];
  refunds: (RecordedRefund & { requestId: string | null })[];
  exchanges: Withdrawal[];
}

/** The order, locked until the transaction ends, with its lines and refunds. */
async function lock(tx: Tx, orderId: number): Promise<Locked | null> {
  const { rows } = await tx.execute<{
    id: number;
    number: string;
    kind: "sale" | "reservation";
    status: OrderStatus;
    total: string | number;
    shipping: string | number;
    refunded: string | number;
    refund_status: string;
    stripe_payment_intent_id: string | null;
    credit: string | number | null;
  }>(sql`
    SELECT id, number, kind, status, total, shipping, refunded, refund_status,
           stripe_payment_intent_id, credit
    FROM orders WHERE id = ${orderId} FOR UPDATE`);
  const order = rows[0];
  if (!order) return null;
  const id = Number(order.id);
  const ledger = await tx.execute<{ email: string; reason: string; amount: string | number }>(sql`
    SELECT email, reason, amount FROM credit_movements
    WHERE order_id = ${id} AND reason IN ('purchase', 'purchaseReturn')`);
  const sumOf = (reason: string) =>
    ledger.rows
      .filter((row) => row.reason === reason)
      .reduce((sum, row) => sum + Math.abs(Number(row.amount)), 0);
  const lines = await tx.execute<{
    id: string;
    name: string;
    kind: LockedLine["kind"];
    status: LineStatus;
    quantity: number;
    unit_price: string | number;
    refunded_quantity: string | number | null;
    refunded_amount: string | number | null;
    variant_id: number;
  }>(sql`
    SELECT id, name, kind, status, quantity, unit_price, refunded_quantity, refunded_amount,
           variant_id
    FROM orders_lines WHERE _parent_id = ${id} ORDER BY _order`);
  const refunds = await tx.execute<{
    stripe_refund_id: string;
    amount: string | number;
    shipping: string | number | null;
    source: RefundSource;
    exchange_id: string | null;
    request_id: string | null;
  }>(sql`
    SELECT stripe_refund_id, amount, shipping, source, exchange_id, request_id
    FROM orders_refunds WHERE _parent_id = ${id} ORDER BY _order`);
  const edits = await tx.execute<{
    credit: string | number | null;
    card: string | number | null;
    credit_used: string | number | null;
    due: string | number | null;
    waived: string | number | null;
    reverted_at: string | null;
    stripe_refund_id: string | null;
  }>(sql`
    SELECT credit, card, credit_used, due, waived, reverted_at, stripe_refund_id
    FROM orders_edits WHERE _parent_id = ${id}`);
  // F-042 plan D-16: what dearer edits still in force added to the total.
  const inForce = edits.rows.filter((edit) => edit.reverted_at === null);
  const exchanges = await tx.execute<{
    id: string;
    kind: string;
    status: string;
    refund_due: string | number | null;
  }>(sql`SELECT id, kind, status, refund_due FROM orders_exchanges WHERE _parent_id = ${id}`);
  return {
    id,
    number: order.number,
    kind: order.kind,
    status: order.status,
    total: Number(order.total),
    shipping: Number(order.shipping),
    refunded: Number(order.refunded),
    credit: Number(order.credit ?? 0),
    creditTaken: sumOf("purchase"),
    creditBack: sumOf("purchaseReturn"),
    creditEmail: ledger.rows.find((row) => row.reason === "purchase")?.email ?? null,
    editCredit: edits.rows.reduce((sum, edit) => sum + Number(edit.credit ?? 0), 0),
    editCard: edits.rows.reduce((sum, edit) => sum + Number(edit.card ?? 0), 0),
    editCharged: inForce.reduce(
      (sum, edit) =>
        sum + Number(edit.credit_used ?? 0) + Number(edit.due ?? 0) + Number(edit.waived ?? 0),
      0,
    ),
    editCreditUsed: inForce.reduce((sum, edit) => sum + Number(edit.credit_used ?? 0), 0),
    editDue: inForce.reduce((sum, edit) => sum + Number(edit.due ?? 0), 0),
    editRefundIds: edits.rows.flatMap((edit) =>
      edit.stripe_refund_id ? [edit.stripe_refund_id] : [],
    ),
    refundStatus: order.refund_status,
    paymentIntentId: order.stripe_payment_intent_id,
    lines: lines.rows.map((line) => ({
      id: line.id,
      name: line.name,
      kind: line.kind,
      status: line.status,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      refundedQuantity: Number(line.refunded_quantity ?? 0),
      refundedAmount: Number(line.refunded_amount ?? 0),
      variantId: Number(line.variant_id),
    })),
    refunds: refunds.rows.map((refund) => ({
      stripeRefundId: refund.stripe_refund_id,
      amount: Number(refund.amount),
      shipping: Number(refund.shipping ?? 0),
      source: refund.source,
      exchangeId: refund.exchange_id,
      requestId: refund.request_id,
    })),
    exchanges: exchanges.rows.map((exchange) => ({
      id: exchange.id,
      kind: exchange.kind,
      status: exchange.status,
      refundDue: exchange.refund_due === null ? null : Number(exchange.refund_due),
    })),
  };
}

export interface NewRefund {
  stripeRefundId: string;
  amount: number;
  /** F-045 D-15: the part of `amount` that went back as credit. */
  credit?: number;
  source: RefundSource;
  by: string | null;
  shipping?: number;
  lines?: { lineId: string; quantity: number; amount: number }[];
  restocked?: { lineId: string; lotId: number | null; quantity: number }[];
  reason?: string | null;
  exchangeId?: string | null;
  requestId?: string | null;
  at?: Date;
}

/**
 * Plan D-2, D-5: one row per Stripe refund. True when it is new: the same refund arriving twice
 * (the panel and the webhook, or Stripe's retry) is written once.
 */
export async function insertRefund(tx: Tx, orderId: number, refund: NewRefund): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO orders_refunds
      (_order, _parent_id, id, stripe_refund_id, amount, credit, shipping, lines, restocked, reason,
       source, exchange_id, request_id, created_at, created_by)
    VALUES (
      (SELECT coalesce(max(_order), 0) + 1 FROM orders_refunds WHERE _parent_id = ${orderId}),
      ${orderId}, ${randomUUID()}, ${refund.stripeRefundId}, ${refund.amount}, ${refund.credit ?? 0},
      ${refund.shipping ?? 0}, ${JSON.stringify(refund.lines ?? [])}::jsonb,
      ${JSON.stringify(refund.restocked ?? [])}::jsonb, ${refund.reason ?? null},
      ${refund.source}, ${refund.exchangeId ?? null}, ${refund.requestId ?? null},
      ${(refund.at ?? new Date()).toISOString()}, ${refund.by})
    ON CONFLICT (stripe_refund_id) DO NOTHING
    RETURNING id`);
  return rows.length > 0;
}

/** CA-4: the order's totals and lines after a refund; its status when everything is back. */
async function saveTotals(
  tx: Tx,
  order: Locked,
  refund: { amount: number; lines: { lineId: string; quantity: number; amount: number }[] },
  by: string | null,
  now: Date,
): Promise<OrderStatus> {
  const after = afterRefund(order, refund);
  for (const line of after.lines) {
    await tx.execute(sql`
      UPDATE orders_lines SET refunded_quantity = ${line.refundedQuantity},
        refunded_amount = ${line.refundedAmount}, status = ${line.status}
      WHERE _parent_id = ${order.id} AND id = ${line.lineId}`);
  }
  const status = after.status ?? order.status;
  await tx.execute(sql`
    UPDATE orders SET refunded = ${after.refunded}, status = ${status},
      updated_at = ${now.toISOString()}
    WHERE id = ${order.id}`);
  if (after.status) await recordHistory(tx, order.id, order.status, after.status, by, now);
  return status;
}

/** CA-5, plan D-7: the customer's email, once per Stripe refund. */
async function queueRefundEmail(
  payload: Payload,
  tx: Tx,
  order: Locked,
  refund: {
    id: string;
    amount: number;
    lines: { lineId: string; quantity: number }[];
    /** F-045 D-15: the part that went back as credit. */
    credit?: number;
  },
  whole: boolean,
): Promise<void> {
  const customer = await lifecycleOrder(tx, order.id);
  if (!customer) return;
  const names = new Map(order.lines.map((line) => [line.id, line.name]));
  await enqueueEmail(
    payload,
    {
      key: `refund:${refund.id}`,
      template: "refund",
      locale: customer.locale,
      to: customer.email,
      orderId: order.id,
      data: {
        number: order.number,
        amount: refund.amount,
        credit: refund.credit ?? 0,
        whole,
        lines: refund.lines.map((line) => ({
          name: names.get(line.lineId) ?? "",
          quantity: line.quantity,
        })),
        myOrdersUrl: myOrdersUrl(siteOrigin(), customer.locale, customer.accessToken),
      },
    },
    tx,
  );
}

export interface RefundResult {
  refundId: string;
  amount: number;
  status: OrderStatus;
}

/** CA-1…CA-6: a refund from the panel. */
export async function refundOrder(
  payload: Payload,
  actor: Actor,
  orderId: number,
  input: Record<string, unknown>,
  stripe: StripeApi = liveStripe(),
  now = new Date(),
): Promise<RefundResult> {
  const productIds = new Set<number>();
  const result = await payload.db.drizzle.transaction((tx) =>
    refundInside(payload, tx, { actor, orderId, input, stripe, now, productIds }),
  );
  // F-021 D-3: after the commit, so the shop sees the units at once.
  for (const id of productIds) expireProductStock(id);
  return result;
}

/**
 * The refund itself, in the caller's transaction: the panel's (above) or a customer cancelling a
 * reservation (F-061 D-5). `productIds` collects the products whose stock changed, which the
 * caller expires after its commit.
 */
export async function refundInside(
  payload: Payload,
  tx: Tx,
  {
    actor,
    orderId,
    input,
    stripe,
    now,
    productIds,
  }: {
    actor: Actor;
    orderId: number;
    input: Record<string, unknown>;
    stripe: StripeApi;
    now: Date;
    productIds: Set<number>;
  },
): Promise<RefundResult> {
  const parsed = parseRefund(input);
  if (!parsed.ok) throw new OrderError(parsed.errors);
  const form = parsed.refund;
  await lockQueue(tx);
  const order = await lock(tx, orderId);
  if (!order) throw refuse("id", "El pedido no existe.", 404);
  // Plan D-2: the same form sent twice is the refund it already made.
  const again = order.refunds.find((refund) => refund.requestId === form.requestId);
  if (again) return { refundId: again.stripeRefundId, amount: again.amount, status: order.status };
  // F-042 plan D-11.
  if (await paymentBlocks(tx, orderId)) throw refuse("status", PENDING_PAYMENT_MESSAGE, 409);
  if (form.exchangeId) {
    const withdrawal = order.exchanges.find((exchange) => exchange.id === form.exchangeId);
    if (!withdrawal || withdrawal.kind !== "withdrawal" || withdrawal.refundDue === null) {
      throw refuse("exchangeId", "El desistimiento no existe o aún no se ha recibido.");
    }
    if (order.refunds.some((refund) => refund.exchangeId === form.exchangeId)) {
      throw refuse("exchangeId", "Este desistimiento ya está reembolsado.", 409);
    }
  }
  const planned = planRefund(order, form);
  if (!planned.ok) {
    const status = planned.errors.some((error) => error.path === "status") ? 409 : 400;
    throw new OrderError(planned.errors, status);
  }
  const plan = planned.plan;
  // F-045 D-14: the card gets back at most what Stripe charged; the rest goes back as credit.
  const parts = refundParts(order, plan.amount);
  if (!parts && order.editDue > 0) {
    throw refuse(
      "amount",
      "Parte de este importe se pagó en la diferencia de una edición, con un pago aparte: ese pago todavía no se puede reembolsar desde el panel. Reembolsa menos o hazlo desde Stripe.",
    );
  }
  if (!parts) {
    throw refuse(
      "amount",
      "El pago se hizo en parte con saldo y no se usó todo el saldo previsto: este importe no cabe entre lo cobrado por Stripe y el saldo usado.",
    );
  }
  if (parts.money > 0 && !order.paymentIntentId) {
    throw refuse("status", "Este pedido no tiene un pago de Stripe que reembolsar.", 409);
  }

  // CA-2, plan D-4: the units go back before Stripe is asked, so a refusal costs nothing.
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const who = describeActor(actor);
  const restocked: NonNullable<NewRefund["restocked"]> = [];
  for (const entry of plan.lines) {
    const line = byId.get(entry.lineId);
    if (!entry.restock || !line) continue;
    const pack = await packParts(tx, line.variantId);
    const parts = pack ?? [{ variant: line.variantId, quantity: 1 }];
    for (const part of parts) {
      const back = await returnToLots(payload, tx, {
        variantId: part.variant,
        quantity: part.quantity * entry.quantity,
        orderId,
        actor: who,
        // A pack goes back to its components' lots: a chosen lot is the line's own variant.
        lotId: pack ? null : entry.lotId,
      });
      if (!back.ok) {
        throw refuse(
          "lines",
          back.wrongLot
            ? `El lote elegido para «${line.name}» no es de ese producto o ya ha caducado.`
            : `No se sabe de qué lote salió «${line.name}»: elige un lote o no lo devuelvas al stock.`,
        );
      }
      if (back.productId !== null) productIds.add(back.productId);
    }
    restocked.push({
      lineId: line.id,
      lotId: pack ? null : entry.lotId,
      quantity: entry.quantity,
    });
  }

  // F-045 D-15: the credit part goes back to the balance it came from, before Stripe is asked.
  if (parts.credit > 0 && order.creditEmail) {
    await addMovement(tx, {
      email: order.creditEmail,
      amount: parts.credit,
      reason: "purchaseReturn",
      orderId,
      author: actor.email ?? "Panel",
      at: now,
    });
  }

  // CA-3, CA-6: Stripe, with a key born with the form. A refusal undoes everything above.
  let stripeRefundId = `credit-${form.requestId}`;
  if (parts.money > 0) {
    try {
      const done = await stripe.refund(
        {
          // Checked above: money to give back means a Stripe payment.
          payment_intent: order.paymentIntentId ?? "",
          amount: parts.money,
          reason: "requested_by_customer",
          metadata: { order: order.number, request: form.requestId },
        },
        `order-${orderId}-refund-${form.requestId}`,
      );
      stripeRefundId = done.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw refuse("stripe", `Stripe no ha hecho el reembolso: ${message}`, 502);
    }
  }

  const source: RefundSource = form.exchangeId ? "withdrawal" : "panel";
  const lines = plan.lines.map(({ lineId, quantity, amount }) => ({ lineId, quantity, amount }));
  await insertRefund(tx, orderId, {
    stripeRefundId,
    amount: plan.amount,
    credit: parts.credit,
    shipping: plan.shipping,
    lines,
    restocked,
    reason: form.reason,
    source,
    exchangeId: form.exchangeId,
    requestId: form.requestId,
    by: actor.email,
    at: now,
  });
  let status = await saveTotals(tx, order, { amount: plan.amount, lines }, actor.email, now);
  // F-060 D-10, D-11: a line refunded in part may fit in the units there are, and without a
  // refunded line the rest of a reservation may be ready.
  if (status === "reserved") {
    for (const { lineId } of lines) {
      const line = byId.get(lineId);
      if (line?.status === "reserved") {
        const served = await assignReservations(payload, tx, line.variantId, { now });
        if (served.productId !== null) productIds.add(served.productId);
      }
    }
    await completeReservation(payload, tx, orderId, now);
    const { rows } = await tx.execute<{ status: OrderStatus }>(
      sql`SELECT status FROM orders WHERE id = ${orderId}`,
    );
    status = rows[0]?.status ?? status;
  }
  await queueRefundEmail(
    payload,
    tx,
    order,
    { id: stripeRefundId, amount: plan.amount, lines, credit: parts.credit },
    status === "refunded",
  );
  return { refundId: stripeRefundId, amount: plan.amount, status };
}

/** F-033's note: the panel repeats an out-of-stock refund that Stripe refused. */
export async function retryShortageRefund(
  payload: Payload,
  actor: Actor,
  orderId: number,
  stripe: StripeApi = liveStripe(),
): Promise<{ refundStatus: "done" }> {
  const { rows } = await payload.db.drizzle.execute<{
    number: string;
    refunded: string | number;
    refund_status: string;
    stripe_payment_intent_id: string | null;
    total: string | number;
    credit: string | number | null;
  }>(sql`
    SELECT number, refunded, refund_status, stripe_payment_intent_id, total, credit FROM orders
    WHERE id = ${orderId}`);
  const order = rows[0];
  if (!order) throw refuse("id", "El pedido no existe.", 404);
  if (order.refund_status !== "pending") {
    throw refuse("refundStatus", "Este pedido no tiene un reembolso pendiente.", 409);
  }
  // What F-033 could not give back: `refunded` counts it from the start, and no other refund
  // happens before it is done.
  const { rows: others } = await payload.db.drizzle.execute<{ amount: string | number | null }>(sql`
    SELECT sum(amount) AS amount FROM orders_refunds
    WHERE _parent_id = ${orderId} AND source <> 'shortage'`);
  const shortage = Number(order.refunded) - Number(others[0]?.amount ?? 0);
  // F-045 D-16: the credit part went back in the order's transaction; Stripe owes the money part.
  const credit = Number(order.credit ?? 0);
  const amount = splitRefund(
    shortage,
    { money: Number(order.total) - credit, credit },
    { money: 0, credit: 0 },
  ).money;
  try {
    await shortageRefund(
      payload,
      stripe,
      {
        orderId,
        number: order.number,
        amount,
        paymentIntentId: order.stripe_payment_intent_id,
      },
      actor.email,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw refuse("stripe", `Stripe no ha hecho el reembolso: ${message}`, 502);
  }
  return { refundStatus: "done" };
}

/**
 * CA-7, plan D-5: a charge was refunded. Stripe is asked for the payment's refunds and each one
 * the order does not have is written, adds to what was given back and tells the customer. Ours
 * are already there (the order is locked while the panel's transaction is open), so they do
 * nothing; a refund of ours whose transaction failed after Stripe said yes is saved here.
 */
export async function chargeRefunded(
  payload: Payload,
  event: CheckoutEvent,
  stripe: StripeApi,
  now: Date,
): Promise<EventOutcome> {
  const charge = event.data.object as { payment_intent?: string | { id?: string } | null } | null;
  const intent = charge?.payment_intent;
  const paymentIntentId = typeof intent === "string" ? intent : (intent?.id ?? null);
  if (!paymentIntentId || !stripe.refunds) return { result: "ignored" };
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(
    sql`SELECT id FROM orders WHERE stripe_payment_intent_id = ${paymentIntentId} ORDER BY id`,
  );
  // A payment of another environment sharing the Stripe account, or one that is not an order.
  if (rows.length === 0) return { result: "ignored" };
  const refunds = await stripe.refunds(paymentIntentId);
  const done = await payload.db.drizzle.transaction(async (tx) => {
    // F-060 D-7: a mixed cart made two orders with this payment.
    const orders = new Map<string, Locked>();
    for (const { id } of rows) {
      const order = await lock(tx, Number(id));
      if (order) orders.set(order.number, order);
    }
    // F-042 D-5: an edit's refund to the card is already in the order, as the edit.
    const known = new Set(
      [...orders.values()].flatMap((order) => [
        ...order.refunds.map((refund) => stripeIdOf(refund.stripeRefundId)),
        ...order.editRefundIds,
      ]),
    );
    let count = 0;
    const guessed: string[] = [];
    for (const refund of missingRefunds(refunds, known)) {
      const route = routeRefund(
        refund,
        [...orders.values()].map((order) => ({
          number: order.number,
          kind: order.kind,
          left: moneyLeft(order),
        })),
      );
      if (route.guessed) guessed.push(refund.id);
      let written = false;
      for (const part of route.parts) {
        const order = orders.get(part.number)!;
        const isNew = await insertRefund(tx, order.id, {
          stripeRefundId: part.id,
          amount: part.amount,
          source: refund.source,
          by: "Stripe",
          at: now,
        });
        if (!isNew || !refund.counts) continue;
        written = true;
        const status = await saveTotals(
          tx,
          order,
          { amount: part.amount, lines: [] },
          "Stripe",
          now,
        );
        await queueRefundEmail(
          payload,
          tx,
          order,
          { id: part.id, amount: part.amount, lines: [] },
          status === "refunded",
        );
        orders.set(part.number, { ...order, status, refunded: order.refunded + part.amount });
      }
      if (written) count += 1;
    }
    return { count, guessed, numbers: [...orders.keys()] };
  });
  if (done.guessed.length > 0) {
    reportAlert("stripe-webhook", "A refund made in Stripe was shared between two orders", {
      orders: done.numbers.join(", "),
      refunds: done.guessed.join(", "),
    });
  }
  return { result: "refunds", recorded: done.count };
}
