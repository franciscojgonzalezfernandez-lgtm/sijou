import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { expiryTimestamp, zurichToday } from "@/domain/stock/lots";
import { addDays } from "@/domain/stock/move";
import { resolveSettings } from "@/domain/settings/settings";
import config from "@/payload.config";

import { getOffers } from "./offers";
import { consume, offerLot, receiveLot, retireLot } from "./stock";
import { runStockDaily } from "./stock-daily";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  expireTag: vi.fn(),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
}));

/** F-014 against a real, migrated Postgres (CI's is not seeded: own fixtures). */
const tag = `off${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
const today = zurichToday();
let payload: Payload;
let offerDays = 30;
let n = 0;

/** A published product with one active variant at 10 CHF and no stock. */
async function product(discount = 30) {
  const slug = `${tag}-p${n++}`;
  const created = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${slug} crema`, slug, status: "draft", offerDiscount: discount } as never,
    overrideAccess: true,
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: created.id, sku: `${slug}-sku`, price: 10, active: true },
    overrideAccess: true,
  });
  await payload.update({
    collection: "products",
    id: created.id,
    data: { status: "published" } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  return { product: created.id, variant: variant.id, sku: variant.sku };
}

/** A lot entered as normal stock, then dated `day` (as if time had passed). */
async function lotDated(variantId: number, code: string, quantity: number, day: string) {
  const { lot } = await receiveLot(payload, admin, {
    variantId,
    code,
    quantity,
    expiresAt: addDays(today, 400),
  });
  await payload.db.drizzle.execute(
    sql`UPDATE lots SET expires_at = ${expiryTimestamp(day)} WHERE id = ${lot.id}`,
  );
  return lot.id;
}

async function movements(lotId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    reason: string;
    delta: string | number;
    quantity_after: string | number;
    actor_id: number | null;
  }>(sql`SELECT reason, delta, quantity_after, actor_id FROM stock_movements
         WHERE lot_id = ${lotId} ORDER BY id`);
  return rows.map((r) => ({
    reason: r.reason,
    delta: Number(r.delta),
    after: Number(r.quantity_after),
    actor: r.actor_id,
  }));
}

async function lot(lotId: number) {
  const { rows } = await payload.db.drizzle.execute<{
    quantity_available: number | string;
    offer_since: Date | string | null;
  }>(sql`SELECT quantity_available, offer_since FROM lots WHERE id = ${lotId}`);
  return {
    units: Number(rows[0]?.quantity_available),
    onOffer: rows[0]?.offer_since !== null,
  };
}

beforeAll(async () => {
  payload = await getPayload({ config });
  offerDays = resolveSettings(
    await payload.findGlobal({ slug: "settings", depth: 0 }),
  ).offerDaysBeforeExpiry;
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" LIKE ${`${tag}-%`}`);
  await payload.destroy();
});

describe("stock automations (F-014)", () => {
  it("CA-4, CA-7: an expired lot is written off once, by the system", async () => {
    const item = await product();
    const id = await lotDated(item.variant, "OLD", 3, addDays(today, -1));

    expect((await retireLot(payload, id))?.lot.quantityAvailable).toBe(3);
    expect(await retireLot(payload, id)).toBeNull();
    expect(await lot(id)).toEqual({ units: 0, onOffer: false });
    expect((await movements(id)).slice(1)).toEqual([
      { reason: "expiry", delta: -3, after: 0, actor: null },
    ]);
  });

  it("a lot still in its expiry day is not retired", async () => {
    const item = await product();
    const id = await lotDated(item.variant, "TODAY", 2, today);
    expect(await retireLot(payload, id)).toBeNull();
    expect((await lot(id)).units).toBe(2);
  });

  it("CA-1, CA-7: a lot near its expiry moves to offers once, with a movement", async () => {
    const item = await product();
    const id = await lotDated(item.variant, "NEAR", 4, addDays(today, 5));

    expect((await offerLot(payload, id, 30))?.lot.onOffer).toBe(true);
    expect(await offerLot(payload, id, 30)).toBeNull();
    expect(await lot(id)).toEqual({ units: 4, onOffer: true });
    expect((await movements(id)).slice(1)).toEqual([
      { reason: "offer", delta: 0, after: 4, actor: null },
    ]);
  });

  it("a lot beyond the window stays normal stock", async () => {
    const item = await product();
    const id = await lotDated(item.variant, "FAR", 4, addDays(today, 31));
    expect(await offerLot(payload, id, 30)).toBeNull();
    expect((await lot(id)).onOffer).toBe(false);
  });

  it("CA-3, CA-8: normal sales skip offer lots; offer sales take only them, FEFO", async () => {
    const item = await product();
    const offer = await lotDated(item.variant, "O1", 2, addDays(today, 3));
    await offerLot(payload, offer, 30);
    const sale = { variantId: item.variant, reason: "sale", refType: "order" } as const;

    // Only offer units: the normal catalogue is sold out.
    expect(await consume(payload, { ...sale, quantity: 1 })).toEqual({ ok: false, missing: 1 });

    const normal = await lotDated(item.variant, "N1", 5, addDays(today, 200));
    const taken = await consume(payload, { ...sale, quantity: 2 });
    expect(taken.ok && taken.takes).toEqual([{ lotId: normal, quantity: 2 }]);

    const fromOffer = await consume(payload, { ...sale, quantity: 2, pool: "offer" });
    expect(fromOffer.ok && fromOffer.takes).toEqual([{ lotId: offer, quantity: 2 }]);
  });

  it("D-6: a lot entered within the window goes straight to offers", async () => {
    const item = await product();
    const entered = await receiveLot(payload, admin, {
      variantId: item.variant,
      code: "SOON",
      quantity: 2,
      expiresAt: addDays(today, Math.max(0, offerDays - 1)),
    });
    expect(entered.onOffer).toBe(true);
    expect((await movements(entered.lot.id)).map((m) => m.reason)).toEqual(["receipt", "offer"]);
  });

  it("CA-2: «Ofertas» lists offer units with the product's own discount and expiry", async () => {
    const item = await product(40);
    const id = await lotDated(item.variant, "SHOWN", 3, addDays(today, 4));
    await offerLot(payload, id, 30);

    const card = (await getOffers("es")).find((offer) => offer.sku === item.sku);
    expect(card).toMatchObject({
      units: 3,
      expiresAt: addDays(today, 4),
      price: { amount: 6, compareAt: 10, discountPercent: 40 },
    });
  });

  it("CA-5, CA-6, CA-7: the daily pass twice moves once, alerts once, emails once", async () => {
    const item = await product();
    const old = await lotDated(item.variant, "D-OLD", 2, addDays(today, -2));
    const near = await lotDated(item.variant, "D-NEAR", 1, addDays(today, 2));
    const to = `${tag}-admin@example.com`;

    const first = await runStockDaily(payload, { recipients: [to] });
    const second = await runStockDaily(payload, { recipients: [to] });

    expect(first.digest).toBe(true);
    expect(second.retired).toBe(0);
    expect(second.offered).toBe(0);
    expect((await movements(old)).filter((m) => m.reason === "expiry")).toHaveLength(1);
    expect((await movements(near)).filter((m) => m.reason === "offer")).toHaveLength(1);

    const { rows: emails } = await payload.db.drizzle.execute<{
      data: { offered: { sku: string }[]; lowStock: { sku: string }[] };
    }>(sql`SELECT data FROM emails WHERE template = 'stock-digest' AND "to" = ${to}`);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.data.offered.map((o) => o.sku)).toContain(item.sku);
    // No normal stock left: at or under the threshold, alerted once.
    expect(emails[0]?.data.lowStock.map((o) => o.sku)).toContain(item.sku);

    const alerted = async () =>
      (
        await payload.db.drizzle.execute(
          sql`SELECT 1 FROM low_stock_alerts WHERE variant_id = ${item.variant}`,
        )
      ).rows.length;
    expect(await alerted()).toBe(1);
    // Restocked over the threshold: forgotten, so it can alert again later.
    await receiveLot(payload, admin, {
      variantId: item.variant,
      code: "D-FULL",
      quantity: 500,
      expiresAt: addDays(today, 400),
    });
    await runStockDaily(payload, { recipients: [to] });
    expect(await alerted()).toBe(0);
  });

  it("no recipients, no digest (the empty-digest rule is unit-tested)", async () => {
    expect((await runStockDaily(payload, { recipients: [] })).digest).toBe(false);
  });
});
