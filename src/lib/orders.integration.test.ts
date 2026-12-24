import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PaidSession } from "@/domain/orders/orders";
import config from "@/payload.config";

import { siteKey, siteOrigin } from "./checkout";
import { currentTermsVersion } from "./pages";
import {
  handleStripeEvent,
  ordersBySession,
  purgeStripeEvents,
  type CheckoutEvent,
  type StripeApi,
} from "./orders";
import { addMovement, creditBalance, holdCredit } from "./credit";
import { addDays } from "@/domain/stock/move";
import { zurichToday } from "@/domain/stock/lots";

import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
const alerts = vi.hoisted(() => ({ reportAlert: vi.fn() }));
vi.mock("./observability", () => ({ reportAlert: alerts.reportAlert, captureError: vi.fn() }));

/** F-033 against a real, migrated Postgres. Stripe is in memory: what it would answer. */
const url = process.env.DATABASE_URL;
const startedAt = Date.now();
const tag = `ord-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function product(data: Record<string, unknown> = {}): Promise<number> {
  const doc = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n++}`, status: "draft", ...data } as never,
    overrideAccess: true,
  });
  return doc.id;
}

async function variant(productId: number, price = 10): Promise<{ id: number; sku: string }> {
  const doc = await payload.create({
    collection: "variants",
    data: { product: productId, sku: `${tag}-${n++}`, price, active: true },
    overrideAccess: true,
  });
  // The collection normalises the SKU: the order copies what is saved.
  return { id: doc.id, sku: doc.sku };
}

async function stocked(quantity: number): Promise<{ id: number; sku: string }> {
  const created = await variant(await product());
  if (quantity > 0) {
    await receiveLot(payload, admin, { variantId: created.id, code: "L0", quantity });
  }
  return created;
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
  original?: number;
  /** F-014 D-13. */
  pool?: "offer";
}

/** A paid session as F-032 creates it and Stripe returns it. */
function paid(lines: Line[], over: Partial<PaidSession> = {}) {
  const id = `cs_test_${tag}_${n++}`;
  const shipping = 790;
  const total = lines.reduce((sum, line) => sum + line.unit * line.quantity, shipping);
  const session: PaidSession & { payment_status: string } = {
    id,
    payment_status: "paid",
    payment_intent: `pi_${id}`,
    amount_total: total,
    currency: "chf",
    metadata: { cart: "c".repeat(32), site: siteOrigin(), locale: "de", zone: "Schweiz" },
    customer_details: { email: `${tag}@example.com`, name: "Ana Muster" },
    collected_information: {
      shipping_details: {
        name: "Ana Muster",
        address: { line1: "Bahnhofweg 9", postal_code: "3000", city: "Bern", country: "CH" },
      },
    },
    custom_fields: [],
    total_details: { amount_shipping: shipping },
    ...over,
  };
  const items = lines.map((line) => ({
    description: `Line ${line.variant}`,
    quantity: line.quantity,
    amount_total: line.unit * line.quantity,
    price: {
      unit_amount: line.unit,
      product: {
        metadata: {
          kind: line.kind ?? "product",
          variant: String(line.variant),
          original: String(line.original ?? line.unit),
          ...(line.pool ? { pool: line.pool } : {}),
        },
      },
    },
  }));
  return { session, items, total };
}

type Paid = Omit<ReturnType<typeof paid>, "items"> & {
  items: NonNullable<PaidSession["line_items"]>["data"];
};

function stripeFor(...sessions: Paid[]) {
  const refunds: { amount: number; payment_intent: string; key: string }[] = [];
  const state = { failRefunds: false, failMethod: false };
  const api: StripeApi = {
    retrieveSession: (id) => {
      const found = sessions.find((entry) => entry.session.id === id);
      return found ? Promise.resolve(found.session) : Promise.reject(new Error("No such session"));
    },
    lineItems: (id) =>
      Promise.resolve(sessions.find((entry) => entry.session.id === id)?.items ?? []),
    paymentMethod: () =>
      state.failMethod ? Promise.reject(new Error("Stripe is down")) : Promise.resolve("twint"),
    refund: (params, key) => {
      if (state.failRefunds) return Promise.reject(new Error("Stripe is down"));
      // Stripe answers the same refund for a repeated idempotency key.
      if (!refunds.some((refund) => refund.key === key)) {
        refunds.push({ amount: params.amount, payment_intent: params.payment_intent, key });
      }
      return Promise.resolve({ id: `re_${key}` });
    },
  };
  return { api, refunds, state };
}

/**
 * F-045 D-9: the same session paid partly with credit, as F-032 creates it then: the shipping is
 * a line and the one-use coupon is spread over the lines.
 */
function withCredit(entry: Paid, credit: number, email: string): Paid {
  const shipping = entry.session.total_details?.amount_shipping ?? 0;
  const items = [
    ...entry.items,
    {
      description: "Schweiz",
      quantity: 1,
      amount_total: shipping,
      price: { unit_amount: shipping, product: { metadata: { kind: "shipping" } } },
    },
  ];
  let left = credit;
  const discounted = items.map((item) => {
    const amount = item.amount_total ?? 0;
    const off = Math.min(left, amount);
    left -= off;
    return { ...item, amount_discount: off, amount_total: amount - off };
  });
  entry.session.metadata = {
    ...entry.session.metadata,
    credit: String(credit),
    credit_email: email,
  };
  entry.session.total_details = { amount_shipping: 0 };
  entry.session.amount_total = entry.total - credit;
  if (entry.session.amount_total === 0) entry.session.payment_intent = null;
  return { ...entry, items: discounted };
}

const eventOf = (entry: Paid, type = "checkout.session.completed"): CheckoutEvent => ({
  id: `evt_${tag}_${n++}`,
  type,
  data: {
    object: {
      id: entry.session.id,
      payment_status: entry.session.payment_status,
      metadata: entry.session.metadata,
    },
  },
});

async function orderRow(sessionId: string) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
    sql`SELECT * FROM orders WHERE stripe_session_id = ${sessionId}`,
  );
  return rows[0] ?? null;
}

async function linesOf(orderId: unknown) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
    sql`SELECT * FROM orders_lines WHERE _parent_id = ${Number(orderId)} ORDER BY _order`,
  );
  return rows;
}

async function emailsOf(orderId: unknown) {
  const { rows } = await payload.db.drizzle.execute<{
    template: string;
    to: string;
    locale: string;
  }>(
    sql`SELECT template, "to", locale FROM emails
        WHERE idempotency_key LIKE ${`order-%:${Number(orderId)}%`} ORDER BY id`,
  );
  return rows;
}

describe.runIf(url)("orders from Stripe events in Postgres (F-033)", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
    await payload.updateGlobal({
      slug: "settings",
      data: { contactEmail: "shop@example.com" },
      overrideAccess: true,
    });
  });

  afterAll(async () => {
    // The emails these orders queued would be picked up by the next run's outbox tests.
    await payload.db.drizzle.execute(
      sql`DELETE FROM emails WHERE template IN ('order-confirmation', 'order-new-admin')
          AND status = 'pending' AND created_at >= ${new Date(startedAt).toISOString()}`,
    );
    await payload.db.destroy?.();
  });

  beforeEach(() => alerts.reportAlert.mockClear());

  it("CA-3, CA-4, CA-6: a paid session becomes an order with lines, stock movements and emails", async () => {
    const soap = await stocked(5);
    const cream = await stocked(2);
    const box = await stocked(3);
    const entry = paid([
      { variant: soap.id, unit: 800, quantity: 2, original: 1000 },
      { variant: cream.id, unit: 500, quantity: 1 },
      { variant: box.id, unit: 300, quantity: 1, kind: "packaging" },
    ]);
    const stripe = stripeFor(entry);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripe.api);
    expect(outcome).toMatchObject({ result: "created", status: "paid" });

    const order = await orderRow(entry.session.id);
    expect(order).toMatchObject({
      status: "paid",
      email: `${tag}@example.com`,
      locale: "de",
      currency: "CHF",
      shipping_name: "Ana Muster",
      address_line1: "Bahnhofweg 9",
      postal_code: "3000",
      city: "Bern",
      country: "CH",
      shipping_zone: "Schweiz",
      refund_status: "none",
      stripe_payment_intent_id: `pi_${entry.session.id}`,
    });
    expect(String(order?.number)).toMatch(/^SJ-\d{4}-\d{6}$/);
    expect(Number(order?.subtotal)).toBe(2500);
    expect(Number(order?.discount)).toBe(400);
    expect(Number(order?.packaging_amount)).toBe(300);
    expect(Number(order?.shipping)).toBe(790);
    expect(Number(order?.total)).toBe(entry.total);
    expect(Number(order?.refunded)).toBe(0);

    const lines = await linesOf(order?.id);
    expect(lines.map((line) => [line.sku, line.kind, Number(line.quantity), line.status])).toEqual([
      [soap.sku, "product", 2, "allocated"],
      [cream.sku, "product", 1, "allocated"],
      [box.sku, "packaging", 1, "allocated"],
    ]);
    expect(Number(lines[0]?.unit_price)).toBe(800);
    expect(Number(lines[0]?.original_price)).toBe(1000);

    expect(await stockOf(soap.id)).toBe(3);
    expect(await stockOf(cream.id)).toBe(1);
    expect(await stockOf(box.id)).toBe(2);
    const { rows: movements } = await payload.db.drizzle.execute<{ delta: number; reason: string }>(
      sql`SELECT delta, reason FROM stock_movements
          WHERE ref_type = 'order' AND ref_id = ${String(order?.id)} ORDER BY id`,
    );
    expect(movements.map((m) => [Number(m.delta), m.reason])).toEqual([
      [-2, "sale"],
      [-1, "sale"],
      [-1, "sale"],
    ]);

    expect(await emailsOf(order?.id)).toEqual([
      { template: "order-confirmation", to: `${tag}@example.com`, locale: "de" },
      { template: "order-new-admin", to: "shop@example.com", locale: "es" },
    ]);
    expect(stripe.refunds).toEqual([]);
    // F-053 CA-4: the order keeps the terms in force when it was paid (none = empty).
    expect(order?.terms_version ?? null).toBe(await currentTermsVersion(payload));
    expect(await ordersBySession(payload, entry.session.id)).toEqual([
      { number: order?.number, kind: "sale", status: "paid", refunded: 0 },
    ]);
    expect(await ordersBySession(payload, "cs_test_unknown")).toEqual([]);
  });

  it("CA-2: the same event twice creates one order and takes the stock once", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }]);
    const stripe = stripeFor(entry);
    const event = eventOf(entry);
    expect((await handleStripeEvent(payload, event, stripe.api)).result).toBe("created");
    expect((await handleStripeEvent(payload, event, stripe.api)).result).toBe("duplicate");
    expect(await stockOf(soap.id)).toBe(4);
    const order = await orderRow(entry.session.id);
    expect(await emailsOf(order?.id)).toHaveLength(2);
  });

  it("plan D-2: completed and async_payment_succeeded of one session are one order, even at once", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }]);
    const stripe = stripeFor(entry);
    const results = await Promise.all([
      handleStripeEvent(payload, eventOf(entry), stripe.api),
      handleStripeEvent(
        payload,
        eventOf(entry, "checkout.session.async_payment_succeeded"),
        stripe.api,
      ),
    ]);
    expect(results.map((r) => r.result).sort()).toEqual(["created", "duplicate"]);
    expect(await stockOf(soap.id)).toBe(4);
  });

  it("CA-4: a pack takes its components", async () => {
    const a = await stocked(4);
    const b = await stocked(4);
    const packProduct = await product({
      kind: "pack",
      components: [
        { variant: a.id, quantity: 2 },
        { variant: b.id, quantity: 1 },
      ],
    });
    const pack = await variant(packProduct, 45);
    const entry = paid([{ variant: pack.id, unit: 4500, quantity: 1 }]);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripeFor(entry).api);
    expect(outcome.result).toBe("created");
    expect(await stockOf(a.id)).toBe(2);
    expect(await stockOf(b.id)).toBe(3);
  });

  it("CA-5: two payments at once for the last unit: one order keeps it, the other is refunded", async () => {
    const last = await stocked(1);
    const other = await stocked(5);
    const first = paid([
      { variant: last.id, unit: 800, quantity: 1 },
      { variant: other.id, unit: 500, quantity: 1 },
    ]);
    const second = paid([
      { variant: other.id, unit: 500, quantity: 1 },
      { variant: last.id, unit: 800, quantity: 1 },
    ]);
    const stripe = stripeFor(first, second);
    const outcomes = await Promise.all([
      handleStripeEvent(payload, eventOf(first), stripe.api),
      handleStripeEvent(payload, eventOf(second), stripe.api),
    ]);
    expect(outcomes.map((o) => o.result)).toEqual(["created", "created"]);
    expect(await stockOf(last.id)).toBe(0);
    expect(await stockOf(other.id)).toBe(3);

    const orders = [await orderRow(first.session.id), await orderRow(second.session.id)];
    const refunded = orders.filter((order) => Number(order?.refunded) > 0);
    expect(refunded).toHaveLength(1);
    const short = refunded[0]!;
    expect(short).toMatchObject({ status: "paid", refund_status: "done" });
    expect(Number(short.refunded)).toBe(800);
    const lines = await linesOf(short.id);
    expect(
      lines.map((line) => [line.sku, line.status, Number(line.refunded_amount)]).sort(),
    ).toEqual(
      [
        [last.sku, "refunded", 800],
        [other.sku, "allocated", 0],
      ].sort(),
    );
    expect(stripe.refunds).toEqual([
      {
        amount: 800,
        payment_intent: short.stripe_payment_intent_id,
        key: siteKey(`order-${String(short.id)}-shortage`),
      },
    ]);
  });

  it("CA-5, plan D-3: with no stock at all the order is cancelled, all is refunded and the packaging stays", async () => {
    const gone = await stocked(0);
    const box = await stocked(3);
    const entry = paid([
      { variant: gone.id, unit: 800, quantity: 1 },
      { variant: box.id, unit: 300, quantity: 1, kind: "packaging" },
    ]);
    const stripe = stripeFor(entry);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripe.api);
    expect(outcome).toMatchObject({ result: "created", status: "cancelled" });
    const order = await orderRow(entry.session.id);
    expect(order).toMatchObject({ status: "cancelled", refund_status: "done" });
    expect(Number(order?.refunded)).toBe(entry.total);
    expect(await stockOf(box.id)).toBe(3);
    expect(stripe.refunds[0]?.amount).toBe(entry.total);
    expect((await emailsOf(order?.id))[0]?.template).toBe("order-confirmation");
  });

  it("plan D-5: a refund Stripe refuses leaves the order pending with an alert, and the retry finishes it", async () => {
    const gone = await stocked(0);
    const kept = await stocked(2);
    const entry = paid([
      { variant: gone.id, unit: 800, quantity: 1 },
      { variant: kept.id, unit: 500, quantity: 1 },
    ]);
    const stripe = stripeFor(entry);
    stripe.state.failRefunds = true;
    const event = eventOf(entry);
    expect((await handleStripeEvent(payload, event, stripe.api)).result).toBe("created");
    expect(await orderRow(entry.session.id)).toMatchObject({ refund_status: "pending" });
    expect(alerts.reportAlert).toHaveBeenCalledWith(
      "stripe-webhook",
      expect.stringContaining("Refund"),
      expect.anything(),
    );

    stripe.state.failRefunds = false;
    expect((await handleStripeEvent(payload, event, stripe.api)).result).toBe("duplicate");
    expect(await orderRow(entry.session.id)).toMatchObject({ refund_status: "done" });
    expect(stripe.refunds).toHaveLength(1);
  });

  it("CA-8: a failure writes nothing (no event, no order, no number, no stock), so the retry works", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }], {
      customer_details: { email: "not-an-address" },
    });
    const stripe = stripeFor(entry);
    const event = eventOf(entry);
    const counter = async () => {
      const { rows } = await payload.db.drizzle.execute<{ total: string | null }>(
        sql`SELECT sum(last) AS total FROM order_counters`,
      );
      return Number(rows[0]?.total ?? 0);
    };
    const before = await counter();
    await expect(handleStripeEvent(payload, event, stripe.api)).rejects.toThrow();
    expect(await orderRow(entry.session.id)).toBeNull();
    expect(await stockOf(soap.id)).toBe(5);
    expect(await counter()).toBe(before);

    entry.session.customer_details = { email: `${tag}@example.com` };
    expect((await handleStripeEvent(payload, event, stripe.api)).result).toBe("created");
    expect(await stockOf(soap.id)).toBe(4);
    expect(await counter()).toBe(before + 1);
  });

  it("CA-3, CA-7: an unpaid completed session, a failed delayed payment and other events create nothing", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }]);
    entry.session.payment_status = "unpaid";
    const stripe = stripeFor(entry);
    expect((await handleStripeEvent(payload, eventOf(entry), stripe.api)).result).toBe("ignored");
    const failed = eventOf(entry, "checkout.session.async_payment_failed");
    expect((await handleStripeEvent(payload, failed, stripe.api)).result).toBe("payment-failed");
    expect((await handleStripeEvent(payload, failed, stripe.api)).result).toBe("duplicate");
    expect(
      (await handleStripeEvent(payload, eventOf(entry, "payment_intent.succeeded"), stripe.api))
        .result,
    ).toBe("ignored");
    expect(
      (
        await handleStripeEvent(
          payload,
          { id: "evt_x", type: "checkout.session.completed", data: { object: { id: 5 } } },
          stripe.api,
        )
      ).result,
    ).toBe("ignored");
    expect(await orderRow(entry.session.id)).toBeNull();
    expect(await stockOf(soap.id)).toBe(5);
  });

  describe("F-045 phase 2: store credit", () => {
    let k = 0;
    const customer = () => `${tag}-credit-${k++}@example.test`;
    const give = (email: string, amount: number) =>
      payload.db.drizzle.transaction((tx) =>
        addMovement(tx, { email, amount, reason: "manual", comment: "test", author: "test" }),
      );
    const hold = (sessionId: string, email: string, amount: number) =>
      holdCredit(payload, {
        sessionId,
        email,
        amount,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      });
    const movementsOf = async (email: string) =>
      (
        await payload.db.drizzle.execute<{ amount: number; reason: string; order_id: number }>(
          sql`SELECT amount, reason, order_id FROM credit_movements WHERE email = ${email}
              ORDER BY id`,
        )
      ).rows.map((row) => [Number(row.amount), row.reason, row.order_id && Number(row.order_id)]);
    const holdOf = async (sessionId: string) =>
      (
        await payload.db.drizzle.execute<{ expires_at: Date }>(
          sql`SELECT expires_at FROM credit_holds WHERE session_id = ${sessionId}`,
        )
      ).rows[0] ?? null;

    it("CA-5: the order uses the credit in its own transaction and the hold goes", async () => {
      const email = customer();
      await give(email, 1500);
      const soap = await stocked(5);
      const entry = withCredit(paid([{ variant: soap.id, unit: 800, quantity: 2 }]), 1000, email);
      await hold(entry.session.id, email, 1000);
      const stripe = stripeFor(entry);
      expect((await handleStripeEvent(payload, eventOf(entry), stripe.api)).result).toBe("created");
      const order = await orderRow(entry.session.id);
      expect(Number(order?.total)).toBe(1600 + 790);
      expect(Number(order?.credit)).toBe(1000);
      expect(Number(order?.shipping)).toBe(790);
      expect(await movementsOf(email)).toEqual([
        [1500, "manual", null],
        [-1000, "purchase", Number(order?.id)],
      ]);
      expect(await creditBalance(payload, email)).toBe(500);
      expect(await holdOf(entry.session.id)).toBeNull();
      // The same event again uses nothing more.
      expect((await handleStripeEvent(payload, eventOf(entry), stripe.api)).result).toBe(
        "duplicate",
      );
      expect(await creditBalance(payload, email)).toBe(500);
    });

    it("CA-7, CA-10: a free order with nothing in stock gives the credit back, not money", async () => {
      const email = customer();
      const gone = await stocked(0);
      const entry = paid([{ variant: gone.id, unit: 800, quantity: 1 }]);
      await give(email, entry.total);
      const free = withCredit(entry, entry.total, email);
      await hold(free.session.id, email, free.total);
      const stripe = stripeFor(free);
      const outcome = await handleStripeEvent(payload, eventOf(free), stripe.api);
      expect(outcome).toMatchObject({ result: "created", status: "cancelled" });
      expect(await orderRow(free.session.id)).toMatchObject({ refund_status: "done" });
      expect(stripe.refunds).toEqual([]);
      expect(await creditBalance(payload, email)).toBe(entry.total);
      expect((await movementsOf(email)).map(([, reason]) => reason)).toEqual([
        "manual",
        "purchase",
        "purchaseReturn",
      ]);
    });

    it("CA-10: what ran out goes back to the card first, the rest as credit", async () => {
      const email = customer();
      await give(email, 1500);
      const gone = await stocked(0);
      const kept = await stocked(2);
      // 800 + 500 + 790 shipping = 2090; 1500 with credit, 590 by card.
      const entry = withCredit(
        paid([
          { variant: gone.id, unit: 800, quantity: 1 },
          { variant: kept.id, unit: 500, quantity: 1 },
        ]),
        1500,
        email,
      );
      await hold(entry.session.id, email, 1500);
      const stripe = stripeFor(entry);
      await handleStripeEvent(payload, eventOf(entry), stripe.api);
      expect(stripe.refunds.map((refund) => refund.amount)).toEqual([590]);
      expect(await creditBalance(payload, email)).toBe(800 - 590);
      const order = await orderRow(entry.session.id);
      expect(order).toMatchObject({ status: "paid", refund_status: "done" });
      expect(Number(order?.refunded)).toBe(800);
    });

    it("D-8: a delayed payment keeps the hold; a failed one frees it and uses nothing", async () => {
      const email = customer();
      await give(email, 1000);
      const soap = await stocked(5);
      const entry = withCredit(paid([{ variant: soap.id, unit: 800, quantity: 1 }]), 1000, email);
      entry.session.payment_status = "unpaid";
      await hold(entry.session.id, email, 1000);
      const stripe = stripeFor(entry);
      expect((await handleStripeEvent(payload, eventOf(entry), stripe.api)).result).toBe("ignored");
      const extended = await holdOf(entry.session.id);
      expect(new Date(extended!.expires_at).getTime()).toBeGreaterThan(
        Date.now() + 13 * 24 * 60 * 60_000,
      );
      const failed = eventOf(entry, "checkout.session.async_payment_failed");
      expect((await handleStripeEvent(payload, failed, stripe.api)).result).toBe("payment-failed");
      expect(await holdOf(entry.session.id)).toBeNull();
      expect(await creditBalance(payload, email)).toBe(1000);
    });

    it("D-3: credit spent meanwhile is never taken below 0; the shop is alerted", async () => {
      const email = customer();
      await give(email, 300);
      const soap = await stocked(5);
      const entry = withCredit(paid([{ variant: soap.id, unit: 800, quantity: 1 }]), 500, email);
      const stripe = stripeFor(entry);
      expect((await handleStripeEvent(payload, eventOf(entry), stripe.api)).result).toBe("created");
      expect(await creditBalance(payload, email)).toBe(0);
      expect(alerts.reportAlert).toHaveBeenCalledWith(
        "stripe-webhook",
        expect.stringContaining("less credit"),
        expect.objectContaining({ credit: 500, taken: 300 }),
      );
    });
  });

  it("ignores a session of another environment on the same Stripe account", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }]);
    entry.session.metadata = { ...entry.session.metadata, site: "https://other.example" };
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripeFor(entry).api);
    expect(outcome.result).toBe("ignored");
    expect(await orderRow(entry.session.id)).toBeNull();
  });

  it("refuses with an alert a paid session whose lines do not name their variants", async () => {
    const soap = await stocked(5);
    const entry = paid([{ variant: soap.id, unit: 800, quantity: 1 }]);
    entry.session.amount_total = 1;
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripeFor(entry).api);
    expect(outcome).toMatchObject({ result: "refused" });
    expect(alerts.reportAlert).toHaveBeenCalled();
    expect(await stockOf(soap.id)).toBe(5);
  });

  it("deletes event ids older than 90 days", async () => {
    await payload.db.drizzle.execute(sql`
      INSERT INTO stripe_events (id, type, received_at)
      VALUES (${`evt_old_${tag}`}, 'x', now() - interval '91 days'),
             (${`evt_new_${tag}`}, 'x', now() - interval '89 days')`);
    expect(await purgeStripeEvents(payload)).toBeGreaterThanOrEqual(1);
    const { rows } = await payload.db.drizzle.execute<{ id: string }>(
      sql`SELECT id FROM stripe_events WHERE id IN (${`evt_old_${tag}`}, ${`evt_new_${tag}`})`,
    );
    expect(rows.map((row) => row.id)).toEqual([`evt_new_${tag}`]);
  });

  it("F-040 CA-3, D-8: the order starts its history and notes how it was paid, when Stripe says", async () => {
    const soap = await stocked(3);
    const first = paid([{ variant: soap.id, unit: 1000, quantity: 1 }]);
    const stripe = stripeFor(first);
    const created = await handleStripeEvent(payload, eventOf(first), stripe.api);
    if (created.result !== "created") throw new Error(created.result);
    const doc = await payload.findByID({ collection: "orders", id: created.orderId, depth: 0 });
    expect(doc.paymentMethod).toBe("twint");
    expect(doc.history).toMatchObject([{ from: null, to: "paid", by: null }]);

    // Stripe not answering about the method never loses the order.
    const second = paid([{ variant: soap.id, unit: 1000, quantity: 1 }]);
    const down = stripeFor(second);
    down.state.failMethod = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const other = await handleStripeEvent(payload, eventOf(second), down.api);
    warn.mockRestore();
    if (other.result !== "created") throw new Error(other.result);
    const bare = await payload.findByID({ collection: "orders", id: other.orderId, depth: 0 });
    expect(bare.paymentMethod ?? null).toBeNull();
    expect(bare.status).toBe("paid");
  });
  it("F-041 CA-3, CA-6, CA-7: the order gets its secret link, each line its photo and each email its order", async () => {
    const withPhoto = await stocked(2);
    const plain = await stocked(2);
    // The product's gallery: two photos, the first one with the email size.
    const { rows: media } = await payload.db.drizzle.execute<{ id: number }>(sql`
      INSERT INTO media (filename, url, sizes_email_url, updated_at, created_at)
      VALUES
        (${`${tag}-first.webp`}, '/api/media/file/first.webp', '/api/media/file/first-192x192.jpg',
         now(), now()),
        (${`${tag}-second.webp`}, '/api/media/file/second.webp',
         '/api/media/file/second-192x192.jpg', now(), now())
      RETURNING id`);
    const [firstPhoto, secondPhoto] = media.map((row) => Number(row.id));
    await payload.db.drizzle.execute(sql`
      INSERT INTO products_gallery (_order, _parent_id, id, image_id)
      SELECT position, variants.product_id, ${tag} || '-' || position, image
      FROM variants,
           (VALUES (1, ${firstPhoto}::int), (2, ${secondPhoto}::int)) AS photo(position, image)
      WHERE variants.id = ${withPhoto.id}`);

    const entry = paid([
      { variant: withPhoto.id, unit: 1000, quantity: 1 },
      { variant: plain.id, unit: 500, quantity: 1 },
    ]);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripeFor(entry).api);
    if (outcome.result !== "created") throw new Error(outcome.result);

    const order = await orderRow(entry.session.id);
    const token = String(order?.access_token);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const lines = await linesOf(order?.id);
    expect(lines.map((line) => line.image_id)).toEqual([firstPhoto, null]);

    const { rows: emails } = await payload.db.drizzle.execute<{
      template: string;
      order_id: number;
      data: {
        myOrdersUrl?: string;
        adminUrl?: string;
        lines?: { image?: string | null }[];
      };
    }>(sql`SELECT template, order_id, data FROM emails WHERE order_id = ${outcome.orderId}
           ORDER BY id`);
    expect(emails.map((email) => email.template)).toEqual([
      "order-confirmation",
      "order-new-admin",
    ]);
    const data = emails[0]!.data;
    expect(data.myOrdersUrl).toBe(`${siteOrigin()}/de/meine-bestellungen/${token}`);
    expect(data.adminUrl).toBe(`${siteOrigin()}/admin/collections/orders/${outcome.orderId}`);
    expect(data.lines?.map((line) => line.image)).toEqual([
      `${siteOrigin()}/api/media/file/first-192x192.jpg`,
      null,
    ]);

    // The secret never leaves through the orders API, not even for an admin.
    const doc = await payload.findByID({
      collection: "orders",
      id: outcome.orderId,
      depth: 0,
      overrideAccess: false,
      user: { ...admin, collection: "users" },
    });
    expect((doc as unknown as Record<string, unknown>).accessToken).toBeUndefined();

    // Two orders never share a secret.
    const again = paid([{ variant: plain.id, unit: 500, quantity: 1 }]);
    await handleStripeEvent(payload, eventOf(again), stripeFor(again).api);
    expect(String((await orderRow(again.session.id))?.access_token)).not.toBe(token);

    await payload.db.drizzle.execute(
      sql`DELETE FROM products_gallery WHERE image_id IN (${firstPhoto}, ${secondPhoto})`,
    );
    await payload.db.drizzle.execute(
      sql`DELETE FROM media WHERE id IN (${firstPhoto}, ${secondPhoto})`,
    );
  });
  it("F-014 D-13: an offer line takes only the lots on offer and the order line says so", async () => {
    const item = await stocked(5);
    const near = await receiveLot(payload, admin, {
      variantId: item.id,
      code: "OF",
      quantity: 2,
      expiresAt: addDays(zurichToday(), 3),
    });
    expect(near.onOffer).toBe(true);
    const entry = paid([
      { variant: item.id, unit: 700, quantity: 2, original: 1000, pool: "offer" },
      { variant: item.id, unit: 1000, quantity: 1 },
    ]);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripeFor(entry).api);
    expect(outcome).toMatchObject({ result: "created", status: "paid" });
    const { rows } = await payload.db.drizzle.execute<{ id: number; quantity_available: number }>(
      sql`SELECT id, quantity_available FROM lots WHERE variant_id = ${item.id} ORDER BY id`,
    );
    expect(rows.map((row) => Number(row.quantity_available))).toEqual([4, 0]);
    const order = await orderRow(entry.session.id);
    const lines = await payload.db.drizzle.execute<{ offer: boolean; quantity: number }>(
      sql`SELECT offer, quantity FROM orders_lines WHERE _parent_id = ${order?.id} ORDER BY _order`,
    );
    expect(lines.rows.map((row) => [row.offer, Number(row.quantity)])).toEqual([
      [true, 2],
      [false, 1],
    ]);
  });

  it("F-014 D-13: without units on offer the offer line is refunded, never served from normal stock", async () => {
    const item = await stocked(5);
    const entry = paid([
      { variant: item.id, unit: 700, quantity: 1, original: 1000, pool: "offer" },
    ]);
    const stripe = stripeFor(entry);
    const outcome = await handleStripeEvent(payload, eventOf(entry), stripe.api);
    expect(outcome).toMatchObject({ result: "created", status: "cancelled" });
    expect(await stockOf(item.id)).toBe(5);
    expect(stripe.refunds[0]?.amount).toBe(entry.total);
  });
});
