import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PaidSession } from "@/domain/orders/orders";
import type { StripeRefund } from "@/domain/orders/refunds";
import config from "@/payload.config";

import { siteOrigin } from "./checkout";
import { addMovement, creditBalance } from "./credit";
import { handleStripeEvent, ordersBySession, type CheckoutEvent, type StripeApi } from "./orders";
import { ordersByEmail } from "./my-orders";
import { waitingReservations } from "./reservations";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
const alerts = vi.hoisted(() => ({ reportAlert: vi.fn() }));
vi.mock("./observability", () => ({ reportAlert: alerts.reportAlert, captureError: vi.fn() }));

/** F-060 phase 2 against a real, migrated Postgres: from one payment to its orders. */
const tag = `rso${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const email = `${tag}@example.com`;
const admin = { id: 1, email: "admin@example.test" };
const UNTIL = "2099-04-01";
let payload: Payload;
let n = 0;

async function variant(units = 0): Promise<number> {
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n}`, slug: `${tag}-${n++}`, status: "draft" } as never,
    overrideAccess: true,
  });
  const doc = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-${n++}`, price: 10, active: true },
    overrideAccess: true,
  });
  if (units > 0) await lot(doc.id, units);
  return doc.id;
}

const lot = (variantId: number, quantity: number) =>
  receiveLot(payload, admin, { variantId, code: `L${n++}`, quantity });

interface Line {
  variant: number;
  unit: number;
  quantity?: number;
  reserve?: boolean;
  packaging?: boolean;
}

/** A session paid as `sessionParams` makes it, and the Stripe that answers for it. */
function paid(lines: Line[], { shipping = 790, credit = 0 } = {}) {
  const id = `cs_test_${tag}_${n++}`;
  const items = lines.map(({ variant: id, unit, quantity = 1, reserve, packaging }) => ({
    description: `Line ${id}${reserve ? " · Reserva" : ""}`,
    quantity,
    amount_total: unit * quantity,
    amount_discount: 0,
    price: {
      unit_amount: unit,
      product: {
        metadata: {
          kind: packaging ? "packaging" : "product",
          variant: String(id),
          original: String(unit),
          ...(reserve ? { pool: "reserve", until: UNTIL, name: `Line ${id}` } : {}),
        },
      },
    },
  }));
  if (credit > 0) {
    items.push({
      description: "Schweiz",
      quantity: 1,
      amount_total: shipping,
      amount_discount: 0,
      price: { unit_amount: shipping, product: { metadata: { kind: "shipping" } as never } },
    });
    let left = credit;
    for (const item of items) {
      item.amount_discount = Math.min(left, item.amount_total);
      item.amount_total -= item.amount_discount;
      left -= item.amount_discount;
    }
  }
  const worth = lines.reduce((sum, line) => sum + line.unit * (line.quantity ?? 1), shipping);
  const session: PaidSession & { payment_status: string } = {
    id,
    payment_status: "paid",
    payment_intent: worth === credit ? null : `pi_${id}`,
    amount_total: worth - credit,
    currency: "chf",
    metadata: {
      cart: "c".repeat(32),
      site: siteOrigin(),
      locale: "de",
      zone: "Schweiz",
      ...(credit > 0 ? { credit: String(credit), credit_email: email } : {}),
    },
    customer_details: { email, name: "Ana Muster" },
    collected_information: {
      shipping_details: {
        name: "Ana Muster",
        address: { line1: "Bahnhofweg 9", postal_code: "3000", city: "Bern", country: "CH" },
      },
    },
    custom_fields: [],
    total_details: { amount_shipping: credit > 0 ? 0 : shipping },
  };
  const refunds: StripeRefund[] = [];
  const api: StripeApi = {
    retrieveSession: () => Promise.resolve(session),
    lineItems: () => Promise.resolve(items),
    refund: (params) => {
      const refund = { id: `re_${tag}_${n++}`, status: "succeeded", ...params };
      refunds.push(refund);
      return Promise.resolve(refund);
    },
    refunds: () => Promise.resolve(refunds),
  };
  const event = (type: string, object: unknown): CheckoutEvent => ({
    id: `evt_${tag}_${n++}`,
    type,
    data: { object },
  });
  return {
    id,
    refunds,
    pay: () => handleStripeEvent(payload, event("checkout.session.completed", session), api),
    /** Somebody refunds by hand in Stripe's dashboard. */
    refunded: (amount: number) => {
      refunds.push({ id: `re_${tag}_${n++}`, amount, status: "succeeded", metadata: null });
      return handleStripeEvent(
        payload,
        event("charge.refunded", { id: "ch_1", payment_intent: session.payment_intent }),
        api,
      );
    },
    again: () =>
      handleStripeEvent(
        payload,
        event("charge.refunded", { id: "ch_1", payment_intent: session.payment_intent }),
        api,
      ),
  };
}

async function orders(sessionId: string) {
  const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(sql`
    SELECT * FROM orders WHERE stripe_session_id = ${sessionId} ORDER BY kind`);
  return Promise.all(
    rows.map(async (row) => {
      const lines = await payload.db.drizzle.execute<{ status: string; reserved_until: unknown }>(
        sql`SELECT * FROM orders_lines WHERE _parent_id = ${Number(row.id)} ORDER BY _order`,
      );
      const refunds = await payload.db.drizzle.execute<{ amount: string }>(
        sql`SELECT amount FROM orders_refunds WHERE _parent_id = ${Number(row.id)} ORDER BY _order`,
      );
      return {
        id: Number(row.id),
        number: String(row.number),
        kind: row.kind,
        status: row.status,
        total: Number(row.total),
        shipping: Number(row.shipping),
        credit: Number(row.credit),
        refunded: Number(row.refunded),
        linked: Number(row.linked_order_id),
        lines: lines.rows.map((line) => line.status),
        until: lines.rows.map((line) => line.reserved_until),
        refunds: refunds.rows.map((refund) => Number(refund.amount)),
      };
    }),
  );
}

async function templates(orderId: number) {
  const { rows } = await payload.db.drizzle.execute<{ template: string }>(
    sql`SELECT template FROM emails WHERE order_id = ${orderId} ORDER BY id`,
  );
  return rows.map((row) => row.template).filter((template) => template !== "order-new-admin");
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`
    DELETE FROM emails WHERE order_id IN (SELECT id FROM orders WHERE email = ${email})`);
  await payload.db.destroy?.();
});

beforeEach(() => alerts.reportAlert.mockClear());

describe("F-060 CA-6: one payment, its orders", () => {
  it("a mixed cart is two linked orders: one to send now and one that waits", async () => {
    const soap = await variant(5);
    const cream = await variant();
    const box = await variant(3);
    const payment = paid([
      { variant: soap, unit: 800, quantity: 2 },
      { variant: cream, unit: 500, reserve: true },
      { variant: box, unit: 300, packaging: true },
    ]);
    expect(await payment.pay()).toMatchObject({ result: "created", status: "paid" });
    const [sale, reservation, ...none] = await orders(payment.id);
    expect(none).toEqual([]);
    expect(sale).toMatchObject({
      kind: "sale",
      status: "paid",
      total: 2690,
      shipping: 790,
      linked: reservation!.id,
      lines: ["allocated", "allocated"],
      until: [null, null],
    });
    // CA-6: the shop pays its shipment. CA-13: it keeps the date the customer saw.
    expect(reservation).toMatchObject({
      kind: "reservation",
      status: "reserved",
      total: 500,
      shipping: 0,
      linked: sale!.id,
      lines: ["reserved"],
    });
    expect(new Date(String(reservation!.until[0])).toISOString()).toBe(`${UNTIL}T12:00:00.000Z`);
    expect(await templates(sale!.id)).toEqual(["order-confirmation"]);
    expect(await templates(reservation!.id)).toEqual(["order-confirmation"]);
    expect((await ordersBySession(payload, payment.id)).map((order) => order.kind)).toEqual([
      "sale",
      "reservation",
    ]);

    // Stripe's retry, with another event id, changes nothing.
    expect((await payment.pay()).result).toBe("duplicate");
    expect(await orders(payment.id)).toHaveLength(2);

    // CA-9, CA-11: the lot serves it.
    await lot(cream, 1);
    expect((await orders(payment.id))[1]).toMatchObject({
      status: "preparing",
      lines: ["allocated"],
    });
    expect(await templates(reservation!.id)).toEqual(["order-confirmation", "reservation-ready"]);
  });

  it("only reservations: one order that pays its shipping and keeps its packaging", async () => {
    const cream = await variant();
    const box = await variant(1);
    const payment = paid([
      { variant: cream, unit: 500, reserve: true },
      { variant: box, unit: 300, packaging: true },
    ]);
    expect(await payment.pay()).toMatchObject({ result: "created", status: "reserved" });
    const placed = await orders(payment.id);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({
      kind: "reservation",
      status: "reserved",
      total: 1590,
      shipping: 790,
      linked: 0,
      lines: ["reserved", "allocated"],
    });
  });

  it("a packaging that ran out is refunded and the reservation goes on", async () => {
    const payment = paid([
      { variant: await variant(), unit: 500, reserve: true },
      { variant: await variant(), unit: 300, packaging: true },
    ]);
    await payment.pay();
    expect((await orders(payment.id))[0]).toMatchObject({
      status: "reserved",
      refunded: 300,
      lines: ["reserved", "refunded"],
    });
    expect(payment.refunds.map((refund) => refund.amount)).toEqual([300]);
  });

  it("D-8: units that arrived while paying are assigned at once", async () => {
    const payment = paid([{ variant: await variant(1), unit: 500, reserve: true }]);
    await payment.pay();
    expect((await orders(payment.id))[0]).toMatchObject({
      status: "preparing",
      lines: ["allocated"],
    });
  });

  it("D-9: a lot arriving at the same moment never misses the reservation", async () => {
    const cream = await variant();
    const payment = paid([{ variant: cream, unit: 500, reserve: true }]);
    await Promise.all([payment.pay(), lot(cream, 1)]);
    expect((await orders(payment.id))[0]).toMatchObject({ lines: ["allocated"] });
  });

  it("D-6: the credit covers the available order first, then the reservation", async () => {
    await payload.db.drizzle.transaction((tx) =>
      addMovement(tx, { email, amount: 1700, reason: "manual", comment: "test", author: "test" }),
    );
    const payment = paid(
      [
        { variant: await variant(5), unit: 800 },
        { variant: await variant(), unit: 500, reserve: true },
      ],
      { credit: 1700 },
    );
    await payment.pay();
    const placed = await orders(payment.id);
    expect(placed.map((order) => [order.total, order.credit])).toEqual([
      [1590, 1590],
      [500, 110],
    ]);
    expect(await creditBalance(payload, email)).toBe(0);
    expect(alerts.reportAlert).not.toHaveBeenCalled();
  });
});

describe("F-060 CA-8, CA-14: what the customer and the shop see", () => {
  it("each waiting line has its date and its place, which moves as others are served", async () => {
    const cream = await variant();
    const first = paid([{ variant: cream, unit: 500, reserve: true }]);
    const second = paid([{ variant: cream, unit: 500, quantity: 2, reserve: true }]);
    await first.pay();
    await second.pay();
    const seen = async () => {
      const [order] = await orders(second.id);
      const all = await ordersByEmail(payload, email);
      return all.find((own) => own.number === order!.number)!;
    };
    expect(await seen()).toMatchObject({
      status: "reserved",
      lines: [
        { status: "reserved", reservation: { until: `${UNTIL}T12:00:00.000Z`, position: 2 } },
      ],
    });
    const { rows } = await payload.db.drizzle.execute<{ id: number }>(
      sql`SELECT product_id AS id FROM variants WHERE id = ${cream}`,
    );
    expect(await waitingReservations(payload, Number(rows[0]!.id))).toBe(2);
    await lot(cream, 1);
    expect((await seen()).lines[0]?.reservation?.position).toBe(1);
    await lot(cream, 2);
    expect(await seen()).toMatchObject({
      status: "preparing",
      lines: [{ status: "pending", reservation: null }],
    });
    expect(await waitingReservations(payload, Number(rows[0]!.id))).toBe(0);
  });

  it("F-033 CA-5: what ran out while paying says where to reserve it, if it can be", async () => {
    const reservable = await variant();
    const gone = await variant();
    const { rows } = await payload.db.drizzle.execute<{ id: number }>(
      sql`SELECT product_id AS id FROM variants WHERE id = ${reservable}`,
    );
    const id = Number(rows[0]!.id);
    await payload.update({
      collection: "products",
      id,
      locale: "de",
      data: {
        name: `${tag} de`,
        slug: `${tag}-de`,
        status: "published",
        restockBy: UNTIL,
      } as never,
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });
    const payment = paid([
      { variant: await variant(1), unit: 800 },
      { variant: reservable, unit: 500 },
      { variant: gone, unit: 300 },
    ]);
    await payment.pay();
    const [sale] = await orders(payment.id);
    const emails = await payload.db.drizzle.execute<{
      data: { lines: { reserveUrl?: string }[] };
    }>(
      sql`SELECT data FROM emails WHERE order_id = ${sale!.id} AND template = 'order-confirmation'`,
    );
    const urls = emails.rows[0]!.data.lines.map((line) => line.reserveUrl);
    expect(urls[1]).toMatch(new RegExp(`/de/produkte/${tag}-de\\?v=`));
    expect([urls[0], urls[2]]).toEqual([undefined, undefined]);
  });
});

describe("F-060 D-7: refunds of a shared payment", () => {
  async function mixed() {
    const payment = paid([
      { variant: await variant(5), unit: 800 },
      { variant: await variant(), unit: 500, reserve: true },
    ]);
    await payment.pay();
    return payment;
  }

  it("one made by hand goes to the available order first, the rest to the reservation", async () => {
    const payment = await mixed();
    expect(await payment.refunded(1800)).toEqual({ result: "refunds", recorded: 1 });
    expect(await orders(payment.id)).toMatchObject([
      { status: "refunded", refunded: 1590, refunds: [1590] },
      { status: "reserved", refunded: 210, refunds: [210] },
    ]);
    expect(alerts.reportAlert).toHaveBeenCalledTimes(1);
    // The same event again writes nothing.
    expect(await payment.again()).toEqual({ result: "refunds", recorded: 0 });
    expect(await payment.refunded(290)).toEqual({ result: "refunds", recorded: 1 });
    expect((await orders(payment.id))[1]).toMatchObject({ status: "refunded", refunded: 500 });
  });

  it("one the shop made is written on the order it names, without an alert", async () => {
    const payment = await mixed();
    const [, reservation] = await orders(payment.id);
    payment.refunds.push({
      id: `re_${tag}_${n++}`,
      amount: 500,
      status: "succeeded",
      metadata: { order: reservation!.number },
    });
    await payment.again();
    expect(await orders(payment.id)).toMatchObject([
      { status: "paid", refunded: 0 },
      { status: "refunded", refunded: 500 },
    ]);
    expect(alerts.reportAlert).not.toHaveBeenCalled();
  });
});
