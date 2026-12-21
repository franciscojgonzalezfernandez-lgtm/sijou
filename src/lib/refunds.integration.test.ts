import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PaidSession } from "@/domain/orders/orders";
import type { StripeRefund } from "@/domain/orders/refunds";
import config from "@/payload.config";

import { siteKey, siteOrigin } from "./checkout";
import { OrderError } from "./order-management";
import { handleStripeEvent, type CheckoutEvent, type StripeApi } from "./orders";
import { addMovement, creditBalance } from "./credit";
import { refundOrder, retryShortageRefund } from "./refunds";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("./observability", () => ({ reportAlert: vi.fn(), captureError: vi.fn() }));

/** F-043 against a real, migrated Postgres. Stripe is in memory: what it would answer. */
const url = process.env.DATABASE_URL;
const startedAt = Date.now();
const tag = `ref-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function stocked(quantity: number, price = 10): Promise<number> {
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n++}`, status: "draft" } as never,
    overrideAccess: true,
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-${n++}`, price, active: true },
    overrideAccess: true,
  });
  if (quantity > 0) {
    await receiveLot(payload, admin, { variantId: variant.id, code: `L${n++}`, quantity });
  }
  return variant.id;
}

async function stockOf(variantId: number): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ total: string | null }>(
    sql`SELECT sum(quantity_available) AS total FROM lots WHERE variant_id = ${variantId}`,
  );
  return Number(rows[0]?.total ?? 0);
}

interface Line {
  variant: number;
  unit: number;
  quantity: number;
  kind?: "product" | "packaging";
}

/** A Stripe that pays sessions, makes refunds once per key and lists them. */
function fakeStripe() {
  const sessions = new Map<string, { session: PaidSession; items: unknown[] }>();
  const made: (StripeRefund & { paymentIntent: string; key: string })[] = [];
  const state = { failRefunds: false, calls: 0 };
  const api: StripeApi = {
    retrieveSession: (id) => Promise.resolve(sessions.get(id)!.session),
    lineItems: (id) => Promise.resolve(sessions.get(id)!.items as never),
    refund: (params, key) => {
      state.calls += 1;
      if (state.failRefunds) return Promise.reject(new Error("Your card was declined"));
      const known = made.find((refund) => refund.key === key);
      if (known) return Promise.resolve({ id: known.id });
      const id = `re_${tag}_${n++}`;
      made.push({
        id,
        amount: params.amount,
        status: "succeeded",
        metadata: params.metadata,
        paymentIntent: params.payment_intent,
        key,
      });
      return Promise.resolve({ id });
    },
    refunds: (paymentIntent) =>
      Promise.resolve(made.filter((refund) => refund.paymentIntent === paymentIntent)),
  };
  return { api, sessions, made, state };
}

type Fake = ReturnType<typeof fakeStripe>;

/**
 * An order created the way the webhook creates it (F-033). With `credit`, part of it is paid
 * with that email's store credit, as F-045 phase 2 does: a coupon and the shipping as a line.
 */
async function order(stripe: Fake, lines: Line[], credit?: { amount: number; email: string }) {
  const id = `cs_test_${tag}_${n++}`;
  const shipping = 790;
  const total = lines.reduce((sum, line) => sum + line.unit * line.quantity, shipping);
  type Item = { amount_total: number; [key: string]: unknown };
  // F-045 D-9: the shipping becomes a line and the coupon takes the credit off the lines.
  const withCredit = (items: Item[]) => {
    if (!credit) return items;
    let left = credit.amount;
    return [
      ...items,
      {
        description: "Schweiz",
        quantity: 1,
        amount_total: shipping,
        price: { unit_amount: shipping, product: { metadata: { kind: "shipping" } } },
      },
    ].map((item) => {
      const off = Math.min(left, item.amount_total);
      left -= off;
      return { ...item, amount_discount: off, amount_total: item.amount_total - off };
    });
  };
  stripe.sessions.set(id, {
    session: {
      id,
      payment_status: "paid",
      payment_intent: `pi_${id}`,
      amount_total: total,
      currency: "chf",
      metadata: { cart: "c".repeat(32), site: siteOrigin(), locale: "es", zone: "Schweiz" },
      customer_details: { email: `${tag}@example.com`, name: "Ana Muster" },
      collected_information: {
        shipping_details: {
          name: "Ana Muster",
          address: { line1: "Bahnhofweg 9", postal_code: "3000", city: "Bern", country: "CH" },
        },
      },
      custom_fields: [],
      total_details: { amount_shipping: shipping },
    } as PaidSession,
    items: withCredit(
      lines.map((line) => ({
        description: `Line ${line.variant}`,
        quantity: line.quantity,
        amount_total: line.unit * line.quantity,
        price: {
          unit_amount: line.unit,
          product: {
            metadata: {
              kind: line.kind ?? "product",
              variant: String(line.variant),
              original: String(line.unit),
            },
          },
        },
      })),
    ),
  });
  if (credit) {
    const entry = stripe.sessions.get(id)!;
    entry.session.metadata = {
      ...entry.session.metadata,
      credit: String(credit.amount),
      credit_email: credit.email,
    };
    entry.session.total_details = { amount_shipping: 0 };
    entry.session.amount_total = total - credit.amount;
    if (entry.session.amount_total === 0) entry.session.payment_intent = null;
  }
  const event: CheckoutEvent = {
    id: `evt_${tag}_${n++}`,
    type: "checkout.session.completed",
    data: { object: { id, payment_status: "paid", metadata: { site: siteOrigin() } } },
  };
  const outcome = await handleStripeEvent(payload, event, stripe.api);
  if (outcome.result !== "created") throw new Error(`order not created: ${outcome.result}`);
  const { rows } = await payload.db.drizzle.execute<{ id: string }>(
    sql`SELECT id FROM orders_lines WHERE _parent_id = ${outcome.orderId} ORDER BY _order`,
  );
  return {
    id: outcome.orderId,
    paymentIntent: `pi_${id}`,
    sessionId: id,
    total,
    lineIds: rows.map((row) => row.id),
  };
}

async function orderRow(id: number) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
    sql`SELECT status, refunded, refund_status FROM orders WHERE id = ${id}`,
  );
  return rows[0];
}

async function refundsOf(id: number) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
    sql`SELECT stripe_refund_id, amount, shipping, lines, restocked, source, exchange_id,
               created_by
        FROM orders_refunds WHERE _parent_id = ${id} ORDER BY _order`,
  );
  return rows;
}

async function linesOf(id: number) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
    sql`SELECT status, refunded_quantity, refunded_amount FROM orders_lines
        WHERE _parent_id = ${id} ORDER BY _order`,
  );
  return rows.map((row) => [
    row.status,
    Number(row.refunded_quantity),
    Number(row.refunded_amount),
  ]);
}

async function refundEmails(id: number) {
  const { rows } = await payload.db.drizzle.execute<{ key: string; data: unknown }>(
    sql`SELECT idempotency_key AS key, data FROM emails
        WHERE template = 'refund' AND order_id = ${id} ORDER BY id`,
  );
  return rows;
}

const chargeRefunded = (paymentIntent: string): CheckoutEvent => ({
  id: `evt_${tag}_${n++}`,
  type: "charge.refunded",
  data: { object: { id: `ch_${n++}`, payment_intent: paymentIntent } },
});

async function refused(promise: Promise<unknown>): Promise<OrderError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OrderError);
  return error as OrderError;
}

describe.runIf(url)("refunds in Postgres (F-043)", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
  });

  afterAll(async () => {
    await payload.db.drizzle.execute(
      sql`DELETE FROM emails WHERE status = 'pending'
          AND template IN ('order-confirmation', 'order-new-admin', 'refund')
          AND created_at >= ${new Date(startedAt).toISOString()}`,
    );
    await payload.db.destroy?.();
  });

  it("CA-1…CA-5: a partial refund of one line, back to its lot, with its email", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const cream = await stocked(5);
    const placed = await order(stripe, [
      { variant: soap, unit: 800, quantity: 2 },
      { variant: cream, unit: 500, quantity: 1 },
    ]);
    expect(await stockOf(soap)).toBe(3);
    const requestId = randomUUID();
    const result = await refundOrder(
      payload,
      admin,
      placed.id,
      {
        requestId,
        lines: [{ lineId: placed.lineIds[0], quantity: 1, restock: true }],
        reason: "Llegó roto",
      },
      stripe.api,
    );
    expect(result).toMatchObject({ amount: 800, status: "paid" });
    expect(stripe.made).toHaveLength(1);
    expect(stripe.made[0]).toMatchObject({
      amount: 800,
      paymentIntent: placed.paymentIntent,
      key: `order-${placed.id}-refund-${requestId}`,
    });
    expect(await stockOf(soap)).toBe(4);
    const { rows: movements } = await payload.db.drizzle.execute<{ reason: string; delta: number }>(
      sql`SELECT reason, delta FROM stock_movements
          WHERE ref_type = 'order' AND ref_id = ${String(placed.id)} AND variant_id = ${soap}
          ORDER BY id`,
    );
    expect(movements.map((m) => [m.reason, Number(m.delta)])).toEqual([
      ["sale", -2],
      ["return", 1],
    ]);
    expect(await orderRow(placed.id)).toMatchObject({ status: "paid", refund_status: "none" });
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(800);
    expect(await linesOf(placed.id)).toEqual([
      ["allocated", 1, 800],
      ["allocated", 0, 0],
    ]);
    const [row] = await refundsOf(placed.id);
    expect(row).toMatchObject({
      stripe_refund_id: result.refundId,
      source: "panel",
      created_by: admin.email,
      lines: [{ lineId: placed.lineIds[0], quantity: 1, amount: 800 }],
      restocked: [{ lineId: placed.lineIds[0], lotId: null, quantity: 1 }],
    });
    const emails = await refundEmails(placed.id);
    expect(emails.map((email) => email.key)).toEqual([`refund:${result.refundId}`]);
    expect(emails[0]?.data).toMatchObject({
      amount: 800,
      whole: false,
      lines: [{ name: `Line ${soap}`, quantity: 1 }],
    });
  });

  it("CA-3: the same form sent twice is one refund", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    const form = { requestId: randomUUID(), lines: [{ lineId: placed.lineIds[0], quantity: 2 }] };
    const [first, second] = await Promise.all([
      refundOrder(payload, admin, placed.id, form, stripe.api),
      refundOrder(payload, admin, placed.id, form, stripe.api),
    ]);
    expect(second.refundId).toBe(first.refundId);
    expect(stripe.made).toHaveLength(1);
    expect(await refundsOf(placed.id)).toHaveLength(1);
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(1600);
  });

  it("CA-6: Stripe refuses, nothing is written and the error is shown", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    stripe.state.failRefunds = true;
    const error = await refused(
      refundOrder(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          lines: [{ lineId: placed.lineIds[0], quantity: 1, restock: true }],
        },
        stripe.api,
      ),
    );
    expect(error.status).toBe(502);
    expect(error.message).toMatch(/Stripe no ha hecho el reembolso: Your card was declined/);
    expect(await stockOf(soap)).toBe(3);
    expect(await refundsOf(placed.id)).toEqual([]);
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(0);
    expect(await refundEmails(placed.id)).toEqual([]);
  });

  it("CA-1, CA-4: refusals, then everything back makes the order «Reembolsado»", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    const tooMany = await refused(
      refundOrder(
        payload,
        admin,
        placed.id,
        { requestId: randomUUID(), lines: [{ lineId: placed.lineIds[0], quantity: 3 }] },
        stripe.api,
      ),
    );
    expect(tooMany.status).toBe(400);
    expect(stripe.state.calls).toBe(0);
    const tooMuch = await refused(
      refundOrder(payload, admin, placed.id, { requestId: randomUUID(), amount: "30" }, stripe.api),
    );
    expect(tooMuch.message).toMatch(/Como máximo quedan 23.90 CHF/);

    const result = await refundOrder(
      payload,
      admin,
      placed.id,
      {
        requestId: randomUUID(),
        lines: [{ lineId: placed.lineIds[0], quantity: 2 }],
        shipping: true,
      },
      stripe.api,
    );
    expect(result).toMatchObject({ amount: placed.total, status: "refunded" });
    expect(await linesOf(placed.id)).toEqual([["refunded", 2, 1600]]);
    const [row] = await refundsOf(placed.id);
    expect(Number(row?.shipping)).toBe(790);
    const { rows: history } = await payload.db.drizzle.execute<{ to: string; by: string }>(
      sql`SELECT "to", "by" FROM orders_history WHERE _parent_id = ${placed.id} ORDER BY _order`,
    );
    expect(history.at(-1)).toEqual({ to: "refunded", by: admin.email });
    expect((await refundEmails(placed.id))[0]?.data).toMatchObject({ whole: true });
    const after = await refused(
      refundOrder(payload, admin, placed.id, { requestId: randomUUID(), amount: "1" }, stripe.api),
    );
    expect(after.status).toBe(409);
  });

  it("CA-2, plan D-4: units go back to a lot the admin chose; a wrong lot is refused", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const other = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    const { lot } = await receiveLot(payload, admin, {
      variantId: soap,
      code: `NEW${n++}`,
      quantity: 1,
    });
    const { lot: foreign } = await receiveLot(payload, admin, {
      variantId: other,
      code: `X${n++}`,
      quantity: 1,
    });
    const wrong = await refused(
      refundOrder(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          lines: [{ lineId: placed.lineIds[0], quantity: 1, restock: true, lotId: foreign.id }],
        },
        stripe.api,
      ),
    );
    expect(wrong.message).toMatch(/no es de ese producto/);
    expect(stripe.state.calls).toBe(0);
    await refundOrder(
      payload,
      admin,
      placed.id,
      {
        requestId: randomUUID(),
        lines: [{ lineId: placed.lineIds[0], quantity: 1, restock: true, lotId: lot.id }],
      },
      stripe.api,
    );
    const { rows } = await payload.db.drizzle.execute<{ quantity_available: string }>(
      sql`SELECT quantity_available FROM lots WHERE id = ${lot.id}`,
    );
    expect(Number(rows[0]?.quantity_available)).toBe(2);
  });

  it("CA-7: a refund made in Stripe's dashboard reaches the order once; ours are not doubled", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    const ours = await refundOrder(
      payload,
      admin,
      placed.id,
      { requestId: randomUUID(), amount: "1.00" },
      stripe.api,
    );
    stripe.made.push({
      id: `re_dash_${tag}`,
      amount: 500,
      status: "succeeded",
      metadata: {},
      paymentIntent: placed.paymentIntent,
      key: "dashboard",
    });
    stripe.made.push({
      id: `re_failed_${tag}`,
      amount: 700,
      status: "failed",
      metadata: {},
      paymentIntent: placed.paymentIntent,
      key: "failed",
    });
    const first = await handleStripeEvent(
      payload,
      chargeRefunded(placed.paymentIntent),
      stripe.api,
    );
    expect(first).toEqual({ result: "refunds", recorded: 1 });
    const again = await handleStripeEvent(
      payload,
      chargeRefunded(placed.paymentIntent),
      stripe.api,
    );
    expect(again).toEqual({ result: "refunds", recorded: 0 });
    expect((await refundsOf(placed.id)).map((row) => [row.stripe_refund_id, row.source])).toEqual([
      [ours.refundId, "panel"],
      [`re_dash_${tag}`, "stripe"],
    ]);
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(600);
    expect((await refundEmails(placed.id)).map((email) => email.key)).toEqual([
      `refund:${ours.refundId}`,
      `refund:re_dash_${tag}`,
    ]);
    // A payment that is not an order of this shop.
    expect(await handleStripeEvent(payload, chargeRefunded("pi_elsewhere"), stripe.api)).toEqual({
      result: "ignored",
    });
  });

  it("F-033 note: a failed out-of-stock refund is repeated from the panel, with its own key", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const gone = await stocked(0);
    stripe.state.failRefunds = true;
    const placed = await order(stripe, [
      { variant: soap, unit: 800, quantity: 1 },
      { variant: gone, unit: 500, quantity: 1 },
    ]);
    expect(await orderRow(placed.id)).toMatchObject({ refund_status: "pending" });
    expect(await linesOf(placed.id)).toEqual([
      ["allocated", 0, 0],
      ["refunded", 1, 500],
    ]);
    stripe.state.failRefunds = false;
    expect(await retryShortageRefund(payload, admin, placed.id, stripe.api)).toEqual({
      refundStatus: "done",
    });
    expect(stripe.made).toMatchObject([
      { amount: 500, key: siteKey(`order-${placed.id}-shortage`) },
    ]);
    expect(await orderRow(placed.id)).toMatchObject({ refund_status: "done" });
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(500);
    expect((await refundsOf(placed.id)).map((row) => [row.source, row.created_by])).toEqual([
      ["shortage", admin.email],
    ]);
    const twice = await refused(retryShortageRefund(payload, admin, placed.id, stripe.api));
    expect(twice.status).toBe(409);
    // The webhook of that refund neither adds it again nor emails it.
    await handleStripeEvent(payload, chargeRefunded(placed.paymentIntent), stripe.api);
    expect(Number((await orderRow(placed.id))?.refunded)).toBe(500);
    expect(await refundEmails(placed.id)).toEqual([]);
    // The panel only offers what is left: the soap and the shipping.
    const over = await refused(
      refundOrder(payload, admin, placed.id, { requestId: randomUUID(), amount: "16" }, stripe.api),
    );
    expect(over.message).toMatch(/Como máximo quedan 15.90 CHF/);
  });

  it("plan D-8: a received withdrawal is refunded once", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }]);
    const exchangeId = randomUUID();
    await payload.db.drizzle.execute(sql`
      INSERT INTO orders_exchanges
        (_order, _parent_id, id, kind, status, lines, refund_due, created_at)
      VALUES (1, ${placed.id}, ${exchangeId}, 'withdrawal', 'received',
        ${JSON.stringify([{ lineId: placed.lineIds[0], quantity: 1, outcome: "restocked" }])}::jsonb,
        800, now())`);
    const form = {
      lines: [{ lineId: placed.lineIds[0], quantity: 1 }],
      amount: "8.00",
      exchangeId,
    };
    await refundOrder(payload, admin, placed.id, { ...form, requestId: randomUUID() }, stripe.api);
    expect((await refundsOf(placed.id)).map((row) => [row.source, row.exchange_id])).toEqual([
      ["withdrawal", exchangeId],
    ]);
    const twice = await refused(
      refundOrder(payload, admin, placed.id, { ...form, requestId: randomUUID() }, stripe.api),
    );
    expect(twice.status).toBe(409);
    const unknown = await refused(
      refundOrder(
        payload,
        admin,
        placed.id,
        { ...form, requestId: randomUUID(), exchangeId: "nope" },
        stripe.api,
      ),
    );
    expect(unknown.message).toMatch(/no existe/);
  });
  describe("F-045 D-14…D-16: an order paid partly with store credit", () => {
    const customer = () => `${tag}-${n++}@credit.example`;
    const give = (email: string, amount: number) =>
      payload.db.drizzle.transaction((tx) =>
        addMovement(tx, { email, amount, reason: "manual", comment: "test", author: "test" }),
      );
    const creditRefundsOf = async (id: number) =>
      (
        await payload.db.drizzle.execute<{ amount: string | number; author: string }>(
          sql`SELECT amount, author FROM credit_movements
              WHERE order_id = ${id} AND reason = 'purchaseReturn' ORDER BY id`,
        )
      ).rows.map((row) => [Number(row.amount), row.author]);
    const refundRows = async (id: number) =>
      (
        await payload.db.drizzle.execute<{ id: string; amount: string; credit: string }>(
          sql`SELECT stripe_refund_id AS id, amount, credit FROM orders_refunds
              WHERE _parent_id = ${id} ORDER BY _order`,
        )
      ).rows.map((row) => [
        row.id.startsWith("credit-") ? "credit" : "stripe",
        Number(row.amount),
        Number(row.credit),
      ]);

    it("the card gets back at most what Stripe charged; the rest goes back as credit", async () => {
      const stripe = fakeStripe();
      const email = customer();
      await give(email, 2000);
      const soap = await stocked(5);
      // 2 × 8 + 7.90 shipping = 23.90, of which 20 with credit: Stripe charged 3.90.
      const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }], {
        amount: 2000,
        email,
      });
      expect(await creditBalance(payload, email)).toBe(0);

      const first = await refundOrder(
        payload,
        admin,
        placed.id,
        { requestId: randomUUID(), lines: [{ lineId: placed.lineIds[0], quantity: 1 }] },
        stripe.api,
      );
      expect(first.amount).toBe(800);
      expect(stripe.made.map((refund) => refund.amount)).toEqual([390]);
      expect(await creditRefundsOf(placed.id)).toEqual([[410, admin.email]]);
      expect(await creditBalance(payload, email)).toBe(410);

      // The rest is all credit: no new Stripe refund.
      const rest = await refundOrder(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          lines: [{ lineId: placed.lineIds[0], quantity: 1 }],
          shipping: true,
        },
        stripe.api,
      );
      expect(rest.status).toBe("refunded");
      expect(stripe.made).toHaveLength(1);
      expect(await creditBalance(payload, email)).toBe(2000);
      expect(await refundRows(placed.id)).toEqual([
        ["stripe", 800, 410],
        ["credit", 1590, 1590],
      ]);
      expect(Number((await orderRow(placed.id))?.refunded)).toBe(placed.total);
      const emails = await refundEmails(placed.id);
      expect(emails.map((email) => (email.data as { credit: number }).credit)).toEqual([410, 1590]);
    });

    it("CA-11 (D-17): a withdrawal gives back money as money and credit as credit", async () => {
      const stripe = fakeStripe();
      const email = customer();
      await give(email, 2000);
      const soap = await stocked(5);
      // 23.90, of which 20 with credit: Stripe charged 3.90.
      const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 2 }], {
        amount: 2000,
        email,
      });
      const exchangeId = randomUUID();
      await payload.db.drizzle.execute(sql`
        INSERT INTO orders_exchanges
          (_order, _parent_id, id, kind, status, lines, refund_due, created_at)
        VALUES (1, ${placed.id}, ${exchangeId}, 'withdrawal', 'received',
          ${JSON.stringify([{ lineId: placed.lineIds[0], quantity: 1, outcome: "restocked" }])}::jsonb,
          800, now())`);
      await refundOrder(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          lines: [{ lineId: placed.lineIds[0], quantity: 1 }],
          amount: "8.00",
          exchangeId,
        },
        stripe.api,
      );
      // Stripe gives back only the 3.90 it charged; the other 4.10 was credit and goes back as credit.
      expect(stripe.made.map((refund) => refund.amount)).toEqual([390]);
      expect(await creditBalance(payload, email)).toBe(410);
      expect(await refundRows(placed.id)).toEqual([["stripe", 800, 410]]);
    });

    it("an order paid all with credit has no Stripe payment and is still refunded, as credit", async () => {
      const stripe = fakeStripe();
      const email = customer();
      await give(email, 5000);
      const soap = await stocked(5);
      const placed = await order(stripe, [{ variant: soap, unit: 800, quantity: 1 }], {
        amount: 1590,
        email,
      });
      expect(await creditBalance(payload, email)).toBe(5000 - 1590);
      const requestId = randomUUID();
      const form = { requestId, amount: "10" };
      const done = await refundOrder(payload, admin, placed.id, form, stripe.api);
      expect(done).toMatchObject({ refundId: `credit-${requestId}`, amount: 1000 });
      expect(stripe.state.calls).toBe(0);
      expect(await creditBalance(payload, email)).toBe(5000 - 590);
      // The same form again is the same refund.
      expect(await refundOrder(payload, admin, placed.id, form, stripe.api)).toEqual(done);
      expect(await creditBalance(payload, email)).toBe(5000 - 590);
    });

    it("D-16: a pending out-of-stock refund repeated from the panel asks Stripe only for the money part", async () => {
      const stripe = fakeStripe();
      const email = customer();
      await give(email, 2000);
      const soap = await stocked(5);
      const gone = await stocked(0);
      stripe.state.failRefunds = true;
      // 8 + 15 + 7.90 = 30.90, 20 with credit: Stripe charged 10.90.
      const placed = await order(
        stripe,
        [
          { variant: soap, unit: 800, quantity: 1 },
          { variant: gone, unit: 1500, quantity: 1 },
        ],
        { amount: 2000, email },
      );
      expect(await orderRow(placed.id)).toMatchObject({ refund_status: "pending" });
      stripe.state.failRefunds = false;
      await retryShortageRefund(payload, admin, placed.id, stripe.api);
      // 15 out of stock: 10.90 to the card, 4.10 back as credit in the order's transaction.
      expect(stripe.made.map((refund) => refund.amount)).toEqual([1090]);
      expect(await creditBalance(payload, email)).toBe(410);
    });
  });
});
