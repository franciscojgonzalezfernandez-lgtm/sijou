import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { addShipment, OrderError } from "./order-management";
import type { StripeApi } from "./orders";
import { refundOrder } from "./refunds";
import { reservationDemand, reservationQueue } from "./reservation-panel";
import { toggleNotice } from "./restock-notices";
import { adjustLot, consume, receiveLot, returnToLots } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-060 phase 1 against a real, migrated Postgres. Reservations are written as phase 2 will. */
const tag = `rsv${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function soldOut(): Promise<number> {
  const slug = `${tag}-p${n++}`;
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: slug, slug, status: "draft", restockType: "replenishable" } as never,
    overrideAccess: true,
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${slug}-sku`, price: 10, active: true },
    overrideAccess: true,
  });
  await payload.update({
    collection: "products",
    id: product.id,
    data: { status: "published" } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  return variant.id;
}

interface Placed {
  id: number;
  lines: string[];
}

/** A paid reservation; `minute` places it in the queue. */
async function reserve(
  minute: number,
  lines: { variant: number; quantity: number }[],
): Promise<Placed> {
  const number = `R-${tag}-${n++}`;
  const at = new Date(Date.UTC(2027, 0, 1, 10, minute)).toISOString();
  const total = lines.reduce((sum, line) => sum + 1000 * line.quantity, 0);
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, kind, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, stripe_session_id, stripe_payment_intent_id, access_token, updated_at, created_at)
    VALUES
      (${number}, 'reserved', 'reservation', ${`${tag}@example.com`}, 'de', ${total}, 0, 0, 0,
       ${total}, 0, 'none', 'CHF', 'Ana Muster', 'Bahnhofweg 9', '3000', 'Bern', 'CH',
       ${`cs_test_${number}`}, ${`pi_${number}`},
       ${`${randomUUID()}${randomUUID()}`.replaceAll("-", "")}, ${at}, ${at})
    RETURNING id`);
  const id = Number(rows[0]!.id);
  const ids: string[] = [];
  for (const [index, line] of lines.entries()) {
    const lineId = randomUUID();
    ids.push(lineId);
    await payload.db.drizzle.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, refunded_quantity, variant_id, reserved_until)
      VALUES (${index + 1}, ${id}, ${lineId}, ${`Jabón ${index}`}, 'S', 'product',
        ${line.quantity}, 1000, 1000, 'reserved', 0, 0, ${line.variant}, '2027-04-01T12:00:00Z')`);
  }
  return { id, lines: ids };
}

const lot = (variantId: number, quantity: number, expiresAt?: string) =>
  receiveLot(payload, admin, { variantId, code: `L${n++}`, quantity, expiresAt });

async function state(order: Placed) {
  const { rows } = await payload.db.drizzle.execute<{ status: string }>(
    sql`SELECT status FROM orders WHERE id = ${order.id}`,
  );
  const lines = await payload.db.drizzle.execute<{ status: string }>(
    sql`SELECT status FROM orders_lines WHERE _parent_id = ${order.id} ORDER BY _order`,
  );
  return [rows[0]!.status, ...lines.rows.map((line) => line.status)];
}

async function units(variantId: number): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ units: string }>(sql`
    SELECT coalesce(sum(quantity_available), 0) AS units FROM lots WHERE variant_id = ${variantId}`);
  return Number(rows[0]!.units);
}

const sales = async (order: Placed) =>
  (
    await payload.db.drizzle.execute<{ delta: number }>(sql`
      SELECT delta FROM stock_movements
      WHERE ref_type = 'order' AND ref_id = ${String(order.id)} AND reason = 'sale'`)
  ).rows.map((row) => Number(row.delta));

const readyEmails = async (order: Placed) =>
  (
    await payload.db.drizzle.execute<{ data: { lines: { quantity: number }[] } }>(
      sql`SELECT data FROM emails WHERE idempotency_key = ${`reservation-ready:${order.id}`}`,
    )
  ).rows;

const fakeStripe = () =>
  ({
    refund: vi.fn(() => Promise.resolve({ id: `re_${tag}_${n++}` })),
  }) as unknown as StripeApi;

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" = ${`${tag}@example.com`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM orders WHERE number LIKE ${`R-${tag}-%`}`);
  await payload.destroy();
});

describe("F-060 CA-9…CA-11: a lot serves the reservations", () => {
  it("3 units for reservations of 2 and 2: the first is served, the second waits", async () => {
    const soap = await soldOut();
    const second = await reserve(2, [{ variant: soap, quantity: 2 }]);
    const first = await reserve(1, [{ variant: soap, quantity: 2 }]);
    await lot(soap, 3);
    expect(await state(first)).toEqual(["preparing", "allocated"]);
    expect(await state(second)).toEqual(["reserved", "reserved"]);
    expect(await sales(first)).toEqual([-2]);
    // What is left is for sale.
    expect(await units(soap)).toBe(1);
    expect(await readyEmails(first)).toHaveLength(1);
    expect(await readyEmails(second)).toHaveLength(0);
    const { rows: history } = await payload.db.drizzle.execute(sql`
      SELECT "from", "to", "by" FROM orders_history WHERE _parent_id = ${first.id}`);
    expect(history).toEqual([{ from: "reserved", to: "preparing", by: null }]);
  });

  it("CA-10: a line that does not fit keeps its place; the next that fits is served", async () => {
    const soap = await soldOut();
    const big = await reserve(1, [{ variant: soap, quantity: 5 }]);
    const small = await reserve(2, [{ variant: soap, quantity: 3 }]);
    await lot(soap, 3);
    expect(await state(big)).toEqual(["reserved", "reserved"]);
    expect(await state(small)).toEqual(["preparing", "allocated"]);
    await lot(soap, 5);
    expect(await state(big)).toEqual(["preparing", "allocated"]);
    expect(await units(soap)).toBe(0);
  });

  it("CA-11: an order of two products waits for both, and cannot be shipped before", async () => {
    const soap = await soldOut();
    const balm = await soldOut();
    const order = await reserve(1, [
      { variant: soap, quantity: 1 },
      { variant: balm, quantity: 2 },
    ]);
    await lot(soap, 1);
    expect(await state(order)).toEqual(["reserved", "allocated", "reserved"]);
    expect(await readyEmails(order)).toHaveLength(0);
    await expect(
      addShipment(payload, admin, order.id, { carrier: "Post", lineIds: [order.lines[0]] }),
    ).rejects.toBeInstanceOf(OrderError);
    await lot(balm, 2);
    expect(await state(order)).toEqual(["preparing", "allocated", "allocated"]);
    const [email] = await readyEmails(order);
    expect(email!.data.lines.map((line) => line.quantity)).toEqual([1, 2]);
  });

  it("D-9: an expired lot serves nobody; a positive adjustment does", async () => {
    const soap = await soldOut();
    const order = await reserve(1, [{ variant: soap, quantity: 1 }]);
    const { lot: old } = await lot(soap, 4, "2020-01-01");
    expect(old.quantityAvailable).toBe(4);
    expect(await state(order)).toEqual(["reserved", "reserved"]);
    const { lot: fresh } = await lot(await soldOut(), 1);
    expect(fresh.quantityAvailable).toBe(1);
    const { lot: own } = await lot(soap, 1);
    expect(await state(order)).toEqual(["preparing", "allocated"]);
    const next = await reserve(2, [{ variant: soap, quantity: 2 }]);
    await adjustLot(payload, admin, { lotId: own.id, delta: 2, reason: "correction" });
    expect(await state(next)).toEqual(["preparing", "allocated"]);
  });

  it("D-9: a returned unit serves another order's reservation", async () => {
    const soap = await soldOut();
    await lot(soap, 1);
    const sold = await reserve(0, [{ variant: await soldOut(), quantity: 1 }]);
    await consume(payload, {
      variantId: soap,
      quantity: 1,
      reason: "sale",
      refType: "order",
      refId: String(sold.id),
    });
    const waiting = await reserve(1, [{ variant: soap, quantity: 1 }]);
    await payload.db.drizzle.transaction((tx) =>
      returnToLots(payload, tx, {
        variantId: soap,
        quantity: 1,
        orderId: sold.id,
        actor: { actorId: null, actorEmail: null },
      }),
    );
    expect(await state(waiting)).toEqual(["preparing", "allocated"]);
    expect(await units(soap)).toBe(0);
  });

  it("D-9: «Avísame» is only sent when the reservations leave something for sale", async () => {
    const soap = await soldOut();
    const userId = randomUUID();
    await payload.db.drizzle.execute(sql`
      INSERT INTO auth_user (id, name, email, email_verified, locale, created_at, updated_at)
      VALUES (${userId}, 'Ana', ${`${tag}-notice@example.com`}, true, 'de', now(), now())`);
    expect(await toggleNotice(payload, userId, soap)).toBe(true);
    const open = async () =>
      (
        await payload.db.drizzle.execute(sql`
          SELECT 1 FROM restock_notices WHERE user_id = ${userId} AND notified_at IS NULL`)
      ).rows.length;
    await reserve(1, [{ variant: soap, quantity: 2 }]);
    await lot(soap, 2);
    expect(await open()).toBe(1);
    await lot(soap, 1);
    expect(await open()).toBe(0);
    await payload.db.drizzle.execute(sql`DELETE FROM auth_user WHERE id = ${userId}`);
  });

  it("two lots at once never serve a line twice", async () => {
    const soap = await soldOut();
    const orders = [];
    for (let i = 0; i < 4; i++) orders.push(await reserve(i, [{ variant: soap, quantity: 1 }]));
    await Promise.all([lot(soap, 2), lot(soap, 2)]);
    const served = await Promise.all(orders.map(sales));
    expect(served.every((movements) => movements.length <= 1)).toBe(true);
    const total = served.flat().length;
    expect((await units(soap)) + total).toBe(4);
    expect(total).toBe(4);
  });
});

describe("F-060 D-11: refunding a reservation", () => {
  it("a refunded line leaves the queue, puts nothing in stock, and the rest goes on", async () => {
    const soap = await soldOut();
    const balm = await soldOut();
    const order = await reserve(1, [
      { variant: soap, quantity: 1 },
      { variant: balm, quantity: 1 },
    ]);
    const { lot: other } = await lot(soap, 1);
    const result = await refundOrder(
      payload,
      admin,
      order.id,
      {
        requestId: randomUUID(),
        lines: [{ lineId: order.lines[1], quantity: 1, restock: true, lotId: other.id }],
      },
      fakeStripe(),
    );
    expect(result.status).toBe("preparing");
    expect(await state(order)).toEqual(["preparing", "allocated", "refunded"]);
    expect(await readyEmails(order)).toHaveLength(1);
    await lot(balm, 1);
    expect(await units(balm)).toBe(1);
  });

  it("a line refunded in part is served with the units that now fit", async () => {
    const soap = await soldOut();
    const order = await reserve(1, [{ variant: soap, quantity: 3 }]);
    await lot(soap, 2);
    expect(await state(order)).toEqual(["reserved", "reserved"]);
    const result = await refundOrder(
      payload,
      admin,
      order.id,
      { requestId: randomUUID(), lines: [{ lineId: order.lines[0], quantity: 1 }] },
      fakeStripe(),
    );
    expect(result.status).toBe("preparing");
    expect(await sales(order)).toEqual([-2]);
    expect(await units(soap)).toBe(0);
  });

  it("a refund and a lot at the same time never deadlock", async () => {
    const soap = await soldOut();
    const balm = await soldOut();
    const older = await reserve(1, [{ variant: soap, quantity: 1 }]);
    const both = await reserve(2, [
      { variant: soap, quantity: 1 },
      { variant: balm, quantity: 3 },
    ]);
    const { lot: first } = await lot(balm, 1);
    // The refund holds the newer order and wants the older one; the lot, the other way round.
    const stripe = {
      refund: vi.fn(
        () => new Promise((resolve) => setTimeout(() => resolve({ id: `re_${tag}_${n++}` }), 300)),
      ),
    } as unknown as StripeApi;
    await Promise.all([
      refundOrder(
        payload,
        admin,
        both.id,
        { requestId: randomUUID(), lines: [{ lineId: both.lines[0], quantity: 1 }] },
        stripe,
      ),
      new Promise((resolve) => setTimeout(resolve, 100)).then(() => lot(soap, 1)),
      new Promise((resolve) => setTimeout(resolve, 100)).then(() =>
        adjustLot(payload, admin, { lotId: first.id, delta: 2, reason: "correction" }),
      ),
    ]);
    expect(await state(older)).toEqual(["preparing", "allocated"]);
    expect(await state(both)).toEqual(["preparing", "refunded", "allocated"]);
  });

  it("a reservation refunded whole is out of the queue", async () => {
    const soap = await soldOut();
    const order = await reserve(1, [{ variant: soap, quantity: 1 }]);
    const result = await refundOrder(
      payload,
      admin,
      order.id,
      { requestId: randomUUID(), amount: "10.00" },
      fakeStripe(),
    );
    expect(result.status).toBe("refunded");
    await lot(soap, 1);
    expect(await units(soap)).toBe(1);
    expect(await sales(order)).toEqual([]);
  });
});

describe("F-062: the reservations panel", () => {
  const rowOf = async (variantId: number) =>
    (await reservationDemand(payload, "reservas", 7, "2027-03-28")).find(
      (row) => row.variantId === variantId,
    );

  it("CA-1: adds up what waits for a variant, and forgets what was served or refunded", async () => {
    const soap = await soldOut();
    const other = await soldOut();
    expect(await rowOf(soap)).toBeUndefined();
    const first = await reserve(1, [{ variant: soap, quantity: 2 }]);
    const second = await reserve(2, [
      { variant: soap, quantity: 3 },
      { variant: other, quantity: 1 },
    ]);
    await payload.db.drizzle.execute(sql`
      UPDATE orders_lines SET reserved_until = '2027-04-02T12:00:00Z' WHERE _parent_id = ${second.id}`);
    await payload.db.drizzle.execute(sql`
      UPDATE orders_lines SET reserved_until = '2027-03-27T12:00:00Z' WHERE _parent_id = ${first.id}`);
    expect(await rowOf(soap)).toMatchObject({
      product: expect.stringContaining(tag) as string,
      reservations: 2,
      units: 5,
      oldest: "2027-01-01T10:01:00.000Z",
      until: "2027-03-27",
      due: "overdue",
      notices: 0,
    });
    // The first is served; what is left is the second, at risk.
    await lot(soap, 2);
    expect(await rowOf(soap)).toMatchObject({ reservations: 1, units: 3, due: "atRisk" });
    await refundOrder(
      payload,
      admin,
      second.id,
      { requestId: randomUUID(), lines: [{ lineId: second.lines[0], quantity: 3 }] },
      fakeStripe(),
    );
    expect(await rowOf(soap)).toBeUndefined();
    expect(await rowOf(other)).toMatchObject({ reservations: 1, units: 1 });
  });

  it("CA-3, D-4: shows the queue in the order a lot serves it", async () => {
    const soap = await soldOut();
    const third = await reserve(3, [{ variant: soap, quantity: 1 }]);
    const first = await reserve(1, [{ variant: soap, quantity: 1 }]);
    // Same moment as the first: the lower id goes before.
    const second = await reserve(1, [{ variant: soap, quantity: 1 }]);
    const shown = await reservationQueue(payload, soap, 7, "2027-03-28");
    expect(shown!.queue.map((entry) => entry.orderId)).toEqual([first.id, second.id, third.id]);
    expect(shown!.queue[0]).toMatchObject({
      customer: "Ana Muster",
      email: `${tag}@example.com`,
      units: 1,
      at: "2027-01-01T10:01:00.000Z",
    });
    const served: number[] = [];
    for (let unit = 0; unit < 3; unit += 1) {
      await lot(soap, 1);
      for (const order of [first, second, third]) {
        if (!served.includes(order.id) && (await state(order))[0] === "preparing") {
          served.push(order.id);
        }
      }
    }
    expect(served).toEqual(shown!.queue.map((entry) => entry.orderId));
    expect((await reservationQueue(payload, soap, 7))!.queue).toEqual([]);
  });

  it("F-063 CA-8: counts the open notices, also without reservations", async () => {
    const soap = await soldOut();
    const user = `${tag}-notice`;
    await payload.db.drizzle.execute(sql`
      INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
      VALUES (${user}, 'Ana', ${`${user}@example.com`}, true, now(), now())`);
    expect(await toggleNotice(payload, user, soap)).toBe(true);
    expect(await rowOf(soap)).toMatchObject({
      reservations: 0,
      units: 0,
      oldest: null,
      until: null,
      due: "onTime",
      notices: 1,
    });
    expect(await reservationQueue(payload, soap, 7)).toMatchObject({ notices: 1, queue: [] });
    await payload.db.drizzle.execute(sql`DELETE FROM auth_user WHERE id = ${user}`);
  });

  it("no queue for a variant that does not exist", async () => {
    expect(await reservationQueue(payload, 2_147_483_647, 7)).toBeNull();
    expect(await reservationQueue(payload, 99_999_999_999, 7)).toBeNull();
  });
});
