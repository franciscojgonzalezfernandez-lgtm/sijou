import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { closeExchange, openExchange, receiveExchange, sendReplacement } from "./exchanges";
import { OrderError } from "./order-management";
import { sell } from "./packs";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-044 against a real, migrated Postgres, with real lots and the sale's movements. */
const tag = `ex${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;
let variant = 0;
let lots: { early: number; late: number } = { early: 0, late: 0 };

const DAY = 24 * 60 * 60 * 1000;

/** A delivered order whose sale took `quantity` units, as the webhook and the panel leave it. */
async function deliveredOrder(options: {
  quantity: number;
  country?: string;
  deliveredDaysAgo?: number;
}) {
  const number = `T-${tag}-${n++}`;
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, stripe_session_id, access_token, updated_at, created_at)
    VALUES
      (${number}, 'delivered', ${`${tag}-${n}@example.com`}, 'de', ${1200 * options.quantity}, 0,
       0, 790, ${1200 * options.quantity + 790}, 0, 'none', 'CHF', 'Ana Muster', 'Hauptstr. 1',
       '10115', 'Berlin', ${options.country ?? "DE"}, ${`cs_test_${number}`},
       ${`${randomUUID()}${randomUUID()}`.replaceAll("-", "")}, now(), now())
    RETURNING id`);
  const id = Number(rows[0]!.id);
  const lineId = randomUUID();
  await payload.db.drizzle.execute(sql`
    INSERT INTO orders_lines
      (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
       refunded_amount, variant_id)
    VALUES (1, ${id}, ${lineId}, 'Seife Lavendel', 'SKU', 'product', ${options.quantity}, 1200,
            1200, 'shipped', 0, ${variant})`);
  const sold = await sell(payload, {
    variantId: variant,
    quantity: options.quantity,
    refId: String(id),
  });
  expect(sold.ok).toBe(true);
  const deliveredAt = new Date(Date.now() - (options.deliveredDaysAgo ?? 2) * DAY).toISOString();
  await payload.db.drizzle.execute(sql`
    INSERT INTO orders_shipments
      (_order, _parent_id, id, carrier, paid_by_shop, line_ids, shipped_at, delivered_at)
    VALUES (1, ${id}, ${randomUUID()}, 'Die Post', false, ${JSON.stringify([lineId])}::jsonb,
            ${deliveredAt}, ${deliveredAt})`);
  return { id, lineId };
}

async function lotUnits(): Promise<{ early: number; late: number }> {
  const { rows } = await payload.db.drizzle.execute<{ id: number; quantity_available: number }>(
    sql`SELECT id, quantity_available FROM lots WHERE variant_id = ${variant}`,
  );
  const of = (id: number) => Number(rows.find((row) => Number(row.id) === id)?.quantity_available);
  return { early: of(lots.early), late: of(lots.late) };
}

async function movements(orderId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    reason: string;
    delta: number;
    lot_id: number;
  }>(sql`
    SELECT reason, delta, lot_id FROM stock_movements
    WHERE ref_type = 'order' AND ref_id = ${String(orderId)} ORDER BY id`);
  return rows.map((row) => ({
    reason: row.reason,
    delta: Number(row.delta),
    lot: Number(row.lot_id),
  }));
}

async function saved(orderId: number) {
  return (await payload.findByID({
    collection: "orders",
    id: orderId,
    depth: 0,
    overrideAccess: true,
  })) as unknown as {
    status: string;
    exchanges: {
      id: string;
      status: string;
      refundDue: number | null;
      returnCost: number | null;
      lines: unknown;
      shipmentId: string | null;
    }[];
    shipments: {
      id: string;
      paidByShop: boolean;
      lineIds: string[];
      trackingNumber: string | null;
    }[];
    history: { from: string | null; to: string }[];
  };
}

const refusal = async (action: Promise<unknown>): Promise<OrderError> => {
  const error = await action.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(OrderError);
  return error as OrderError;
};

beforeAll(async () => {
  payload = await getPayload({ config });
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} Seife`, slug: `${tag}-seife`, status: "draft" } as never,
    overrideAccess: true,
  });
  const created = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-sku`, price: 12, active: true },
    overrideAccess: true,
  });
  variant = created.id;
  const soon = new Date(Date.now() + 200 * DAY).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 400 * DAY).toISOString().slice(0, 10);
  const early = await receiveLot(payload, admin, {
    variantId: variant,
    code: "E",
    quantity: 2,
    expiresAt: soon,
  });
  const late = await receiveLot(payload, admin, {
    variantId: variant,
    code: "L",
    quantity: 10,
    expiresAt: later,
  });
  lots = { early: early.lot.id, late: late.lot.id };
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM orders WHERE number LIKE ${`T-${tag}-%`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" LIKE ${`${tag}-%`}`);
  await payload.destroy();
});

describe("exchanges and withdrawals (F-044)", () => {
  it("CA-1…CA-5: exchange → received (back to its lots / damaged) → replacement → closed", async () => {
    // The sale took 2 units from the early lot and 1 from the late one (FEFO).
    const { id, lineId } = await deliveredOrder({ quantity: 3 });
    const before = await lotUnits();

    const { id: exchangeId } = await openExchange(payload, admin, id, {
      kind: "exchange",
      reason: "defective",
      returnCost: "8.50",
      lines: [{ lineId, quantity: 3 }],
    });
    let order = await saved(id);
    expect(order.status).toBe("exchange");
    expect(order.exchanges[0]).toMatchObject({ status: "requested", returnCost: 850 });
    // CA-1: one open case at a time.
    await refusal(
      openExchange(payload, admin, id, {
        kind: "exchange",
        reason: "other",
        lines: [{ lineId, quantity: 1 }],
      }),
    );
    // CA-4: no replacement before the units are back.
    await refusal(sendReplacement(payload, admin, id, exchangeId, { carrier: "Die Post" }));

    // CA-3: all three come back to stock, into the lots the sale used.
    await receiveExchange(payload, admin, id, exchangeId, {
      lines: [{ lineId, outcome: "restocked" }],
    });
    const back = await lotUnits();
    expect(back.early + back.late).toBe(before.early + before.late + 3);
    const moved = await movements(id);
    expect(moved.filter((m) => m.reason === "return").reduce((sum, m) => sum + m.delta, 0)).toBe(3);
    for (const m of moved.filter((entry) => entry.reason === "return")) {
      expect([lots.early, lots.late]).toContain(m.lot);
    }
    order = await saved(id);
    expect(order.exchanges[0]).toMatchObject({
      status: "received",
      returnCost: 850,
      refundDue: null,
    });

    // CA-4: the replacement leaves by FEFO, paid by the shop, and the customer is told.
    await sendReplacement(payload, admin, id, exchangeId, {
      carrier: "Die Post",
      trackingNumber: "99.1",
    });
    order = await saved(id);
    const replacement = order.shipments.at(-1)!;
    expect(replacement).toMatchObject({ paidByShop: true, lineIds: [], trackingNumber: "99.1" });
    expect(order.exchanges[0]).toMatchObject({
      status: "replacementSent",
      shipmentId: replacement.id,
    });
    expect(
      (await movements(id))
        .filter((m) => m.reason === "exchange")
        .reduce((sum, m) => sum + m.delta, 0),
    ).toBe(-3);
    expect((await lotUnits()).early + (await lotUnits()).late).toBe(before.early + before.late);
    const { rows: mails } = await payload.db.drizzle.execute<{
      template: string;
      data: { lines: { quantity: number }[]; trackingNumber: string };
    }>(sql`SELECT template, data FROM emails WHERE order_id = ${id}`);
    expect(mails).toMatchObject([
      { template: "order-shipped", data: { trackingNumber: "99.1", lines: [{ quantity: 3 }] } },
    ]);

    // CA-2: closed, the order is delivered again.
    expect(await closeExchange(payload, admin, id, exchangeId)).toEqual({ status: "delivered" });
    order = await saved(id);
    expect(order.status).toBe("delivered");
    expect(order.exchanges[0]?.status).toBe("closed");
    expect(order.history.slice(-2).map((entry) => [entry.from, entry.to])).toEqual([
      ["delivered", "exchange"],
      ["exchange", "delivered"],
    ]);
  });

  it("CA-3: a damaged return does not move stock", async () => {
    const { id, lineId } = await deliveredOrder({ quantity: 1 });
    const before = await lotUnits();
    const { id: exchangeId } = await openExchange(payload, admin, id, {
      kind: "exchange",
      reason: "wrongItem",
      lines: [{ lineId, quantity: 1 }],
    });
    await receiveExchange(payload, admin, id, exchangeId, {
      lines: [{ lineId, outcome: "damaged" }],
      returnCost: "",
    });
    expect(await lotUnits()).toEqual(before);
    expect((await movements(id)).map((m) => m.reason)).toEqual(["sale"]);
    expect((await saved(id)).exchanges[0]).toMatchObject({
      returnCost: null,
      lines: [{ lineId, quantity: 1, outcome: "damaged" }],
    });
  });

  it("edge case: without stock for the replacement nothing changes", async () => {
    const { id, lineId } = await deliveredOrder({ quantity: 1 });
    const { id: exchangeId } = await openExchange(payload, admin, id, {
      kind: "exchange",
      reason: "defective",
      lines: [{ lineId, quantity: 1 }],
    });
    await receiveExchange(payload, admin, id, exchangeId, {
      lines: [{ lineId, outcome: "damaged" }],
    });
    const { rows } = await payload.db.drizzle.execute<{ id: number; quantity_available: number }>(
      sql`SELECT id, quantity_available FROM lots WHERE variant_id = ${variant}`,
    );
    // Empty the shelf for a moment.
    await payload.db.drizzle.execute(
      sql`UPDATE lots SET quantity_available = 0 WHERE variant_id = ${variant}`,
    );
    const error = await refusal(
      sendReplacement(payload, admin, id, exchangeId, { carrier: "DHL" }),
    );
    expect(error.message).toMatch(/No hay stock/);
    for (const row of rows) {
      await payload.db.drizzle.execute(
        sql`UPDATE lots SET quantity_available = ${row.quantity_available} WHERE id = ${row.id}`,
      );
    }
    const order = await saved(id);
    expect(order.exchanges[0]?.status).toBe("received");
    expect(order.shipments).toHaveLength(1);
    expect((await movements(id)).map((m) => m.reason)).toEqual(["sale"]);
  });

  it("CA-7, CA-8, CA-9: a withdrawal within the window, with a broken seal not refunded", async () => {
    const { id, lineId } = await deliveredOrder({ quantity: 2 });
    const before = await lotUnits();
    const { id: exchangeId } = await openExchange(payload, admin, id, {
      kind: "withdrawal",
      lines: [{ lineId, quantity: 2 }],
    });
    // An exchange-only outcome check: «precinto abierto» is accepted here.
    const { refundDue } = await receiveExchange(payload, admin, id, exchangeId, {
      lines: [{ lineId, outcome: "sealBroken" }],
    });
    // Every unit came back: the shipping is refunded, the opened units are not.
    expect(refundDue).toBe(790);
    expect(await lotUnits()).toEqual(before);
    await refusal(sendReplacement(payload, admin, id, exchangeId, { carrier: "DHL" }));
    await closeExchange(payload, admin, id, exchangeId);
    expect((await saved(id)).status).toBe("delivered");
  });

  it("CA-7, CA-9: out of the window or outside the EU, a withdrawal is refused", async () => {
    const late = await deliveredOrder({ quantity: 1, deliveredDaysAgo: 20 });
    expect(
      (
        await refusal(
          openExchange(payload, admin, late.id, {
            kind: "withdrawal",
            lines: [{ lineId: late.lineId, quantity: 1 }],
          }),
        )
      ).message,
    ).toMatch(/fuera del plazo/);
    const swiss = await deliveredOrder({ quantity: 1, country: "CH" });
    expect(
      (
        await refusal(
          openExchange(payload, admin, swiss.id, {
            kind: "withdrawal",
            lines: [{ lineId: swiss.lineId, quantity: 1 }],
          }),
        )
      ).message,
    ).toMatch(/UE/);
    // An exchange has no deadline.
    await openExchange(payload, admin, late.id, {
      kind: "exchange",
      reason: "other",
      lines: [{ lineId: late.lineId, quantity: 1 }],
    });
    expect((await saved(late.id)).status).toBe("exchange");
  });
});
