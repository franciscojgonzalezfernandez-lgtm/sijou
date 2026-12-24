import { randomBytes } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { describeActor } from "@/domain/audit/diff";
import { INTEGRATION_IDENTIFIER } from "@/domain/checkout/checkout";
import { eventAction } from "@/domain/orders/orders";
import { paymentExpiry, paymentView, type PaymentStatus } from "@/domain/orders/edits";
import { myOrdersUrl, payUrl } from "@/domain/orders/lifecycle-emails";
import type { Locale } from "@/i18n/locales";

import { type SessionsApi, siteKey, siteOrigin } from "./checkout";
import { addMovement } from "./credit";
import { enqueueEmail } from "./email/outbox";
import { reportAlert } from "./observability";
import { type Actor, lifecycleOrder } from "./order-management";
import type { CheckoutEvent, EventOutcome, StripeApi } from "./orders";
import { packParts, sell } from "./packs";
import { lockQueue } from "./reservations";
import { returnToLots, type Tx } from "./stock";
import { stripeClient } from "./stripe";

type Db = Pick<Tx, "execute">;

/* -------------------------------------------------------------------------------------------- */
/* -------------------------------------------------------------------------------------------- */
/* Plan D-10, D-14: the payment and what the revert needs                                        */
/* -------------------------------------------------------------------------------------------- */

/** The order as it was before the edit: what the revert puts back. */
export interface Snapshot {
  order: Record<string, unknown>;
  /** Full rows of the lines the edit changed or deleted. */
  lines: Record<string, unknown>[];
  /** Ids of the lines the edit added. */
  added: string[];
  /** Units the edit took out, to sell again: `{variantId, quantity}`. */
  removed: { variantId: number; quantity: number }[];
  /** Units the edit sold, to give back: `{variantId, quantity}`. */
  sold: { variantId: number; quantity: number }[];
}

const ORDER_COLUMNS = sql`subtotal, discount, shipping, total, shipping_name, address_line1,
  address_line2, postal_code, city, state, country, phone, company, shipping_zone`;

/** Read before the edit writes anything. */
export async function snapshotOrder(
  tx: Tx,
  orderId: number,
  lineIds: readonly string[],
): Promise<Pick<Snapshot, "order" | "lines">> {
  const { rows } = await tx.execute<{ row: Record<string, unknown> }>(sql`
    SELECT row_to_json(o) AS row FROM (SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ${orderId}) o`);
  const lines =
    lineIds.length === 0
      ? []
      : (
          await tx.execute<{ row: Record<string, unknown> }>(sql`
            SELECT row_to_json(l) AS row FROM orders_lines l
            WHERE _parent_id = ${orderId} AND id IN (${sql.join(
              lineIds.map((id) => sql`${id}`),
              sql`, `,
            )})`)
        ).rows.map((row) => row.row);
  return { order: rows[0]?.row ?? {}, lines };
}

export interface NewPayment {
  orderId: number;
  edit: string;
  email: string;
  amount: number;
  creditUsed: number;
  snapshot: Snapshot;
}

/** Plan D-10: the pending payment of a dearer edit, inside the edit's transaction. */
export async function createPayment(
  tx: Tx,
  payment: NewPayment,
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = paymentExpiry(now);
  await tx.execute(sql`
    INSERT INTO order_payments
      (order_id, edit, email, amount, credit_used, status, token, expires_at, snapshot,
       updated_at, created_at)
    VALUES (${payment.orderId}, ${payment.edit}, ${payment.email}, ${payment.amount},
      ${payment.creditUsed}, 'pending', ${token}, ${expiresAt.toISOString()},
      ${JSON.stringify(payment.snapshot)}::jsonb, ${now.toISOString()}, ${now.toISOString()})`);
  return { token, expiresAt };
}

/* -------------------------------------------------------------------------------------------- */
/* Plan D-12: the payment page                                                                   */
/* -------------------------------------------------------------------------------------------- */

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

type PaymentRow = {
  id: number;
  order_id: number;
  number: string;
  email: string;
  amount: string | number;
  credit_used: string | number | null;
  status: PaymentStatus;
  expires_at: string | Date;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
};

async function readRow(db: Db, where: { token: string } | { id: number }, forUpdate = false) {
  const condition = "token" in where ? sql`p.token = ${where.token}` : sql`p.id = ${where.id}`;
  const { rows } = await db.execute<PaymentRow>(sql`
    SELECT p.id, p.order_id, o.number, p.email, p.amount, p.credit_used, p.status, p.expires_at,
           p.stripe_session_id, p.stripe_payment_intent_id
    FROM order_payments p JOIN orders o ON o.id = p.order_id
    WHERE ${condition} ${forUpdate ? sql`FOR UPDATE OF p` : sql``}`);
  return rows[0] ?? null;
}

export interface PaymentPage {
  view: "payable" | "paid" | "expired";
  number: string;
  amount: number;
  creditUsed: number;
  expiresAt: Date;
}

/** What the page shows for a link; null for a link that is not one of ours. */
export async function readPayment(
  payload: Payload,
  token: string,
  now = new Date(),
): Promise<PaymentPage | null> {
  if (!TOKEN.test(token)) return null;
  const row = await readRow(payload.db.drizzle, { token });
  if (!row) return null;
  const expiresAt = new Date(row.expires_at);
  const view = paymentView({ status: row.status, expiresAt }, now);
  return {
    view: view === "missing" ? "expired" : view,
    number: row.number,
    amount: Number(row.amount),
    creditUsed: Number(row.credit_used ?? 0),
    expiresAt,
  };
}

/** Stripe does not accept a session that ends in less than 30 minutes, nor after 24 hours. */
const MIN_SESSION_MS = 31 * 60_000;
const MAX_SESSION_MS = 23 * 3_600_000;

export interface PaymentLabels {
  line: string;
}

/**
 * Plan D-12: the Stripe session that pays the link, opened now (or the one still open). Null
 * when the link cannot be paid any more; "processing" when its last session was paid and the
 * webhook has not arrived yet, so a second session is never offered (F-070 CA-3).
 */
export async function openPaymentSession(
  payload: Payload,
  token: string,
  locale: Locale,
  labels: PaymentLabels,
  sessions: SessionsApi = stripeClient().checkout.sessions,
  now = new Date(),
): Promise<{ clientSecret: string } | "processing" | null> {
  if (!TOKEN.test(token)) return null;
  const row = await readRow(payload.db.drizzle, { token });
  if (!row) return null;
  const expiresAt = new Date(row.expires_at);
  if (paymentView({ status: row.status, expiresAt }, now) !== "payable") return null;

  if (row.stripe_session_id) {
    let last: Awaited<ReturnType<SessionsApi["retrieve"]>> | null = null;
    try {
      last = await sessions.retrieve(row.stripe_session_id);
    } catch {
      // Gone or not ours any more: a new one below.
    }
    if (last?.status === "open" && last.client_secret) return { clientSecret: last.client_secret };
    if (last?.status === "complete") return "processing";
  }
  const ends = Math.min(
    Math.max(expiresAt.getTime(), now.getTime() + MIN_SESSION_MS),
    now.getTime() + MAX_SESSION_MS,
  );
  const origin = siteOrigin();
  const session = await sessions.create(
    {
      mode: "payment",
      ui_mode: "embedded_page",
      integration_identifier: INTEGRATION_IDENTIFIER,
      locale,
      customer_email: row.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "chf",
            unit_amount: Number(row.amount),
            product_data: { name: labels.line, metadata: { kind: "orderEdit" } },
          },
        },
      ],
      metadata: { kind: "orderEdit", payment: String(row.id), site: origin, locale },
      payment_intent_data: { metadata: { kind: "orderEdit", order: row.number } },
      // Back to the same page, which says the payment is on its way (plan D-12).
      return_url: `${payUrl(origin, locale, token)}?done=1`,
      expires_at: Math.floor(ends / 1000),
    },
    { idempotencyKey: siteKey(`order-payment-${row.id}-${Math.floor(now.getTime() / 60_000)}`) },
  );
  await payload.db.drizzle.execute(
    sql`UPDATE order_payments SET stripe_session_id = ${session.id}, updated_at = ${now.toISOString()}
        WHERE id = ${row.id}`,
  );
  return session.client_secret ? { clientSecret: session.client_secret } : null;
}

/* -------------------------------------------------------------------------------------------- */
/* Plan D-13: the webhook                                                                        */
/* -------------------------------------------------------------------------------------------- */

const intentId = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === "string" ? value : (value?.id ?? null);

/** A paid session of a payment link: the payment is paid, once. */
export async function editPaymentEvent(
  payload: Payload,
  event: CheckoutEvent,
  ref: { id: string; payment_status?: string | null; metadata?: Record<string, string> | null },
  stripe: StripeApi,
  now: Date,
): Promise<EventOutcome> {
  if (eventAction({ type: event.type, paymentStatus: ref.payment_status }) !== "fulfil") {
    return { result: "ignored" };
  }
  const paymentId = Number(ref.metadata?.payment);
  if (!Number.isInteger(paymentId) || paymentId <= 0) return { result: "ignored" };
  // What was really paid: Stripe is asked, the event's copy is not trusted for amounts.
  const session = await stripe.retrieveSession(ref.id);
  const intent = intentId(session.payment_intent);

  const record = (tx: Pick<typeof payload.db.drizzle, "execute">) =>
    tx.execute(sql`
      INSERT INTO stripe_events (id, type) VALUES (${event.id}, ${event.type})
      ON CONFLICT (id) DO NOTHING RETURNING id`);

  const outcome = await payload.db.drizzle.transaction(async (tx) => {
    const row = await readRow(tx, { id: paymentId }, true);
    if (!row) return { kind: "unknown" as const };
    const { rows: seen } = await tx.execute(
      sql`SELECT id FROM stripe_events WHERE id = ${event.id}`,
    );
    if (seen.length > 0) return { kind: "duplicate" as const };
    // The same payment, told again by another event (completed, then async_payment_succeeded).
    if (row.status === "paid" && row.stripe_payment_intent_id === intent) {
      await record(tx);
      return { kind: "duplicate" as const };
    }
    if (session.amount_total !== Number(row.amount) || !intent) {
      await record(tx);
      return { kind: "mismatch" as const, row };
    }
    if (row.status === "pending" || row.status === "stuck") {
      if ((await record(tx)).rows.length === 0) return { kind: "duplicate" as const };
      await tx.execute(sql`
        UPDATE order_payments SET status = 'paid', paid_at = ${now.toISOString()},
          stripe_session_id = ${ref.id}, stripe_payment_intent_id = ${intent},
          updated_at = ${now.toISOString()}
        WHERE id = ${row.id}`);
      return { kind: "paid" as const, row };
    }
    // Paid after the edit was undone or closed, or a second time: not recorded until refunded,
    // so a failed refund is retried with Stripe's next delivery (F-070 CA-3).
    return { kind: "refund" as const, row, cause: row.status === "paid" ? "twice" : "late" };
  });

  if (outcome.kind === "unknown") return { result: "ignored" };
  if (outcome.kind === "duplicate") return { result: "duplicate" };
  if (outcome.kind === "mismatch") {
    reportAlert("stripe-webhook", `Edit payment ${paymentId} paid an unexpected amount`, {
      session: ref.id,
      expected: Number(outcome.row.amount),
      paid: session.amount_total,
    });
    return { result: "refused", reason: "amount" };
  }
  if (outcome.kind === "refund") {
    // Plan D-13: all of this session's money goes back. One key per session, so a second paid
    // session is refunded too and a retry never refunds twice.
    try {
      await stripe.refund(
        {
          payment_intent: intent ?? "",
          amount: Number(outcome.row.amount),
          reason: "requested_by_customer",
          metadata: { order: outcome.row.number, payment: String(paymentId), cause: outcome.cause },
        },
        siteKey(`order-payment-${paymentId}-${ref.id}-refund`),
      );
    } catch (error) {
      // Refunded already (the key's 24 hours are over and Stripe retried): nothing left to do.
      if ((error as { code?: string }).code !== "charge_already_refunded") {
        reportAlert("stripe-webhook", `Edit payment ${paymentId} could not be refunded`, {
          session: ref.id,
          cause: outcome.cause,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }
    await record(payload.db.drizzle);
    reportAlert(
      "stripe-webhook",
      outcome.cause === "twice"
        ? `Edit payment ${paymentId} was paid twice: the second one was refunded`
        : `Edit payment ${paymentId} arrived after its edit was undone`,
      { order: outcome.row.number, session: ref.id },
    );
    return { result: "refused", reason: outcome.cause };
  }
  return { result: "edit-paid", paymentId };
}

/* -------------------------------------------------------------------------------------------- */
/* Plan D-14: the revert after 7 days                                                            */
/* -------------------------------------------------------------------------------------------- */

class Stuck extends Error {}

/**
 * Undoes one expired edit: stock, lines, address, totals and credit, in one transaction. Throws
 * `Stuck` (nothing written) when the units the edit took out can no longer be sold again.
 */
async function revertOne(payload: Payload, paymentId: number, now: Date, productIds: Set<number>) {
  return payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const { rows } = await tx.execute<{
      id: number;
      order_id: number;
      edit: string;
      status: PaymentStatus;
      credit_used: string | number | null;
      amount: string | number;
      email: string;
      expires_at: string | Date;
      stripe_session_id: string | null;
      snapshot: Snapshot;
    }>(sql`
      SELECT id, order_id, edit, status, credit_used, amount, email, expires_at,
             stripe_session_id, snapshot
      FROM order_payments WHERE id = ${paymentId} FOR UPDATE`);
    const payment = rows[0];
    if (!payment || payment.status !== "pending") return null;
    if (new Date(payment.expires_at).getTime() > now.getTime()) return null;
    const orderId = Number(payment.order_id);
    const { rows: locked } = await tx.execute<{ refunded: string | number | null }>(
      sql`SELECT refunded FROM orders WHERE id = ${orderId} FOR UPDATE`,
    );
    const snapshot = payment.snapshot;
    // A refund from Stripe's dashboard since the edit (F-043 CA-7) is not in the snapshot:
    // putting the snapshot back would undo it in the books. The shop decides (F-070 CA-3).
    if (Number(locked[0]?.refunded ?? 0) !== Number(snapshot.order.refunded ?? 0)) {
      throw new Stuck("the order was refunded after the edit");
    }
    const who = describeActor({ email: "Sistema (pago caducado)" });

    // Stock: what the edit sold goes back, then what it took out is sold again.
    for (const line of [...snapshot.sold].sort((a, b) => a.variantId - b.variantId)) {
      const pack = await packParts(tx, line.variantId);
      for (const part of pack ?? [{ variant: line.variantId, quantity: 1 }]) {
        const back = await returnToLots(payload, tx, {
          variantId: part.variant,
          quantity: part.quantity * line.quantity,
          orderId,
          actor: who,
        });
        if (!back.ok) throw new Stuck(`variant ${part.variant} has no lot to go back to`);
        if (back.productId !== null) productIds.add(back.productId);
      }
    }
    for (const line of [...snapshot.removed].sort((a, b) => a.variantId - b.variantId)) {
      const sold = await tx.transaction((savepoint) =>
        sell(
          payload,
          { variantId: line.variantId, quantity: line.quantity, refId: String(orderId) },
          savepoint,
        ),
      );
      if (!sold.ok) throw new Stuck(`variant ${line.variantId} is out of stock`);
      for (const id of sold.productIds) productIds.add(id);
    }

    // The lines and the order, as they were.
    if (snapshot.added.length > 0) {
      await tx.execute(sql`
        DELETE FROM orders_lines WHERE _parent_id = ${orderId} AND id IN (${sql.join(
          snapshot.added.map((id) => sql`${id}`),
          sql`, `,
        )})`);
    }
    for (const line of snapshot.lines) {
      const json = JSON.stringify(line);
      await tx.execute(
        sql`DELETE FROM orders_lines WHERE _parent_id = ${orderId} AND id = ${String(line.id)}`,
      );
      await tx.execute(sql`
        INSERT INTO orders_lines SELECT * FROM jsonb_populate_record(NULL::orders_lines, ${json}::jsonb)`);
    }
    const before = snapshot.order;
    await tx.execute(sql`
      UPDATE orders AS o SET
        subtotal = s.subtotal, discount = s.discount, shipping = s.shipping, total = s.total,
        shipping_name = s.shipping_name, address_line1 = s.address_line1,
        address_line2 = s.address_line2, postal_code = s.postal_code, city = s.city,
        state = s.state, country = s.country, phone = s.phone, company = s.company,
        shipping_zone = s.shipping_zone, updated_at = ${now.toISOString()}
      FROM jsonb_populate_record(NULL::orders, ${JSON.stringify(before)}::jsonb) AS s
      WHERE o.id = ${orderId}`);

    // The credit it used comes back.
    const creditBack = Number(payment.credit_used ?? 0);
    const { rows: orders } = await tx.execute<{ number: string; email: string }>(
      sql`SELECT number, email FROM orders WHERE id = ${orderId}`,
    );
    const number = orders[0]?.number ?? "";
    if (creditBack > 0) {
      await addMovement(tx, {
        email: orders[0]?.email ?? payment.email,
        amount: creditBack,
        reason: "orderEdit",
        orderId,
        comment: `Edición del pedido ${number} deshecha: no se pagó`,
        author: "Sistema",
        at: now,
      });
    }
    await tx.execute(sql`
      UPDATE order_payments SET status = 'expired', reverted_at = ${now.toISOString()},
        updated_at = ${now.toISOString()}
      WHERE id = ${paymentId}`);
    await tx.execute(sql`
      UPDATE orders_edits SET reverted_at = ${now.toISOString()}
      WHERE _parent_id = ${orderId} AND request_id = ${payment.edit}`);
    await tx.execute(sql`
      INSERT INTO audit_log
        (at, actor_email, actor_id, entity, entity_id, entity_label, action, changes)
      VALUES (
        ${now.toISOString()}, ${who.actorEmail}, ${who.actorId}, 'orders', ${String(orderId)},
        ${number}, 'update', ${JSON.stringify({ edit: { from: payment.edit, to: "revertida (sin pagar)" } })}::jsonb)`);

    const customer = await lifecycleOrder(tx, orderId);
    if (customer) {
      await enqueueEmail(
        payload,
        {
          key: `order-payment-expired:${paymentId}`,
          template: "order-payment-expired",
          locale: customer.locale,
          to: customer.email,
          orderId,
          data: {
            number,
            amount: Number(payment.amount),
            creditBack,
            myOrdersUrl: myOrdersUrl(siteOrigin(), customer.locale, customer.accessToken),
          },
        },
        tx,
      );
    }
    return { number, sessionId: payment.stripe_session_id };
  });
}

/**
 * Plan D-14: from the outbox's schedule. Each expired payment is undone in its own transaction;
 * one that cannot be undone becomes `stuck` and the shop is alerted.
 */
export async function revertExpiredPayments(
  payload: Payload,
  now = new Date(),
  sessions: Pick<SessionsApi, "retrieve"> & {
    expire?: (id: string) => Promise<unknown>;
  } = stripeClient().checkout.sessions,
): Promise<{ reverted: number; stuck: number }> {
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    SELECT id FROM order_payments
    WHERE status = 'pending' AND expires_at <= ${now.toISOString()}
    ORDER BY expires_at LIMIT 20`);
  const result = { reverted: 0, stuck: 0 };
  const productIds = new Set<number>();
  for (const { id } of rows) {
    try {
      const done = await revertOne(payload, Number(id), now, productIds);
      if (!done) continue;
      result.reverted += 1;
      if (done.sessionId && sessions.expire) {
        // A session still open must not take the money of an edit that no longer exists. If it
        // was paid in between, the webhook gives it back (plan D-13).
        await sessions.expire(done.sessionId).catch(() => undefined);
      }
      reportAlert("stripe-webhook", `Order ${done.number}: unpaid edit undone after 7 days`, {
        payment: id,
      });
    } catch (error) {
      if (!(error instanceof Stuck)) throw error;
      await payload.db.drizzle.execute(sql`
        UPDATE order_payments SET status = 'stuck', updated_at = ${now.toISOString()}
        WHERE id = ${id} AND status = 'pending'`);
      result.stuck += 1;
      reportAlert("stripe-webhook", `Unpaid edit payment ${id} could not be undone`, {
        payment: id,
        reason: error.message,
      });
    }
  }
  for (const id of productIds) expireProductStock(id);
  return result;
}

/** Plan D-14: the panel closes a stuck payment, without charging it. */
export async function closePayment(
  payload: Payload,
  actor: Actor,
  orderId: number,
  paymentId: number,
  now = new Date(),
): Promise<{ ok: true } | { ok: false; message: string }> {
  return payload.db.drizzle.transaction(async (tx) => {
    const row = await readRow(tx, { id: paymentId }, true);
    if (!row || Number(row.order_id) !== orderId) {
      return { ok: false as const, message: "El pago no existe." };
    }
    if (row.status !== "stuck") {
      return { ok: false as const, message: "Solo se puede cerrar un pago caducado sin revertir." };
    }
    await tx.execute(sql`
      UPDATE order_payments SET status = 'closed', updated_at = ${now.toISOString()}
      WHERE id = ${paymentId}`);
    const who = describeActor(actor);
    await tx.execute(sql`
      INSERT INTO audit_log
        (at, actor_email, actor_id, entity, entity_id, entity_label, action, changes)
      VALUES (
        ${now.toISOString()}, ${who.actorEmail}, ${who.actorId}, 'orders',
        ${String(row.order_id)}, ${row.number}, 'update',
        ${JSON.stringify({ payment: { from: "stuck", to: "closed" } })}::jsonb)`);
    return { ok: true as const };
  });
}

/** The panel: an order's payments, without their links. */
export async function paymentsOfOrder(payload: Payload, orderId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    id: number;
    amount: string | number;
    credit_used: string | number | null;
    status: PaymentStatus;
    expires_at: string | Date;
    paid_at: string | Date | null;
  }>(sql`
    SELECT id, amount, credit_used, status, expires_at, paid_at FROM order_payments
    WHERE order_id = ${orderId} ORDER BY id`);
  return rows.map((row) => ({
    id: Number(row.id),
    amount: Number(row.amount),
    creditUsed: Number(row.credit_used ?? 0),
    status: row.status,
    expiresAt: new Date(row.expires_at).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
  }));
}

/* -------------------------------------------------------------------------------------------- */
/* Plan D-15: the customer's account                                                             */
/* -------------------------------------------------------------------------------------------- */

export interface OpenPayment {
  number: string;
  amount: number;
  expiresAt: Date;
  url: string;
}

/** The payments an email still has to make, for «Mis pedidos». */
export async function openPaymentsOf(
  payload: Payload,
  email: string,
  locale: Locale,
  now = new Date(),
): Promise<OpenPayment[]> {
  const { rows } = await payload.db.drizzle.execute<{
    number: string;
    amount: string | number;
    expires_at: string | Date;
    token: string;
  }>(sql`
    SELECT o.number, p.amount, p.expires_at, p.token
    FROM order_payments p JOIN orders o ON o.id = p.order_id
    WHERE lower(p.email) = lower(${email}) AND p.status = 'pending'
      AND p.expires_at > ${now.toISOString()}
    ORDER BY p.expires_at`);
  return rows.map((row) => ({
    number: row.number,
    amount: Number(row.amount),
    expiresAt: new Date(row.expires_at),
    url: payUrl("", locale, row.token),
  }));
}
