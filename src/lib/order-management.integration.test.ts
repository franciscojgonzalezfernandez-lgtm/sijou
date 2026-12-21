import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload, type PayloadRequest } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ordersCsv } from "@/domain/orders/management";
import config from "@/payload.config";

import {
  OrderError,
  addNote,
  addShipment,
  changeStatus,
  exportWhere,
  markShipmentDelivered,
  ordersForExport,
  recordHistory,
} from "./order-management";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-040 against a real, migrated Postgres. Orders are written as the payment webhook does. */
const url = process.env.DATABASE_URL;
const tag = `om-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { email: "admin@example.test" };
const other = { email: "ayudante@example.test" };
let payload: Payload;
let n = 0;
/** The admin the export runs as (F-070: with the admin's access, not over it). */
let exporter: PayloadRequest["user"];

interface Seed {
  status?: string;
  lines?: { kind?: "product" | "packaging"; status?: string; name?: string }[];
  createdAt?: string;
  name?: string;
}

async function order(seed: Seed = {}): Promise<{ id: number; number: string; lines: string[] }> {
  const number = `T-${tag}-${n++}`;
  const created = seed.createdAt ?? new Date().toISOString();
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, stripe_session_id, access_token, updated_at, created_at)
    VALUES
      (${number}, ${seed.status ?? "paid"}, ${`${tag}@example.com`}, 'de', 2000, 0, 0, 790, 2790,
       0, 'none', 'CHF', ${seed.name ?? "Ana Muster"}, 'Bahnhofweg 9', '3000', 'Bern', 'CH',
       ${`cs_test_${number}`}, ${`${randomUUID()}${randomUUID()}`.replaceAll("-", "")}, ${created},
       ${created})
    RETURNING id`);
  const id = Number(rows[0]!.id);
  const lines: string[] = [];
  let position = 1;
  for (const line of seed.lines ?? [{}, {}]) {
    const lineId = randomUUID();
    lines.push(lineId);
    await payload.db.drizzle.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id)
      VALUES
        (${position}, ${id}, ${lineId}, ${line.name ?? `Jabón ${position}`}, ${`SKU-${position}`},
         ${line.kind ?? "product"}, 1, 1000, 1000, ${line.status ?? "allocated"}, 0, ${position})`);
    position += 1;
  }
  await payload.db.drizzle.transaction((tx) =>
    recordHistory(tx, id, null, "paid", null, new Date(created)),
  );
  return { id, number, lines };
}

interface Saved {
  status: string;
  lines: { id: string; status: string }[];
  shipments: {
    id: string;
    carrier: string;
    trackingNumber: string | null;
    trackingUrl: string | null;
    paidByShop: boolean;
    lineIds: string[];
    deliveredAt: string | null;
    createdBy: string;
  }[];
  notes: { text: string; author: string; at: string }[];
  history: { from: string | null; to: string; by: string | null }[];
}

async function saved(id: number): Promise<Saved> {
  return (await payload.findByID({
    collection: "orders",
    id,
    depth: 0,
    overrideAccess: true,
  })) as unknown as Saved;
}

const refusal = async (action: Promise<unknown>): Promise<OrderError> => {
  const error = await action.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(OrderError);
  return error as OrderError;
};

describe.skipIf(!url)("F-040 order management", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
    const user = await payload.create({
      collection: "users",
      data: { email: `${tag}-export@example.test`, password: randomUUID() },
    });
    exporter = { ...user, collection: "users" };
  });

  afterAll(async () => {
    await payload.db.drizzle.execute(sql`DELETE FROM orders WHERE number LIKE ${`T-${tag}-%`}`);
    await payload.delete({
      collection: "users",
      where: { email: { equals: `${tag}-export@example.test` } },
    });
    await payload.db.destroy?.();
  });

  it("CA-2…CA-5: paid → preparing → shipment → shipped → delivered, with its history", async () => {
    const { id, lines } = await order();

    expect(await changeStatus(payload, admin, id, "preparing")).toEqual({ status: "preparing" });
    const shipment = await addShipment(payload, other, id, {
      carrier: "Die Post",
      trackingNumber: "99.00.123",
      trackingUrl: "https://example.test/track/99.00.123",
      paidByShop: true,
      lineIds: lines,
    });
    expect(shipment.status).toBe("shipped");

    let doc = await saved(id);
    expect(doc.status).toBe("shipped");
    expect(doc.lines.map((line) => line.status)).toEqual(["shipped", "shipped"]);
    expect(doc.shipments).toHaveLength(1);
    expect(doc.shipments[0]).toMatchObject({
      id: shipment.shipmentId,
      carrier: "Die Post",
      trackingNumber: "99.00.123",
      trackingUrl: "https://example.test/track/99.00.123",
      paidByShop: true,
      lineIds: lines,
      deliveredAt: null,
      createdBy: other.email,
    });

    expect(await changeStatus(payload, admin, id, "delivered")).toEqual({ status: "delivered" });
    doc = await saved(id);
    expect(doc.status).toBe("delivered");
    // CA-5: delivering the order delivers its parcel.
    expect(doc.shipments[0]?.deliveredAt).not.toBeNull();
    expect(doc.history.map((entry) => [entry.from, entry.to, entry.by])).toEqual([
      [null, "paid", null],
      ["paid", "preparing", admin.email],
      ["preparing", "shipped", other.email],
      ["shipped", "delivered", admin.email],
    ]);
  });

  it("CA-2: an invalid transition is refused and nothing is written", async () => {
    const { id } = await order();
    for (const to of ["delivered", "shipped", "cancelled", "refunded", "paid", "nope", undefined]) {
      const error = await refusal(changeStatus(payload, admin, id, to));
      expect(error.status).toBe(400);
      expect(error.errors[0]?.path).toBe("to");
    }
    const doc = await saved(id);
    expect(doc.status).toBe("paid");
    expect(doc.history).toHaveLength(1);
  });

  it("D-4: back to «Pagado» only while nothing has left", async () => {
    const { id, lines } = await order();
    await changeStatus(payload, admin, id, "preparing");
    expect(await changeStatus(payload, admin, id, "paid")).toEqual({ status: "paid" });
    await addShipment(payload, admin, id, { carrier: "DHL", lineIds: [lines[0]] });
    await refusal(changeStatus(payload, admin, id, "paid"));
    expect((await saved(id)).status).toBe("preparing");
  });

  it("CA-4, CA-5: two parcels; the packaging goes with the first, delivered when both arrive", async () => {
    const { id, lines } = await order({
      lines: [{}, {}, { kind: "packaging", name: "Caja regalo" }],
    });
    const first = await addShipment(payload, admin, id, {
      carrier: "Die Post",
      lineIds: [lines[0]],
    });
    expect(first.status).toBe("preparing");
    let doc = await saved(id);
    expect(doc.lines.map((line) => line.status)).toEqual(["shipped", "allocated", "shipped"]);
    expect(doc.shipments[0]?.lineIds).toEqual([lines[0], lines[2]]);

    // A line cannot leave twice.
    const again = await refusal(
      addShipment(payload, admin, id, { carrier: "DHL", lineIds: [lines[0]] }),
    );
    expect(again.errors[0]?.message).toMatch(/ya está enviada/);

    const second = await addShipment(payload, admin, id, { carrier: "DHL", lineIds: [lines[1]] });
    expect(second.status).toBe("shipped");

    expect(await markShipmentDelivered(payload, admin, id, first.shipmentId)).toEqual({
      status: "shipped",
    });
    // Marking the same parcel again changes nothing.
    expect(await markShipmentDelivered(payload, admin, id, first.shipmentId)).toEqual({
      status: "shipped",
    });
    expect(await markShipmentDelivered(payload, admin, id, second.shipmentId)).toEqual({
      status: "delivered",
    });
    doc = await saved(id);
    expect(doc.status).toBe("delivered");
    expect(doc.history.map((entry) => entry.to)).toEqual([
      "paid",
      "preparing",
      "shipped",
      "delivered",
    ]);
  });

  it("CA-4: a shipment needs a carrier, lines of this order and an order being prepared", async () => {
    const { id, lines } = await order();
    const stranger = await order();
    const paths = async (input: Record<string, unknown>, target = id) =>
      (await refusal(addShipment(payload, admin, target, input))).errors.map((e) => e.path);

    expect(await paths({ carrier: "", lineIds: lines })).toEqual(["carrier"]);
    expect(await paths({ carrier: "DHL", lineIds: [] })).toEqual(["lineIds"]);
    expect(await paths({ carrier: "DHL", lineIds: [stranger.lines[0]] })).toEqual(["lineIds"]);
    expect(await paths({ carrier: "DHL", trackingUrl: "ftp://x", lineIds: lines })).toEqual([
      "trackingUrl",
    ]);
    expect((await saved(id)).shipments).toHaveLength(0);

    const cancelled = await order({ status: "cancelled", lines: [{ status: "refunded" }] });
    expect(await paths({ carrier: "DHL", lineIds: cancelled.lines }, cancelled.id)).toEqual([
      "lineIds",
    ]);
    const missing = await refusal(
      addShipment(payload, admin, 2_000_000_000, { carrier: "DHL", lineIds: ["x"] }),
    );
    expect(missing.status).toBe(404);
    const noParcel = await refusal(markShipmentDelivered(payload, admin, id, "nope"));
    expect(noParcel.status).toBe(404);
  });

  it("CA-4: two people registering the same line at once → one parcel", async () => {
    const { id, lines } = await order();
    const results = await Promise.allSettled([
      addShipment(payload, admin, id, { carrier: "Die Post", lineIds: lines }),
      addShipment(payload, other, id, { carrier: "DHL", lineIds: lines }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const doc = await saved(id);
    expect(doc.shipments).toHaveLength(1);
    expect(doc.status).toBe("shipped");
  });

  it("CA-6: notes keep their author and time, in order", async () => {
    const { id } = await order();
    await addNote(payload, admin, id, "  Llamar antes de enviar ");
    await addNote(payload, other, id, "Ya está avisada");
    await refusal(addNote(payload, admin, id, "   "));
    const doc = await saved(id);
    expect(doc.notes.map((note) => [note.text, note.author])).toEqual([
      ["Llamar antes de enviar", admin.email],
      ["Ya está avisada", other.email],
    ]);
    expect(Date.parse(doc.notes[0]!.at)).not.toBeNaN();
    // A note is not a change of state.
    expect(doc.history).toHaveLength(1);
  });

  it("CA-1, CA-7: the export follows the list's filters, one row per line", async () => {
    const old = await order({ createdAt: "2027-01-10T10:00:00.000Z", name: `Zoe ${tag}` });
    const recent = await order({ createdAt: "2027-02-10T10:00:00.000Z", name: `Zoe ${tag}` });
    await addShipment(payload, admin, recent.id, {
      carrier: "Die Post",
      trackingNumber: "99.77",
      lineIds: recent.lines,
    });
    const mine = { email: { equals: `${tag}@example.com` } };

    const pending = await ordersForExport(
      payload,
      exportWhere({ and: [mine, { status: { in: ["paid", "preparing"] } }] }, `Zoe ${tag}`),
      exporter,
    );
    expect(pending.map((entry) => entry.number)).toEqual([old.number]);

    const february = await ordersForExport(
      payload,
      exportWhere(
        { and: [mine, { createdAt: { greater_than_equal: "2027-02-01T00:00:00.000Z" } }] },
        `Zoe ${tag}`,
      ),
      exporter,
    );
    expect(february.map((entry) => entry.number)).toEqual([recent.number]);
    expect(february[0]).toMatchObject({ status: "shipped", tracking: ["99.77"], total: 2790 });

    // Search by number; newest first.
    const both = await ordersForExport(payload, exportWhere(mine, `T-${tag}`), exporter);

    // F-070: the secret link token cannot be filtered on, so it cannot be guessed either.
    await expect(
      ordersForExport(payload, exportWhere({ accessToken: { like: "a" } }, ""), exporter),
    ).rejects.toThrow();
    const numbers = both.map((entry) => entry.number);
    expect(numbers.indexOf(recent.number)).toBeLessThan(numbers.indexOf(old.number));

    const csv = ordersCsv(february);
    const rows = csv.trim().split("\r\n");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toContain(`${recent.number};2027-02-10 11:00;Enviado;${tag}@example.com;`);
    expect(rows[1]).toContain(
      ";Jabón 1;SKU-1;Producto;1;10.00;10.00;Enviada;7.90;27.90;0.00;99.77",
    );
  });

  it("an empty filter exports everything; a blank search adds nothing", () => {
    expect(exportWhere(undefined, undefined)).toEqual({});
    expect(exportWhere({}, "  ")).toEqual({});
    expect(exportWhere({ status: { equals: "paid" } }, 4)).toEqual({
      and: [{ status: { equals: "paid" } }],
    });
  });
});
