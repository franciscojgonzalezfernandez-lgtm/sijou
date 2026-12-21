import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PaidSession } from "@/domain/orders/orders";
import type { StripeRefund } from "@/domain/orders/refunds";
import { payUrl } from "@/domain/orders/lifecycle-emails";
import { quoteShipping } from "@/domain/shipping/shipping";
import config from "@/payload.config";

import { siteKey, siteOrigin } from "./checkout";
import { addMovement, creditBalance } from "./credit";
import { applyEdit, previewEdit } from "./order-edits";
import { addShipment, OrderError } from "./order-management";
import { closePayment, openPaymentSession, revertExpiredPayments } from "./order-payments";
import { paymentBlocks } from "./payment-blocks";
import { handleStripeEvent, type CheckoutEvent, type StripeApi } from "./orders";
import { refundOrder } from "./refunds";
import { readShippingRules } from "./shipping";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("./observability", () => ({ reportAlert: vi.fn(), captureError: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
  headers: () => Promise.resolve(new Headers()),
}));

/** F-042 against a real, migrated Postgres. Stripe is in memory: what it would answer. */
const url = process.env.DATABASE_URL;
const startedAt = Date.now();
const tag = `edit-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
const email = `${tag}@example.com`;
let payload: Payload;
let n = 0;
const published: number[] = [];

/** A variant with `quantity` in stock; `sellable` publishes its product, so edits can add it. */
async function stocked(quantity: number, price = 10, sellable = false) {
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n}`, slug: `${tag}-${n++}`, status: "draft" } as never,
    overrideAccess: true,
  });
  const sku = `${tag}-${n++}`.toUpperCase();
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku, price, active: true },
    overrideAccess: true,
  });
  if (quantity > 0) {
    await receiveLot(payload, admin, { variantId: variant.id, code: `L${n++}`, quantity });
  }
  if (sellable) {
    await payload.update({
      collection: "products",
      id: product.id,
      data: { status: "published" } as never,
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });
    published.push(product.id);
  }
  return { id: variant.id, sku };
}

async function stockOf(variantId: number): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ total: string | null }>(
    sql`SELECT sum(quantity_available) AS total FROM lots WHERE variant_id = ${variantId}`,
  );
  return Number(rows[0]?.total ?? 0);
}

function fakeStripe() {
  const sessions = new Map<string, { session: PaidSession; items: unknown[] }>();
  const made: (StripeRefund & { paymentIntent: string; key: string })[] = [];
  const api: StripeApi = {
    retrieveSession: (id) => Promise.resolve(sessions.get(id)!.session),
    lineItems: (id) => Promise.resolve(sessions.get(id)!.items as never),
    refund: (params, key) => {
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
  return { api, sessions, made };
}

type Fake = ReturnType<typeof fakeStripe>;
const SHIPPING = 790;
const BERN = {
  shippingName: "Ana Muster",
  addressLine1: "Bahnhofweg 9",
  postalCode: "3000",
  city: "Bern",
  country: "CH",
};
/** A customer of their own, whose balance no other test touches. */
const someone = () => `${tag}-${n++}@example.com`;

/** An order created the way the webhook creates it (F-033), shipped to Bern. */
async function order(
  stripe: Fake,
  lines: { variant: number; unit: number; quantity: number }[],
  buyer = email,
) {
  const id = `cs_test_${tag}_${n++}`;
  const total = lines.reduce((sum, line) => sum + line.unit * line.quantity, SHIPPING);
  stripe.sessions.set(id, {
    session: {
      id,
      payment_status: "paid",
      payment_intent: `pi_${id}`,
      amount_total: total,
      currency: "chf",
      metadata: { cart: "c".repeat(32), site: siteOrigin(), locale: "es", zone: "Schweiz" },
      customer_details: { email: buyer, name: "Ana Muster" },
      collected_information: {
        shipping_details: {
          name: "Ana Muster",
          address: { line1: "Bahnhofweg 9", postal_code: "3000", city: "Bern", country: "CH" },
        },
      },
      custom_fields: [],
      total_details: { amount_shipping: SHIPPING },
    } as PaidSession,
    items: lines.map((line) => ({
      description: `Line ${line.variant}`,
      quantity: line.quantity,
      amount_total: line.unit * line.quantity,
      price: {
        unit_amount: line.unit,
        product: {
          metadata: { kind: "product", variant: String(line.variant), original: String(line.unit) },
        },
      },
    })),
  });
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
    total,
    lineIds: rows.map((row) => row.id),
  };
}

/** What shipping to Switzerland costs for `paid` Rappen of products, by today's rules. */
async function shippingFor(paid: number): Promise<number> {
  const quote = quoteShipping("CH", paid, await readShippingRules(payload));
  if (quote.kind !== "quote") throw new Error("Switzerland is not shipped to");
  return quote.charged;
}

async function totals(id: number) {
  const { rows } = await payload.db.drizzle.execute<Record<string, string | number>>(
    sql`SELECT subtotal, shipping, total, refunded, city FROM orders WHERE id = ${id}`,
  );
  const row = rows[0]!;
  return {
    subtotal: Number(row.subtotal),
    shipping: Number(row.shipping),
    total: Number(row.total),
    refunded: Number(row.refunded),
    city: row.city,
  };
}

async function linesOf(id: number) {
  const { rows } = await payload.db.drizzle.execute<{ variant_id: number; quantity: number }>(
    sql`SELECT variant_id, quantity FROM orders_lines WHERE _parent_id = ${id} ORDER BY _order`,
  );
  return rows.map((row) => [Number(row.variant_id), Number(row.quantity)]);
}

async function movementsOf(id: number) {
  const { rows } = await payload.db.drizzle.execute<{
    variant_id: number;
    reason: string;
    delta: number;
  }>(sql`
    SELECT variant_id, reason, delta FROM stock_movements
    WHERE ref_type = 'order' AND ref_id = ${String(id)} ORDER BY id`);
  return rows.map((row) => [Number(row.variant_id), row.reason, Number(row.delta)]);
}

async function count(table: "orders_edits" | "audit_log" | "emails", id: number) {
  const query =
    table === "orders_edits"
      ? sql`SELECT count(*) AS n FROM orders_edits WHERE _parent_id = ${id}`
      : table === "audit_log"
        ? sql`SELECT count(*) AS n FROM audit_log WHERE entity = 'orders' AND entity_id = ${String(id)}`
        : sql`SELECT count(*) AS n FROM emails WHERE template = 'order-edited' AND order_id = ${id}`;
  const { rows } = await payload.db.drizzle.execute<{ n: string }>(query);
  return Number(rows[0]?.n ?? 0);
}

async function paymentOf(orderId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    id: number;
    status: string;
    amount: string;
    token: string;
  }>(sql`SELECT id, status, amount, token FROM order_payments WHERE order_id = ${orderId}`);
  const row = rows[0];
  return row && { ...row, id: Number(row.id), amount: Number(row.amount) };
}

async function lastEditEmail(orderId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    sensitive: boolean;
    data: Record<string, unknown>;
  }>(sql`
    SELECT sensitive, data FROM emails WHERE template = 'order-edited' AND order_id = ${orderId}
    ORDER BY id DESC LIMIT 1`);
  return rows[0]!;
}

/** The paid session of a payment link, as Stripe would send it (plan D-13). */
function paymentEvent(
  stripe: Fake,
  paymentId: number,
  amount: number,
  session = "1",
): CheckoutEvent {
  const id = `cs_test_${tag}_pay_${paymentId}_${session}`;
  const metadata = { kind: "orderEdit", payment: String(paymentId), site: siteOrigin() };
  stripe.sessions.set(id, {
    session: {
      id,
      payment_status: "paid",
      payment_intent: `pi_${id}`,
      amount_total: amount,
      currency: "chf",
      metadata,
    } as PaidSession,
    items: [],
  });
  return {
    id: `evt_${tag}_pay_${paymentId}_${session}`,
    type: "checkout.session.completed",
    data: { object: { id, payment_status: "paid", metadata } },
  };
}

type Sessions = NonNullable<Parameters<typeof revertExpiredPayments>[2]>;
const sessionsDouble = (): Sessions => ({ retrieve: () => Promise.reject(new Error("unused")) });

async function refused(promise: Promise<unknown>): Promise<OrderError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OrderError);
  return error as OrderError;
}

const saveShipping = (data: Record<string, unknown>) =>
  payload.updateGlobal({
    slug: "shipping",
    data,
    depth: 0,
    overrideAccess: true,
    user: admin,
  });

describe.runIf(url)("order edits in Postgres (F-042)", () => {
  /** The shipping rules saved before this file ran; `null` on a fresh database. */
  let original: Record<string, unknown> | null;

  beforeAll(async () => {
    payload = await getPayload({ config });
    const { rows } = await payload.db.drizzle.execute(sql`SELECT id FROM shipping LIMIT 1`);
    original = rows.length
      ? ((await payload.findGlobal({ slug: "shipping", depth: 0 })) as never)
      : null;
    // Plan D-3: edits quote the shipping again, so Switzerland has to be in a zone.
    await saveShipping({
      zones: [{ name: "Schweiz", countries: ["CH"], rate: 7.9, freeShippingThreshold: 100 }],
      freeShippingThreshold: null,
      blockedCountries: [],
    });
  });

  afterAll(async () => {
    // Back to draft: a published product with a name in one language only breaks other pages.
    for (const id of published) {
      await payload.update({
        collection: "products",
        id,
        data: { status: "draft" } as never,
        overrideAccess: true,
        context: { skipPublishCheck: true },
      });
    }
    // A single row shared with the demo: put back what was there.
    if (original) {
      const { id: _id, createdAt: _c, updatedAt: _u, globalType: _g, ...rest } = original;
      await payload.db.updateGlobal({ slug: "shipping", data: rest });
    } else {
      await payload.db.drizzle.execute(sql`DELETE FROM shipping`);
    }
    await payload.db.drizzle.execute(
      sql`DELETE FROM emails WHERE status = 'pending'
          AND template IN ('order-confirmation', 'order-new-admin', 'order-edited', 'refund')
          AND created_at >= ${new Date(startedAt).toISOString()}`,
    );
    await payload.db.destroy?.();
  });

  it("CA-3, CA-5, CA-6: removing a unit puts it back, credits the difference and records it", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const cream = await stocked(5);
    const placed = await order(stripe, [
      { variant: soap.id, unit: 800, quantity: 2 },
      { variant: cream.id, unit: 3000, quantity: 1 },
    ]);
    const before = await creditBalance(payload, email);
    const form = {
      requestId: randomUUID(),
      remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
      address: {
        shippingName: "Ana Muster",
        addressLine1: "Marktgasse 1",
        postalCode: "3011",
        city: "Bern",
        country: "CH",
      },
    };

    const preview = await previewEdit(payload, placed.id, form);
    const shipping = await shippingFor(800 + 3000);
    expect(preview.plan).toMatchObject({ totalAfter: 3800 + shipping });
    expect(preview.settlement).toEqual({
      kind: "refund",
      card: 0,
      credit: placed.total - 3800 - shipping,
    });
    expect(await count("orders_edits", placed.id)).toBe(0);

    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      {
        ...form,
        expectedDifference: preview.plan.difference,
      },
      stripe.api,
    );
    expect(result).toMatchObject({ settlement: "credit", total: 3800 + shipping });
    expect(await stockOf(soap.id)).toBe(4);
    expect(await linesOf(placed.id)).toEqual([
      [soap.id, 1],
      [cream.id, 1],
    ]);
    expect(await totals(placed.id)).toMatchObject({
      subtotal: 3800,
      shipping,
      total: 3800 + shipping,
      refunded: 0,
      city: "Bern",
    });
    expect(await creditBalance(payload, email)).toBe(before - preview.plan.difference);
    expect(stripe.made).toHaveLength(0);
    expect(await count("orders_edits", placed.id)).toBe(1);
    expect(await count("audit_log", placed.id)).toBe(1);
    expect(await count("emails", placed.id)).toBe(1);

    // The same form twice is the same edit.
    await applyEdit(payload, admin, placed.id, form, stripe.api);
    expect(await count("orders_edits", placed.id)).toBe(1);
    expect(await stockOf(soap.id)).toBe(4);
    expect(await creditBalance(payload, email)).toBe(before - preview.plan.difference);
  });

  it("CA-3: substituting a line returns one product and sells the other, FEFO", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const keep = await stocked(5);
    const tea = await stocked(4, 5, true);
    const placed = await order(stripe, [
      { variant: soap.id, unit: 1500, quantity: 1 },
      { variant: keep.id, unit: 3000, quantity: 1 },
    ]);
    await applyEdit(
      payload,
      admin,
      placed.id,
      {
        requestId: randomUUID(),
        remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
        add: [{ sku: tea.sku.toLowerCase(), quantity: 2 }],
      },
      stripe.api,
    );
    expect(await stockOf(soap.id)).toBe(5);
    expect(await stockOf(tea.id)).toBe(2);
    expect(await linesOf(placed.id)).toEqual([
      [keep.id, 1],
      [tea.id, 2],
    ]);
    expect(await movementsOf(placed.id)).toEqual([
      [soap.id, "sale", -1],
      [keep.id, "sale", -1],
      [soap.id, "return", 1],
      [tea.id, "sale", -2],
    ]);
  });

  it("refuses adding a product without stock and changes nothing", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const scarce = await stocked(1, 5, true);
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 2 }]);
    const error = await refused(
      applyEdit(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
          add: [{ sku: scarce.sku, quantity: 2 }],
        },
        stripe.api,
      ),
    );
    expect(error.status).toBe(409);
    expect(error.errors[0]?.path).toBe("add");
    expect(await stockOf(soap.id)).toBe(3);
    expect(await stockOf(scarce.id)).toBe(1);
    expect(await linesOf(placed.id)).toEqual([[soap.id, 2]]);
    expect(await count("orders_edits", placed.id)).toBe(0);
  });

  it("CA-4, D-10, D-11, D-13: a dearer edit takes the credit first and asks for the rest", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5, 30);
    const tea = await stocked(4, 5, true);
    const buyer = someone();
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 1 }], buyer);
    await payload.db.drizzle.transaction((tx) =>
      addMovement(tx, { email: buyer, amount: 1000, reason: "manual", author: "test" }),
    );

    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      { requestId: randomUUID(), add: [{ sku: tea.sku, quantity: 4 }], expectedDifference: 2000 },
      stripe.api,
    );
    expect(result).toMatchObject({ difference: 2000, settlement: "payment" });
    expect(result.payment?.amount).toBe(1000);
    expect(await creditBalance(payload, buyer)).toBe(0);
    expect(await stockOf(tea.id)).toBe(0);
    const payment = (await paymentOf(placed.id))!;
    expect(payment).toMatchObject({ status: "pending", amount: 1000 });
    const mail = await lastEditEmail(placed.id);
    expect(mail.sensitive).toBe(true);
    expect(mail.data.payUrl).toBe(payUrl(siteOrigin(), "es", payment.token));

    // D-11: nothing else happens to the order until it is paid.
    const blocked = /pago pendiente de una edición/;
    const shipping = await refused(
      addShipment(payload, admin, placed.id, { carrier: "Post", lineIds: placed.lineIds }),
    );
    expect(shipping.message).toMatch(blocked);
    const refund = await refused(
      refundOrder(
        payload,
        admin,
        placed.id,
        { requestId: randomUUID(), lines: [], shipping: true, amount: "1" },
        stripe.api,
      ),
    );
    expect(refund.message).toMatch(blocked);
    const again = await refused(
      applyEdit(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          toCard: false,
          remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
        },
        stripe.api,
      ),
    );
    expect(again.message).toMatch(blocked);

    // D-13: the webhook marks it paid, once.
    const event = paymentEvent(stripe, payment.id, Number(payment.amount));
    expect(await handleStripeEvent(payload, event, stripe.api)).toEqual({
      result: "edit-paid",
      paymentId: payment.id,
    });
    expect(await handleStripeEvent(payload, event, stripe.api)).toEqual({ result: "duplicate" });
    expect((await paymentOf(placed.id))?.status).toBe("paid");
    expect(await paymentBlocks(payload.db.drizzle, placed.id)).toBe(false);
  });

  it("D-10: credit that covers the whole difference leaves nothing to pay", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5, 30);
    const tea = await stocked(4, 5, true);
    const buyer = someone();
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 1 }], buyer);
    await payload.db.drizzle.transaction((tx) =>
      addMovement(tx, { email: buyer, amount: 5000, reason: "manual", author: "test" }),
    );
    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      { requestId: randomUUID(), add: [{ sku: tea.sku, quantity: 1 }] },
      stripe.api,
    );
    expect(result).toMatchObject({ difference: 500, settlement: "paidWithCredit" });
    expect(result.payment).toBeUndefined();
    expect(await creditBalance(payload, buyer)).toBe(4500);
    expect(await paymentOf(placed.id)).toBeUndefined();
  });

  it("D-14: after 7 days an unpaid edit is undone, stock, lines, address and credit; paying late refunds", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5, 30);
    const cream = await stocked(6, 20, true);
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 2 }], someone());
    const shipped = await totals(placed.id);
    const lines = await linesOf(placed.id);
    const now = new Date();
    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      {
        requestId: randomUUID(),
        address: { ...BERN, city: "Thun", postalCode: "3600" },
        remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
        add: [{ sku: cream.sku, quantity: 3 }],
      },
      stripe.api,
      now,
    );
    expect(result.settlement).toBe("payment");
    expect(await stockOf(soap.id)).toBe(4);
    expect(await stockOf(cream.id)).toBe(3);
    const payment = (await paymentOf(placed.id))!;

    // Not yet: the link lasts 7 days.
    expect(
      await revertExpiredPayments(
        payload,
        new Date(now.getTime() + 6 * 86_400_000),
        sessionsDouble(),
      ),
    ).toEqual({ reverted: 0, stuck: 0 });
    const expire = vi.fn(() => Promise.resolve({}));
    const later = new Date(now.getTime() + 7 * 86_400_000 + 60_000);
    expect(await revertExpiredPayments(payload, later, { ...sessionsDouble(), expire })).toEqual({
      reverted: 1,
      stuck: 0,
    });
    expect(await totals(placed.id)).toEqual(shipped);
    expect(await linesOf(placed.id)).toEqual(lines);
    expect(await stockOf(soap.id)).toBe(3);
    expect(await stockOf(cream.id)).toBe(6);
    expect((await paymentOf(placed.id))?.status).toBe("expired");
    expect(await paymentBlocks(payload.db.drizzle, placed.id)).toBe(false);
    const { rows } = await payload.db.drizzle.execute<{ n: string }>(
      sql`SELECT count(*) AS n FROM emails WHERE template = 'order-payment-expired' AND order_id = ${placed.id}`,
    );
    expect(Number(rows[0]?.n)).toBe(1);

    // D-13: a payment that arrives after the revert goes back whole.
    const outcome = await handleStripeEvent(
      payload,
      paymentEvent(stripe, payment.id, Number(payment.amount)),
      stripe.api,
    );
    expect(outcome).toEqual({ result: "refused", reason: "late" });
    expect(stripe.made.at(-1)).toMatchObject({ amount: Number(payment.amount) });
  });

  it("D-14: an edit whose removed units were sold meanwhile is not undone; the panel closes it", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(1, 30);
    const cheap = await stocked(5, 10);
    const cream = await stocked(6, 20, true);
    const placed = await order(
      stripe,
      [
        { variant: soap.id, unit: 3000, quantity: 1 },
        { variant: cheap.id, unit: 1000, quantity: 1 },
      ],
      someone(),
    );
    const now = new Date();
    await applyEdit(
      payload,
      admin,
      placed.id,
      {
        requestId: randomUUID(),
        remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
        add: [{ sku: cream.sku, quantity: 3 }],
      },
      stripe.api,
      now,
    );
    const edited = await linesOf(placed.id);
    // The soap that came back is sold to someone else.
    await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 1 }], someone());
    const later = new Date(now.getTime() + 8 * 86_400_000);
    expect(await revertExpiredPayments(payload, later, sessionsDouble())).toEqual({
      reverted: 0,
      stuck: 1,
    });
    expect(await linesOf(placed.id)).toEqual(edited);
    const payment = (await paymentOf(placed.id))!;
    expect(payment.status).toBe("stuck");
    expect(await paymentBlocks(payload.db.drizzle, placed.id)).toBe(true);

    expect(await closePayment(payload, admin, placed.id, payment.id)).toEqual({ ok: true });
    expect((await paymentOf(placed.id))?.status).toBe("closed");
    expect(await paymentBlocks(payload.db.drizzle, placed.id)).toBe(false);
    expect((await closePayment(payload, admin, placed.id, payment.id)).ok).toBe(false);
  });

  /** An order with an edit that left CHF 10 to pay by link. */
  async function pendingEdit(stripe: Fake, now = new Date()) {
    const soap = await stocked(5, 30);
    const tea = await stocked(4, 5, true);
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 1 }], someone());
    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      { requestId: randomUUID(), add: [{ sku: tea.sku, quantity: 2 }] },
      stripe.api,
      now,
    );
    expect(result.settlement).toBe("payment");
    return { placed, payment: (await paymentOf(placed.id))! };
  }

  it("F-070 CA-3: a second paid session of the same link is refunded, once", async () => {
    const stripe = fakeStripe();
    const { placed, payment } = await pendingEdit(stripe);
    const first = paymentEvent(stripe, payment.id, payment.amount);
    expect(await handleStripeEvent(payload, first, stripe.api)).toMatchObject({
      result: "edit-paid",
    });
    const second = paymentEvent(stripe, payment.id, payment.amount, "2");
    const secondSession = `cs_test_${tag}_pay_${payment.id}_2`;
    const refunds = stripe.made.length;
    expect(await handleStripeEvent(payload, second, stripe.api)).toEqual({
      result: "refused",
      reason: "twice",
    });
    expect(stripe.made).toHaveLength(refunds + 1);
    expect(stripe.made.at(-1)).toMatchObject({
      amount: payment.amount,
      paymentIntent: `pi_${secondSession}`,
      key: siteKey(`order-payment-${payment.id}-${secondSession}-refund`),
    });
    // Told again: neither the first nor the second changes anything.
    expect(await handleStripeEvent(payload, second, stripe.api)).toEqual({ result: "duplicate" });
    expect(
      await handleStripeEvent(payload, { ...first, id: `${first.id}_async` }, stripe.api),
    ).toEqual({ result: "duplicate" });
    expect(stripe.made).toHaveLength(refunds + 1);
    expect((await paymentOf(placed.id))?.status).toBe("paid");
  });

  it("F-070 CA-3: a late payment whose refund failed is refunded on Stripe's next delivery", async () => {
    const stripe = fakeStripe();
    const now = new Date();
    const { payment } = await pendingEdit(stripe, now);
    const later = new Date(now.getTime() + 8 * 86_400_000);
    const expire = vi.fn(() => Promise.resolve({}));
    expect(await revertExpiredPayments(payload, later, { ...sessionsDouble(), expire })).toEqual({
      reverted: 1,
      stuck: 0,
    });
    const event = paymentEvent(stripe, payment.id, payment.amount);
    const refund = vi
      .fn<StripeApi["refund"]>()
      .mockRejectedValueOnce(new Error("Stripe is down"))
      .mockRejectedValueOnce(
        Object.assign(new Error("refunded"), { code: "charge_already_refunded" }),
      );
    const flaky: StripeApi = { ...stripe.api, refund };
    await expect(handleStripeEvent(payload, event, flaky)).rejects.toThrow("Stripe is down");
    // Retried: Stripe says it is refunded already (the first call went through after all).
    expect(await handleStripeEvent(payload, event, flaky)).toEqual({
      result: "refused",
      reason: "late",
    });
    expect(await handleStripeEvent(payload, event, flaky)).toEqual({ result: "duplicate" });
    expect(refund).toHaveBeenCalledTimes(2);
  });

  it("F-070 CA-3: a link whose session was paid shows it is on its way instead of a new session", async () => {
    const stripe = fakeStripe();
    const { payment } = await pendingEdit(stripe);
    await payload.db.drizzle.execute(
      sql`UPDATE order_payments SET stripe_session_id = 'cs_test_paid' WHERE id = ${payment.id}`,
    );
    const create = vi.fn();
    const sessions = (status: string) =>
      ({
        retrieve: () => Promise.resolve({ status, client_secret: "secret" }),
        create,
      }) as unknown as Parameters<typeof openPaymentSession>[4];
    const labels = { line: "Pedido" };
    expect(
      await openPaymentSession(payload, payment.token, "es", labels, sessions("complete")),
    ).toBe("processing");
    expect(
      await openPaymentSession(payload, payment.token, "es", labels, sessions("open")),
    ).toEqual({ clientSecret: "secret" });
    expect(create).not.toHaveBeenCalled();
    // Out of the way of the reverts of the tests below.
    await payload.db.drizzle.execute(
      sql`UPDATE order_payments SET status = 'closed' WHERE id = ${payment.id}`,
    );
  });

  it("F-070 CA-3: an edit refunded from Stripe's dashboard since is not undone over the refund", async () => {
    const stripe = fakeStripe();
    const now = new Date();
    const { placed } = await pendingEdit(stripe, now);
    await payload.db.drizzle.execute(sql`UPDATE orders SET refunded = 500 WHERE id = ${placed.id}`);
    const edited = await linesOf(placed.id);
    const later = new Date(now.getTime() + 8 * 86_400_000);
    expect(await revertExpiredPayments(payload, later, sessionsDouble())).toEqual({
      reverted: 0,
      stuck: 1,
    });
    expect(await linesOf(placed.id)).toEqual(edited);
    expect((await paymentOf(placed.id))?.status).toBe("stuck");
  });

  it("refuses a stale preview: the difference changed since it was shown", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 2 }]);
    const error = await refused(
      applyEdit(
        payload,
        admin,
        placed.id,
        {
          requestId: randomUUID(),
          remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
          expectedDifference: -1,
        },
        stripe.api,
      ),
    );
    expect(error.message).toMatch(/Vuelve a calcular/);
    expect(await stockOf(soap.id)).toBe(3);
  });

  it("CA-5, D-5: back to the card on request; Stripe's echo is not a second refund", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const cream = await stocked(5);
    const placed = await order(stripe, [
      { variant: soap.id, unit: 1000, quantity: 1 },
      { variant: cream.id, unit: 4000, quantity: 1 },
    ]);
    const requestId = randomUUID();
    const result = await applyEdit(
      payload,
      admin,
      placed.id,
      { requestId, remove: [{ lineId: placed.lineIds[0], quantity: 1 }], toCard: true },
      stripe.api,
    );
    expect(result.settlement).toBe("card");
    const back = -result.difference;
    expect(stripe.made).toHaveLength(1);
    expect(stripe.made[0]).toMatchObject({
      amount: back,
      paymentIntent: placed.paymentIntent,
      key: `order-${placed.id}-edit-${requestId}`,
      metadata: { cause: "order_edit" },
    });

    // Stripe tells about the refund it made: the order already has it, as the edit.
    await handleStripeEvent(
      payload,
      {
        id: `evt_${tag}_${n++}`,
        type: "charge.refunded",
        data: { object: { id: `ch_${n++}`, payment_intent: placed.paymentIntent } },
      },
      stripe.api,
    );
    const { rows } = await payload.db.drizzle.execute(
      sql`SELECT 1 FROM orders_refunds WHERE _parent_id = ${placed.id}`,
    );
    expect(rows).toHaveLength(0);
    expect((await totals(placed.id)).refunded).toBe(0);

    // What is left can still be refunded whole, to the card.
    const rest = await totals(placed.id);
    await refundOrder(
      payload,
      admin,
      placed.id,
      { requestId: randomUUID(), lines: [], shipping: true, amount: String(rest.total / 100) },
      stripe.api,
    );
    expect(stripe.made[1]).toMatchObject({ amount: rest.total });
    expect(stripe.made.reduce((sum, refund) => sum + refund.amount, 0)).toBe(placed.total);
  });

  it("CA-1: a shipped order cannot be edited", async () => {
    const stripe = fakeStripe();
    const soap = await stocked(5);
    const placed = await order(stripe, [{ variant: soap.id, unit: 3000, quantity: 2 }]);
    await payload.db.drizzle.execute(
      sql`UPDATE orders SET status = 'shipped' WHERE id = ${placed.id}`,
    );
    const error = await refused(
      previewEdit(payload, placed.id, {
        requestId: randomUUID(),
        remove: [{ lineId: placed.lineIds[0], quantity: 1 }],
      }),
    );
    expect(error.status).toBe(409);
    expect(error.message).toMatch(/Solo se pueden editar/);
  });
});
