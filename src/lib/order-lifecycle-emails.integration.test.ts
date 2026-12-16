import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { resendEmail } from "./email/outbox";
import { myOrders } from "./my-orders";
import {
  OrderError,
  addShipment,
  changeStatus,
  markShipmentDelivered,
  recordHistory,
} from "./order-management";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-041 against a real, migrated Postgres. Orders are written as the payment webhook does. */
const url = process.env.DATABASE_URL;
const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
const tag = `le-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { email: "admin@example.test" };
let payload: Payload;
let n = 0;
const mediaIds: number[] = [];

interface Seed {
  status?: string;
  locale?: "es" | "en" | "de";
  email?: string;
  createdAt?: string;
  lines?: { kind?: "product" | "packaging"; name?: string; photo?: boolean }[];
}

async function photo(): Promise<number> {
  const name = `${tag}-${n++}`;
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO media
      (filename, url, width, height, sizes_w240_url, sizes_email_url, updated_at, created_at)
    VALUES
      (${`${name}.webp`}, ${`/api/media/file/${name}.webp`}, 800, 800,
       ${`/api/media/file/${name}-240.webp`}, ${`/api/media/file/${name}-192x192.jpg`}, now(),
       now())
    RETURNING id`);
  const id = Number(rows[0]!.id);
  mediaIds.push(id);
  return id;
}

async function order(seed: Seed = {}) {
  const number = `T-${tag}-${n++}`;
  const token = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
  const created = seed.createdAt ?? new Date().toISOString();
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, stripe_session_id, access_token, updated_at, created_at)
    VALUES
      (${number}, ${seed.status ?? "preparing"}, ${seed.email ?? `${tag}@example.com`},
       ${seed.locale ?? "de"}, 2000, 0, 0, 790, 2790, 0, 'none', 'CHF', 'Ana Muster',
       'Bahnhofweg 9', '3000', 'Bern', 'CH', ${`cs_test_${number}`}, ${token}, ${created},
       ${created})
    RETURNING id`);
  const id = Number(rows[0]!.id);
  const lines: string[] = [];
  let position = 1;
  for (const line of seed.lines ?? [{ photo: true }, {}]) {
    const lineId = randomUUID();
    lines.push(lineId);
    await payload.db.drizzle.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id, image_id)
      VALUES
        (${position}, ${id}, ${lineId}, ${line.name ?? `Seife ${position}`}, ${`SKU-${position}`},
         ${line.kind ?? "product"}, ${position}, 1000, 1000, 'allocated', 0, ${position},
         ${line.photo ? await photo() : null})`);
    position += 1;
  }
  await payload.db.drizzle.transaction((tx) =>
    recordHistory(tx, id, null, "paid", null, new Date(created)),
  );
  return { id, number, token, lines };
}

interface Queued {
  id: number;
  idempotency_key: string;
  template: string;
  locale: string;
  to: string;
  status: string;
  order_id: number | null;
  data: Record<string, unknown>;
}

async function emailsOf(orderId: number): Promise<Queued[]> {
  const { rows } = await payload.db.drizzle.execute<Queued & Record<string, unknown>>(sql`
    SELECT id, idempotency_key, template, locale, "to", status, order_id, data FROM emails
    WHERE order_id = ${orderId} ORDER BY id`);
  return rows;
}

const parcel = (lineIds: string[], over: Record<string, unknown> = {}) => ({
  carrier: "Die Post",
  trackingNumber: "99.00.123",
  trackingUrl: "https://example.test/track/99.00.123",
  lineIds,
  ...over,
});

describe.skipIf(!url)("F-041 order lifecycle emails", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
  });

  afterAll(async () => {
    await payload.db.drizzle.execute(sql`
      DELETE FROM emails WHERE order_id IN
        (SELECT id FROM orders WHERE number LIKE ${`T-${tag}-%`})`);
    await payload.db.drizzle.execute(sql`DELETE FROM orders WHERE number LIKE ${`T-${tag}-%`}`);
    if (mediaIds.length > 0) {
      await payload.db.drizzle.execute(
        sql`DELETE FROM media WHERE id IN (${sql.join(mediaIds, sql`, `)})`,
      );
    }
    await payload.db.destroy?.();
  });

  it("CA-1, CA-3, CA-6, CA-7: registering a parcel queues «en camino» with its lines, photos, tracking and link", async () => {
    const { id, number, token, lines } = await order({ locale: "es" });
    const { shipmentId } = await addShipment(payload, admin, id, parcel(lines));

    const emails = await emailsOf(id);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      idempotency_key: `order-shipped:${id}:${shipmentId}`,
      template: "order-shipped",
      locale: "es",
      to: `${tag}@example.com`,
      order_id: id,
    });
    const data = emails[0]!.data as {
      lines: { name: string; quantity: number; image: string | null }[];
    };
    expect(emails[0]!.data).toMatchObject({
      number,
      carrier: "Die Post",
      trackingNumber: "99.00.123",
      trackingUrl: "https://example.test/track/99.00.123",
      moreToCome: false,
      myOrdersUrl: `${site}/es/mis-pedidos/${token}`,
    });
    expect(data.lines.map((line) => [line.name, line.quantity])).toEqual([
      ["Seife 1", 1],
      ["Seife 2", 2],
    ]);
    expect(data.lines[0]!.image).toMatch(new RegExp(`^${site}/api/media/file/.+-192x192\\.jpg$`));
    expect(data.lines[1]!.image).toBeNull();
  });

  it("CA-1, CA-5, D-2: two parcels are two emails, each with its own lines; neither is sent twice", async () => {
    const { id, lines } = await order({
      lines: [{ name: "Seife" }, { name: "Kerze" }, { kind: "packaging", name: "Geschenkbox" }],
    });
    const [soap, candle] = lines as [string, string, string];
    const first = await addShipment(payload, admin, id, parcel([soap]));
    expect(first.status).toBe("preparing");
    let emails = await emailsOf(id);
    expect(emails).toHaveLength(1);
    // The packaging travels with the first parcel (F-040); the candle is still to come.
    expect((emails[0]!.data.lines as { name: string }[]).map((line) => line.name)).toEqual([
      "Seife",
      "Geschenkbox",
    ]);
    expect(emails[0]!.data.moreToCome).toBe(true);

    // The same line cannot leave again: nothing is queued for a refused parcel.
    await expect(addShipment(payload, admin, id, parcel([soap]))).rejects.toBeInstanceOf(
      OrderError,
    );
    expect(await emailsOf(id)).toHaveLength(1);

    const second = await addShipment(
      payload,
      admin,
      id,
      parcel([candle], { trackingNumber: "", trackingUrl: "" }),
    );
    expect(second.status).toBe("shipped");
    emails = await emailsOf(id);
    expect(emails.map((email) => email.idempotency_key)).toEqual([
      `order-shipped:${id}:${first.shipmentId}`,
      `order-shipped:${id}:${second.shipmentId}`,
    ]);
    expect(emails[1]!.data).toMatchObject({
      moreToCome: false,
      trackingNumber: null,
      trackingUrl: null,
    });
    expect((emails[1]!.data.lines as { name: string }[]).map((line) => line.name)).toEqual([
      "Kerze",
    ]);
  });

  it("CA-2, CA-5, D-3: the thank-you goes once, when the last parcel arrives", async () => {
    const { id, token, lines } = await order({ locale: "en" });
    const [a, b] = lines as [string, string];
    const first = await addShipment(payload, admin, id, parcel([a]));
    const second = await addShipment(payload, admin, id, parcel([b]));

    expect(await markShipmentDelivered(payload, admin, id, first.shipmentId)).toEqual({
      status: "shipped",
    });
    expect((await emailsOf(id)).map((email) => email.template)).toEqual([
      "order-shipped",
      "order-shipped",
    ]);

    expect(await markShipmentDelivered(payload, admin, id, second.shipmentId)).toEqual({
      status: "delivered",
    });
    // Marking it again changes nothing and sends nothing.
    await markShipmentDelivered(payload, admin, id, second.shipmentId);
    const delivered = (await emailsOf(id)).filter((email) => email.template === "order-delivered");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      idempotency_key: `order-delivered:${id}`,
      locale: "en",
      to: `${tag}@example.com`,
      order_id: id,
    });
    expect(delivered[0]!.data).toEqual({
      number: expect.stringContaining(tag) as string,
      name: "Ana Muster",
      myOrdersUrl: `${site}/en/my-orders/${token}`,
    });
  });

  it("CA-2, CA-5: delivering the order with the button sends the same single thank-you", async () => {
    const { id, lines } = await order();
    await addShipment(payload, admin, id, parcel(lines));
    expect(await changeStatus(payload, admin, id, "delivered")).toEqual({ status: "delivered" });
    const emails = await emailsOf(id);
    expect(emails.map((email) => email.template)).toEqual(["order-shipped", "order-delivered"]);
    expect(emails[1]!.idempotency_key).toBe(`order-delivered:${id}`);

    // Other changes of state tell the customer nothing in this feature.
    const other = await order({ status: "paid" });
    await changeStatus(payload, admin, other.id, "preparing");
    await changeStatus(payload, admin, other.id, "paid");
    expect(await emailsOf(other.id)).toEqual([]);
  });

  it("the email is part of the change: a refused parcel or delivery queues nothing", async () => {
    const { id, lines } = await order();
    await expect(
      addShipment(payload, admin, id, parcel(lines, { carrier: "" })),
    ).rejects.toBeInstanceOf(OrderError);
    await expect(markShipmentDelivered(payload, admin, id, randomUUID())).rejects.toBeInstanceOf(
      OrderError,
    );
    await expect(changeStatus(payload, admin, id, "delivered")).rejects.toBeInstanceOf(OrderError);
    expect(await emailsOf(id)).toEqual([]);
  });

  it("CA-6: an email resent from the panel stays with its order", async () => {
    const { id, lines } = await order();
    await addShipment(payload, admin, id, parcel(lines));
    const [original] = await emailsOf(id);
    await resendEmail(payload, original!.id, admin.email);
    const emails = await emailsOf(id);
    expect(emails).toHaveLength(2);
    expect(emails[1]).toMatchObject({ template: "order-shipped", order_id: id });
  });

  it("CA-3, D-5, D-11: «Mis pedidos» shows the link's order first, then the others of that email, and nothing personal", async () => {
    const email = `${tag}-ana@example.com`;
    const older = await order({ email, createdAt: "2026-11-01T10:00:00.000Z", status: "paid" });
    const linked = await order({ email, createdAt: "2026-11-05T10:00:00.000Z" });
    const newest = await order({
      email: email.toUpperCase(),
      createdAt: "2026-11-09T10:00:00.000Z",
      status: "cancelled",
    });
    const stranger = await order({ email: `${tag}-otra@example.com` });
    const [first, second] = linked.lines as [string, string];
    const sent = await addShipment(payload, admin, linked.id, parcel([first]));
    await markShipmentDelivered(payload, admin, linked.id, sent.shipmentId);

    const orders = await myOrders(payload, linked.token);
    expect(orders?.map((entry) => entry.number)).toEqual([
      linked.number,
      newest.number,
      older.number,
    ]);
    expect(orders?.map((entry) => entry.status)).toEqual(["preparing", "cancelled", "received"]);
    const own = orders![0]!;
    expect(own.lines).toMatchObject([
      { name: "Seife 1", quantity: 1, status: "shipped" },
      { name: "Seife 2", quantity: 2, status: "pending", image: null },
    ]);
    // CA-7: the photo saved with the line, at the size the page draws.
    expect(own.lines[0]!.image).toMatch(/^\/api\/media\/file\/.+-240\.webp$/);
    expect(own.parcels).toHaveLength(1);
    expect(own.parcels[0]).toMatchObject({
      carrier: "Die Post",
      trackingNumber: "99.00.123",
      trackingUrl: "https://example.test/track/99.00.123",
      lines: ["Seife 1"],
    });
    expect(own.parcels[0]!.deliveredAt).not.toBeNull();
    expect(second).toBeDefined();

    // D-5: no address, email, phone, prices or payment data in what the page gets.
    const everything = JSON.stringify(orders);
    for (const secret of ["Bahnhofweg", "3000", "@example.com", "2790", "cs_test_", linked.token]) {
      expect(everything).not.toContain(secret);
    }

    // Another customer's link shows only theirs; an unknown or malformed secret shows nothing.
    expect((await myOrders(payload, stranger.token))?.map((entry) => entry.number)).toEqual([
      stranger.number,
    ]);
    expect(
      await myOrders(payload, `${randomUUID()}${randomUUID()}`.replaceAll("-", "")),
    ).toBeNull();
    expect(await myOrders(payload, "' OR 1=1 --")).toBeNull();
    expect(await myOrders(payload, undefined)).toBeNull();
  });
});
