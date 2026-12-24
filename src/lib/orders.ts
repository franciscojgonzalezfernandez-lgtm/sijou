import "server-only";

import { randomBytes, randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type Stripe from "stripe";

import { expireProductStock } from "@/collections/shared";
import {
  allocate,
  allocateReservation,
  eventAction,
  orderDraft,
  orderNumber,
  sendsSomething,
  splitReservations,
  zurichYear,
  type AllocatedLine,
  type Allocation,
  type OrderKind,
  type OrderPart,
  type PaidSession,
} from "@/domain/orders/orders";
import { myOrdersUrl } from "@/domain/orders/lifecycle-emails";
import type { OrderStatus } from "@/domain/orders/management";
import type { StripeRefund } from "@/domain/orders/refunds";
import { expiryTimestamp } from "@/domain/stock/lots";
import { emailImage } from "@/domain/products/images";
import { resolveSettings } from "@/domain/settings/settings";
import type { OrderEmailData } from "@/emails/templates";

import { splitRefund } from "@/domain/credit/credit";

import { siteKey, siteOrigin } from "./checkout";
import { editPaymentEvent } from "./order-payments";
import { addMovement, consumeCredit, extendHold, releaseHold } from "./credit";
import { currentTermsVersion } from "./pages";
import { enqueueEmail } from "./email/outbox";
import { reportAlert } from "./observability";
import { recordHistory } from "./order-management";
import { sell } from "./packs";
import { chargeRefunded, insertRefund } from "./refunds";
import { completeReservation, lockQueue, reserveLink } from "./reservations";
import type { Tx } from "./stock";
import { stripeClient } from "./stripe";

/**
 * F-033: from a paid Stripe Checkout Session to an order. One Postgres transaction writes the
 * event id, the order with its number and lines, the stock movements and the emails: either all
 * of it exists or none of it does, and Stripe retries (CA-2, CA-8). Plain SQL, like the stock
 * (F-013) and the outbox (F-006), so everything joins that one transaction.
 */

/** The parts of Stripe this module calls; tests pass an in-memory one. */
export interface StripeApi {
  retrieveSession(id: string): Promise<PaidSession>;
  lineItems(id: string): Promise<NonNullable<PaidSession["line_items"]>["data"]>;
  refund(
    params: {
      payment_intent: string;
      amount: number;
      reason: "requested_by_customer";
      metadata: Record<string, string>;
    },
    idempotencyKey: string,
  ): Promise<{ id: string }>;
  /** F-040 D-8: how the customer paid (`card`, `twint`…), for the panel. */
  paymentMethod?(paymentIntentId: string): Promise<string | null>;
  /** F-043 D-5: every refund of a payment, as Stripe has them now. */
  refunds?(paymentIntentId: string): Promise<StripeRefund[]>;
}

export function liveStripe(): StripeApi {
  // Built on first use: a refused form never needs Stripe, nor its keys (F-043).
  const lazy = () => stripeClient();
  return {
    retrieveSession: (id) => lazy().checkout.sessions.retrieve(id),
    // Every line, with the product metadata F-032 wrote (variant, original price, promotion).
    lineItems: async (id) => {
      const items: Stripe.LineItem[] = [];
      for await (const item of lazy().checkout.sessions.listLineItems(id, {
        limit: 100,
        expand: ["data.price.product"],
      })) {
        items.push(item);
      }
      return items;
    },
    refund: (params, idempotencyKey) => lazy().refunds.create(params, { idempotencyKey }),
    refunds: async (id) => {
      const refunds: StripeRefund[] = [];
      for await (const refund of lazy().refunds.list({ payment_intent: id, limit: 100 })) {
        refunds.push({
          id: refund.id,
          amount: refund.amount,
          status: refund.status,
          metadata: refund.metadata,
        });
      }
      return refunds;
    },
    paymentMethod: async (id) => {
      const intent = await lazy().paymentIntents.retrieve(id, { expand: ["payment_method"] });
      const method = intent.payment_method;
      return typeof method === "object" && method !== null ? method.type : null;
    },
  };
}

export type EventOutcome =
  /** An event we do not act on, or a session of another environment. */
  | { result: "ignored" }
  /** CA-2: this event, or this session's order, was already handled. */
  | { result: "duplicate" }
  /** CA-7: a delayed payment failed; there was no order yet. */
  | { result: "payment-failed" }
  /** A paid session of this shop we cannot turn into an order: alerted, not retried. */
  | { result: "refused"; reason: string }
  | {
      result: "created";
      orderId: number;
      number: string;
      status: Allocation["status"];
      /** F-060 CA-6: the reservation paid together with it. */
      reservation?: { orderId: number; number: string };
    }
  /** F-043 CA-7: refunds made in Stripe's dashboard, now on the order. */
  | { result: "refunds"; recorded: number }
  /** F-042 plan D-13: the payment of an edit's difference, now paid. */
  | { result: "edit-paid"; paymentId: number };

/** What the webhook needs of a verified event. */
export interface CheckoutEvent {
  id: string;
  type: string;
  data: { object: unknown };
}

interface SessionRef {
  id: string;
  payment_status?: string | null;
  metadata?: Record<string, string> | null;
}

const isSessionRef = (value: unknown): value is SessionRef =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { id?: unknown }).id === "string" &&
  (value as { id: string }).id.startsWith("cs_");

/** CA-2: true when this event id is new. Part of the caller's transaction (plan D-2). */
async function recordEvent(tx: Tx, event: CheckoutEvent): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO stripe_events (id, type) VALUES (${event.id}, ${event.type})
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

/** Correlative and without gaps: a rolled back order gives its number back. */
async function nextNumber(tx: Tx, now: Date): Promise<string> {
  const year = zurichYear(now);
  const { rows } = await tx.execute<{ last: number }>(sql`
    INSERT INTO order_counters (year, last) VALUES (${year}, 1)
    ON CONFLICT (year) DO UPDATE SET last = order_counters.last + 1
    RETURNING last`);
  return orderNumber(year, Number(rows[0]!.last));
}

/** F-041 CA-3 (plan D-4): the secret of the «Mis pedidos» link, 256 random bits. */
export const newAccessToken = (): string => randomBytes(32).toString("base64url");

async function insertOrder(
  tx: Tx,
  draft: OrderPart,
  number: string,
  accessToken: string,
  termsVersion: string | null,
): Promise<number> {
  const a = draft.address;
  const { rows } = await tx.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, kind, email, locale, subtotal, discount, packaging_amount, shipping, total,
       credit, refunded, refund_status, currency, shipping_name, address_line1, address_line2,
       postal_code, city, state, country, phone, company, vat_id, shipping_zone,
       stripe_session_id, stripe_payment_intent_id, access_token, terms_version, updated_at, created_at)
    VALUES
      (${number}, ${draft.kind === "sale" ? "paid" : "reserved"}, ${draft.kind}, ${draft.email}, ${draft.locale}, ${draft.subtotal}, ${draft.discount},
       ${draft.packagingAmount}, ${draft.shipping}, ${draft.total}, ${draft.credit}, 0, 'none', 'CHF',
       ${draft.shippingName}, ${a.line1}, ${a.line2}, ${a.postalCode}, ${a.city}, ${a.state},
       ${a.country}, ${draft.phone}, ${draft.company}, ${draft.vatId}, ${draft.shippingZone},
       ${draft.sessionId}, ${draft.paymentIntentId}, ${accessToken}, ${termsVersion}, now(), now())
    RETURNING id`);
  return Number(rows[0]!.id);
}

/**
 * CA-4, CA-5: takes the stock of each line. Products go first, by variant id, so two payments
 * lock the lots in the same order and never deadlock; the packaging only leaves the shelf when a
 * product is being sent, or kept for a reservation (F-060). Each sale has its savepoint: a line without stock undoes nothing else.
 */
async function sellLines(
  payload: Payload,
  tx: Tx,
  draft: OrderPart,
  orderId: number,
): Promise<{ sold: boolean[]; productIds: number[] }> {
  const sold = draft.lines.map(() => false);
  const productIds = new Set<number>();
  const order = (kind: string) =>
    draft.lines
      .map((line, index) => ({ line, index }))
      .filter((entry) => entry.line.kind === kind)
      .sort(
        (x, y) =>
          x.line.variantId - y.line.variantId || Number(x.line.offer) - Number(y.line.offer),
      );
  const take = async ({ line, index }: ReturnType<typeof order>[number]) => {
    const result = await tx.transaction((savepoint) =>
      sell(
        payload,
        {
          variantId: line.variantId,
          quantity: line.quantity,
          refId: String(orderId),
          ...(line.offer ? { offer: true } : {}),
        },
        savepoint,
      ),
    );
    sold[index] = result.ok;
    if (result.ok) for (const id of result.productIds) productIds.add(id);
  };
  for (const entry of order("product")) await take(entry);
  if (draft.kind === "reservation" || sendsSomething(draft.lines, sold))
    for (const entry of order("packaging")) await take(entry);
  return { sold, productIds: [...productIds] };
}

interface LinePhoto {
  id: number;
  /** The email size's URL as stored: relative on disk, absolute on Blob. */
  url: string | null;
}

/**
 * Copies of the moment of the purchase: the SKU, the promotion's name and (F-041 CA-7, plan
 * D-10) the first photo of the product.
 */
async function lineCopies(tx: Tx, lines: readonly AllocatedLine[]) {
  const skus = new Map<number, string>();
  const promotions = new Map<number, string>();
  const photos = new Map<number, LinePhoto>();
  for (const line of lines) {
    if (!skus.has(line.variantId)) {
      const { rows } = await tx.execute<{ sku: string | null }>(
        sql`SELECT sku FROM variants WHERE id = ${line.variantId}`,
      );
      skus.set(line.variantId, rows[0]?.sku ?? "");
      if (line.kind === "product") {
        const photo = await tx.execute<{ id: number; url: string | null }>(sql`
          SELECT media.id, media.sizes_email_url AS url
          FROM variants
          JOIN products_gallery AS gallery ON gallery._parent_id = variants.product_id
          JOIN media ON media.id = gallery.image_id
          WHERE variants.id = ${line.variantId}
          ORDER BY gallery._order
          LIMIT 1`);
        const first = photo.rows[0];
        if (first) photos.set(line.variantId, { id: Number(first.id), url: first.url });
      }
    }
    if (line.promotionId !== null && !promotions.has(line.promotionId)) {
      const { rows } = await tx.execute<{ name: string | null }>(
        sql`SELECT name FROM promotions WHERE id = ${line.promotionId}`,
      );
      promotions.set(line.promotionId, rows[0]?.name ?? "");
    }
  }
  return { skus, promotions, photos };
}

/** Saves the lines; returns the photo of each variant, for the emails. */
async function insertLines(
  tx: Tx,
  orderId: number,
  lines: readonly AllocatedLine[],
): Promise<Map<number, LinePhoto>> {
  const { skus, promotions, photos } = await lineCopies(tx, lines);
  let position = 1;
  for (const line of lines) {
    const sku = skus.get(line.variantId) ?? "";
    await tx.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, refunded_quantity, variant_id, promotion_id, promotion_name, image_id,
         offer, reserved_until)
      VALUES
        (${position++}, ${orderId}, ${randomUUID()}, ${line.name || sku || "Packaging"}, ${sku},
         ${line.kind}, ${line.quantity}, ${line.unitPrice}, ${line.originalPrice}, ${line.status},
         ${line.refundedAmount}, ${line.status === "refunded" ? line.quantity : 0},
         ${line.variantId}, ${line.promotionId},
         ${line.promotionId === null ? null : (promotions.get(line.promotionId) ?? null)},
         ${photos.get(line.variantId)?.id ?? null}, ${line.offer},
         ${line.reservedUntil ? expiryTimestamp(line.reservedUntil) : null})`);
  }
  return photos;
}

function emailData(
  draft: OrderPart,
  allocation: Allocation,
  number: string,
  photos: ReadonlyMap<number, LinePhoto>,
  links: { myOrdersUrl: string; adminUrl: string },
  reserveUrls: ReadonlyMap<number, string>,
): OrderEmailData {
  const a = draft.address;
  const origin = siteOrigin();
  return {
    number,
    cancelled: allocation.status === "cancelled",
    reservation: draft.kind === "reservation",
    lines: allocation.lines
      .filter((line) => line.name)
      .map((line) => ({
        name: line.name,
        quantity: line.quantity,
        amount: line.unitPrice * line.quantity,
        refunded: line.status === "refunded",
        ...(line.status === "reserved" ? { reservedUntil: line.reservedUntil } : {}),
        ...(line.status === "refunded" && reserveUrls.has(line.variantId)
          ? { reserveUrl: reserveUrls.get(line.variantId) }
          : {}),
        image: emailImage({ sizes: { email: { url: photos.get(line.variantId)?.url } } }, origin),
      })),
    subtotal: draft.subtotal,
    discount: draft.discount,
    packaging: draft.packagingAmount,
    shipping: draft.shipping,
    total: draft.total,
    credit: draft.credit,
    refunded: allocation.refund,
    shippingName: draft.shippingName,
    address: [a.line1, a.line2, `${a.postalCode} ${a.city}`, a.state, a.country].filter(
      (line): line is string => Boolean(line),
    ),
    email: draft.email,
    ...links,
  };
}

/** CA-6: one confirmation to the customer and one notice to the shop, in the order's transaction. */
async function queueEmails(
  payload: Payload,
  tx: Tx,
  orderId: number,
  draft: OrderPart,
  data: OrderEmailData,
) {
  await enqueueEmail(
    payload,
    {
      key: `order-confirmation:${orderId}`,
      template: "order-confirmation",
      locale: draft.locale,
      to: draft.email,
      data: { ...data },
      orderId,
    },
    tx,
  );
  const settings = resolveSettings(await payload.findGlobal({ slug: "settings", depth: 0 }));
  const recipients = settings.alertEmails.length
    ? settings.alertEmails
    : settings.contactEmail
      ? [settings.contactEmail]
      : [];
  for (const to of recipients) {
    await enqueueEmail(
      payload,
      {
        key: `order-new-admin:${orderId}:${to}`,
        template: "order-new-admin",
        locale: "es",
        to,
        data: { ...data },
        orderId,
      },
      tx,
    );
  }
}

export interface PendingRefund {
  orderId: number;
  number: string;
  amount: number;
  paymentIntentId: string | null;
}

/**
 * The out-of-stock refund itself. The key is the same every time, so repeating it (Stripe's retry,
 * or F-043's «Repetir el reembolso») never gives the money twice. Throws when Stripe refuses.
 */
export async function shortageRefund(
  payload: Payload,
  stripe: StripeApi,
  refund: PendingRefund,
  by = "Stripe",
): Promise<void> {
  if (!refund.paymentIntentId) throw new Error("the session has no payment to refund");
  const done = await stripe.refund(
    {
      payment_intent: refund.paymentIntentId,
      amount: refund.amount,
      reason: "requested_by_customer",
      metadata: { order: refund.number, cause: "out_of_stock" },
    },
    siteKey(`order-${refund.orderId}-shortage`),
  );
  await payload.db.drizzle.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE orders SET refund_status = 'done', updated_at = now() WHERE id = ${refund.orderId}`);
    // F-043: listed with the order's refunds; already counted in `refunded` since the order began.
    await insertRefund(tx, refund.orderId, {
      stripeRefundId: done.id,
      amount: refund.amount,
      source: "shortage",
      by,
    });
  });
}

/**
 * CA-5, plan D-5: gives the money of the lines without stock back, after the commit. The
 * idempotency key makes a repeat harmless. A failure leaves the order as «reembolso pendiente»
 * and raises an alert; it never fails the webhook, because the order exists.
 */
async function refundShortage(payload: Payload, stripe: StripeApi, refund: PendingRefund) {
  try {
    await shortageRefund(payload, stripe, refund);
  } catch (error) {
    reportAlert("stripe-webhook", `Refund for order ${refund.number} failed`, {
      order: refund.number,
      amount: refund.amount,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * F-040 D-8: notes how the order was paid, after the commit. Only for the admin to read: a
 * failure leaves it empty and never fails the webhook.
 */
async function notePaymentMethod(
  payload: Payload,
  stripe: StripeApi,
  orderId: number,
  paymentIntentId: string | null,
) {
  if (!paymentIntentId || !stripe.paymentMethod) return;
  try {
    const method = await stripe.paymentMethod(paymentIntentId);
    if (!method) return;
    await payload.db.drizzle.execute(
      sql`UPDATE orders SET payment_method = ${method} WHERE id = ${orderId}`,
    );
  } catch (error) {
    console.warn(`[orders] payment method of order ${orderId} not read`, error);
  }
}

/** F-045 CA-10: what goes back to the card and what goes back as credit, card first. */
const shortageSplit = (refund: number, total: number, credit: number) =>
  splitRefund(refund, { money: total - credit, credit }, { money: 0, credit: 0 });

/** A refund that was cut short (the process died after the commit) is finished on Stripe's retry. */
async function finishPendingRefund(payload: Payload, stripe: StripeApi, sessionId: string) {
  const { rows } = await payload.db.drizzle.execute<{
    id: number;
    number: string;
    refunded: number;
    total: number;
    credit: number;
    stripe_payment_intent_id: string | null;
  }>(sql`
    SELECT id, number, refunded, total, credit, stripe_payment_intent_id FROM orders
    WHERE stripe_session_id = ${sessionId} AND refund_status = 'pending'`);
  for (const order of rows) {
    await refundShortage(payload, stripe, {
      orderId: Number(order.id),
      number: order.number,
      amount: shortageSplit(Number(order.refunded), Number(order.total), Number(order.credit))
        .money,
      paymentIntentId: order.stripe_payment_intent_id,
    });
  }
}

/** F-045 D-8: SEPA and other delayed methods take up to two weeks. */
const HOLD_PENDING_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * CA-2…CA-8: handles one verified Stripe event. Throws when the order could not be written, so
 * the endpoint answers 500 and Stripe retries; nothing is left half done.
 */
export async function handleStripeEvent(
  payload: Payload,
  event: CheckoutEvent,
  stripe: StripeApi = liveStripe(),
  now = new Date(),
): Promise<EventOutcome> {
  if (event.type === "charge.refunded") return chargeRefunded(payload, event, stripe, now);
  const ref = event.data.object;
  if (!isSessionRef(ref)) return { result: "ignored" };
  // One Stripe account may serve several environments: each only handles its own sessions.
  if (ref.metadata?.site !== siteOrigin()) return { result: "ignored" };
  // F-042 plan D-13: the payment of an edit's difference is not an order.
  if (ref.metadata?.kind === "orderEdit") {
    return editPaymentEvent(payload, event, ref, stripe, now);
  }
  const action = eventAction({ type: event.type, paymentStatus: ref.payment_status });
  if (action === "ignore") {
    // F-045 D-8: a delayed payment method keeps its credit held while the money is on its way.
    if (event.type === "checkout.session.completed" && ref.payment_status === "unpaid") {
      await extendHold(payload.db.drizzle, ref.id, new Date(now.getTime() + HOLD_PENDING_MS));
    }
    return { result: "ignored" };
  }
  if (action === "failed") {
    // Plan D-7: the order only exists once paid, so there is nothing to cancel. F-045 CA-5: the
    // credit it held is free again.
    const isNew = await payload.db.drizzle.transaction(async (tx) => {
      await releaseHold(tx, ref.id);
      return recordEvent(tx, event);
    });
    if (isNew) console.info(`[orders] delayed payment failed for session ${ref.id}`);
    return { result: isNew ? "payment-failed" : "duplicate" };
  }

  // What was really paid: Stripe is asked, the event's copy is not trusted for amounts.
  const session = await stripe.retrieveSession(ref.id);
  const built = orderDraft(
    { ...session, line_items: { data: await stripe.lineItems(ref.id), has_more: false } },
    siteOrigin(),
  );
  if (!built.ok) {
    reportAlert("stripe-webhook", `Paid session ${ref.id} cannot become an order`, {
      session: ref.id,
      reason: built.reason,
    });
    return { result: "refused", reason: built.reason };
  }
  const draft = built.draft;
  // F-053 D-4: the terms the customer was shown, kept with the order.
  const termsVersion = await currentTermsVersion(payload);

  const parts = splitReservations(draft);

  const done = await payload.db.drizzle.transaction(async (tx) => {
    // F-060 D-9: a lot arriving now either finds this reservation or leaves it its units.
    if (parts.some((part) => part.kind === "reservation")) await lockQueue(tx);
    // Two events of one session (completed and async_payment_succeeded) wait for each other.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${draft.sessionId}))`);
    if (!(await recordEvent(tx, event))) return null;
    const { rows: existing } = await tx.execute(
      sql`SELECT id FROM orders WHERE stripe_session_id = ${draft.sessionId}`,
    );
    if (existing.length > 0) return null;
    const placed: PlacedOrder[] = [];
    for (const part of parts) placed.push(await placeOrder(payload, tx, part, termsVersion, now));
    const [first, second] = placed;
    if (first && second) {
      await tx.execute(sql`
        UPDATE orders SET linked_order_id =
          CASE WHEN id = ${first.orderId} THEN ${second.orderId}::int ELSE ${first.orderId}::int END
        WHERE id IN (${first.orderId}, ${second.orderId})`);
    }
    return placed;
  });

  if (!done) {
    await finishPendingRefund(payload, stripe, draft.sessionId);
    return { result: "duplicate" };
  }
  for (const order of done) {
    for (const id of order.productIds) expireProductStock(id);
    await notePaymentMethod(payload, stripe, order.orderId, draft.paymentIntentId);
    if (order.creditTaken < order.credit) {
      reportAlert("stripe-webhook", `Order ${order.number} used less credit than it was given`, {
        order: order.number,
        credit: order.credit,
        taken: order.creditTaken,
      });
    }
    if (order.refundMoney > 0) {
      await refundShortage(payload, stripe, {
        orderId: order.orderId,
        number: order.number,
        amount: order.refundMoney,
        paymentIntentId: draft.paymentIntentId,
      });
    }
  }
  const [order, reservation] = done as [PlacedOrder, PlacedOrder?];
  return {
    result: "created",
    orderId: order.orderId,
    number: order.number,
    status: order.status,
    ...(reservation
      ? { reservation: { orderId: reservation.orderId, number: reservation.number } }
      : {}),
  };
}

interface PlacedOrder {
  orderId: number;
  number: string;
  status: Allocation["status"];
  productIds: number[];
  /** Rappen of store credit it was given, and what the balance really had. */
  credit: number;
  creditTaken: number;
  /** Rappen Stripe has to give back for what ran out. */
  refundMoney: number;
}

/**
 * CA-3…CA-6: writes one order of the payment inside the webhook's transaction: its number, its
 * stock, its credit, its history and its emails. F-060 CA-8: a reservation waits for the units
 * it did not get.
 */
async function placeOrder(
  payload: Payload,
  tx: Tx,
  draft: OrderPart,
  termsVersion: string | null,
  now: Date,
): Promise<PlacedOrder> {
  const number = await nextNumber(tx, now);
  const accessToken = newAccessToken();
  const orderId = await insertOrder(tx, draft, number, accessToken, termsVersion);
  const { sold, productIds } = await sellLines(payload, tx, draft, orderId);
  const allocation =
    draft.kind === "reservation" ? allocateReservation(draft, sold) : allocate(draft, sold);
  // F-045 CA-5: the credit is used in the order's transaction.
  const creditTaken =
    draft.credit > 0 && draft.creditEmail
      ? await consumeCredit(tx, {
          sessionId: draft.sessionId,
          email: draft.creditEmail,
          amount: draft.credit,
          orderId,
          at: now,
        })
      : 0;
  // F-045 CA-10: what ran out goes back to the card first; the rest, as credit, right now.
  const back = shortageSplit(allocation.refund, draft.total, draft.credit);
  if (back.credit > 0 && draft.creditEmail) {
    await addMovement(tx, {
      email: draft.creditEmail,
      amount: back.credit,
      reason: "purchaseReturn",
      orderId,
      author: "Sistema",
      at: now,
    });
  }
  await tx.execute(sql`
    UPDATE orders SET status = ${allocation.status}, refunded = ${allocation.refund},
      refund_status = ${back.money > 0 ? "pending" : allocation.refund > 0 ? "done" : "none"}
    WHERE id = ${orderId}`);
  const photos = await insertLines(tx, orderId, allocation.lines);
  // CA-5: what ran out can be reserved, if its product takes reservations.
  const reserveUrls = new Map<number, string>();
  for (const line of allocation.lines) {
    if (line.status !== "refunded" || line.kind !== "product") continue;
    const url = await reserveLink(payload, tx, line.variantId, draft.locale);
    if (url) reserveUrls.set(line.variantId, url);
  }
  // F-040 CA-3: the history starts with the payment, made by nobody in the panel.
  await recordHistory(tx, orderId, null, allocation.status, null, now);
  await queueEmails(
    payload,
    tx,
    orderId,
    draft,
    emailData(
      draft,
      allocation,
      number,
      photos,
      {
        myOrdersUrl: myOrdersUrl(siteOrigin(), draft.locale, accessToken),
        adminUrl: `${siteOrigin()}/admin/collections/orders/${orderId}`,
      },
      reserveUrls,
    ),
  );
  // F-060 D-8: with every unit already there, it is prepared at once.
  if (draft.kind === "reservation") await completeReservation(payload, tx, orderId, now);
  return {
    orderId,
    number,
    status: allocation.status,
    productIds,
    credit: draft.credit,
    creditTaken,
    refundMoney: back.money,
  };
}

export interface OrderRef {
  number: string;
  kind: OrderKind;
  status: OrderStatus;
  /** Rappen given back because stock ran out. */
  refunded: number;
}

/**
 * The confirmation page (F-032 CA-7): the orders of a session, once the webhook has created them,
 * the reservation last (F-060 CA-6).
 */
export async function ordersBySession(payload: Payload, sessionId: string): Promise<OrderRef[]> {
  const { rows } = await payload.db.drizzle.execute<{
    number: string;
    kind: OrderKind;
    status: OrderStatus;
    refunded: number;
  }>(sql`
    SELECT number, kind, status, refunded FROM orders
    WHERE stripe_session_id = ${sessionId} ORDER BY kind, id`);
  return rows.map(({ number, kind, status, refunded }) => ({
    number,
    kind,
    status,
    refunded: Number(refunded),
  }));
}

/** Stripe retries for three days at most: older event ids are of no use. Returns how many went. */
export async function purgeStripeEvents(payload: Payload, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const { rows } = await payload.db.drizzle.execute(sql`
    DELETE FROM stripe_events WHERE received_at < ${cutoff.toISOString()} RETURNING id`);
  return rows.length;
}
