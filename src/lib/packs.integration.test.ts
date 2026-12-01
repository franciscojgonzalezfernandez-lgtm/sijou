import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { availabilityOf, packContents, sell, unsellableComponents } from "./packs";
import { PACK_HAS_NO_STOCK, receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-015 against a real, migrated Postgres, through the Local API and the stock functions. */
const url = process.env.DATABASE_URL;
const tag = `pack-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function product(data: Record<string, unknown>): Promise<number> {
  const doc = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n++}`, status: "draft", ...data } as never,
    overrideAccess: true,
  });
  return doc.id;
}

async function variant(productId: number, price = 10): Promise<number> {
  const doc = await payload.create({
    collection: "variants",
    data: { product: productId, sku: `${tag}-${n++}`, price, active: true },
    overrideAccess: true,
  });
  return doc.id;
}

async function stocked(units: { quantity: number; expiresAt?: string }[]): Promise<number> {
  const id = await variant(await product({}));
  let lot = 0;
  for (const unit of units) {
    await receiveLot(payload, admin, { variantId: id, code: `L${lot++}`, ...unit });
  }
  return id;
}

async function makePack(components: { variant: number; quantity: number }[]) {
  const productId = await product({ kind: "pack", components });
  return { productId, variantId: await variant(productId, 45) };
}

async function movements(variantId: number, refId: string) {
  const { rows } = await payload.db.drizzle.execute<{ lot_code: string; delta: number }>(sql`
    SELECT lot_code, delta FROM stock_movements
    WHERE variant_id = ${variantId} AND ref_id = ${refId} ORDER BY id`);
  return rows.map((row) => ({ lot: row.lot_code, delta: Number(row.delta) }));
}

/** The field messages of a refused save (Payload's ValidationError keeps them in `data`). */
async function refusal(save: Promise<unknown>): Promise<string> {
  try {
    await save;
  } catch (error) {
    const errors = (error as { data?: { errors?: { message: string }[] } }).data?.errors ?? [];
    return errors.map((e) => e.message).join(" ");
  }
  throw new Error("the save was not refused");
}

const stockOf = async (variants: { id: number; product: number }[]) =>
  (await availabilityOf(payload, variants)).available;

describe.runIf(url)("packs in Postgres (F-015)", () => {
  let a: number;
  let b: number;
  let c: number;
  let pack: { productId: number; variantId: number };

  beforeAll(async () => {
    payload = await getPayload({ config });
    a = await stocked([{ quantity: 3, expiresAt: "2099-01-01" }, { quantity: 4 }]);
    b = await stocked([{ quantity: 5 }]);
    c = await stocked([
      { quantity: 2, expiresAt: "2099-06-01" },
      { quantity: 9, expiresAt: "2098-06-01" },
    ]);
    pack = await makePack([
      { variant: a, quantity: 2 },
      { variant: b, quantity: 1 },
      { variant: c, quantity: 1 },
    ]);
  });

  afterAll(async () => {
    await payload.db.destroy?.();
  });

  it("edge case: the same variant twice is saved as one line with the sum", async () => {
    const productId = await product({
      kind: "pack",
      components: [
        { variant: a, quantity: 1 },
        { variant: b, quantity: 1 },
        { variant: a, quantity: 2 },
      ],
    });
    const doc = await payload.findByID({ collection: "products", id: productId, depth: 0 });
    expect(doc.components?.map((row) => [row.variant, row.quantity])).toEqual([
      [a, 3],
      [b, 1],
    ]);
  });

  it("CA-2: a pack cannot contain another pack", async () => {
    expect(
      await refusal(
        product({
          kind: "pack",
          components: [
            { variant: a, quantity: 1 },
            { variant: pack.variantId, quantity: 1 },
          ],
        }),
      ),
    ).toBe("Un pack no puede contener otro pack.");
  });

  it("D-2: the kind cannot change once created", async () => {
    await payload.update({
      collection: "products",
      id: pack.productId,
      data: { kind: "standard" },
      overrideAccess: false,
      user: { ...admin, collection: "users" },
    });
    const doc = await payload.findByID({ collection: "products", id: pack.productId, depth: 0 });
    expect(doc.kind).toBe("pack");
  });

  it("CA-3: a pack has no stock of its own", async () => {
    await expect(
      receiveLot(payload, admin, { variantId: pack.variantId, code: "X", quantity: 1 }),
    ).rejects.toThrow(PACK_HAS_NO_STOCK);
  });

  it("CA-3: the pack's stock is the smallest of component stock ÷ quantity", async () => {
    const available = await stockOf([
      { id: pack.variantId, product: pack.productId },
      { id: b, product: 0 },
    ]);
    // a: 7 ÷ 2 = 3, b: 5, c: 11 → 3.
    expect(available.get(pack.variantId)).toBe(3);
  });

  it("CA-4: selling packs takes each component in one transaction, earliest expiry first", async () => {
    const result = await sell(payload, {
      variantId: pack.variantId,
      quantity: 2,
      refId: `${tag}-1`,
    });
    expect(result.ok).toBe(true);
    expect(await movements(a, `${tag}-1`)).toEqual([
      { lot: "L0", delta: -3 },
      { lot: "L1", delta: -1 },
    ]);
    expect(await movements(b, `${tag}-1`)).toEqual([{ lot: "L0", delta: -2 }]);
    expect(await movements(c, `${tag}-1`)).toEqual([{ lot: "L1", delta: -2 }]);
    expect(
      (await stockOf([{ id: pack.variantId, product: pack.productId }])).get(pack.variantId),
    ).toBe(1);
  });

  it("CA-4: when one component is short nothing is taken from any", async () => {
    const result = await sell(payload, {
      variantId: pack.variantId,
      quantity: 2,
      refId: `${tag}-2`,
    });
    expect(result).toEqual({ ok: false, missing: 1 });
    for (const id of [a, b, c]) expect(await movements(id, `${tag}-2`)).toEqual([]);
  });

  it("a normal variant is sold as before", async () => {
    const result = await sell(payload, { variantId: b, quantity: 1, refId: `${tag}-3` });
    expect(result.ok).toBe(true);
    expect(await movements(b, `${tag}-3`)).toEqual([{ lot: "L0", delta: -1 }]);
  });

  it("CA-5: the contents list each product, linking only published ones", async () => {
    const lines = await packContents(
      payload,
      (await payload.findByID({ collection: "products", id: pack.productId, depth: 0 })).components,
      "es",
    );
    expect(lines.map((line) => [line.quantity, line.slug])).toEqual([
      [2, null],
      [1, null],
      [1, null],
    ]);
    expect(lines[0]?.name).toMatch(tag);
  });

  it("CA-6: a switched-off component leaves the pack unavailable, and the panel says so", async () => {
    const d = await stocked([{ quantity: 10 }]);
    const e = await stocked([{ quantity: 10 }]);
    const other = await makePack([
      { variant: d, quantity: 1 },
      { variant: e, quantity: 1 },
    ]);
    const pages = [{ id: other.variantId, product: other.productId }];
    expect((await stockOf(pages)).get(other.variantId)).toBe(10);

    await payload.update({ collection: "variants", id: d, data: { active: false } });
    expect((await stockOf(pages)).get(other.variantId)).toBe(0);
    const sku = (await payload.findByID({ collection: "variants", id: d })).sku;
    expect(await unsellableComponents(payload, other.productId)).toEqual([
      { sku, reason: "inactive" },
    ]);
    expect(await sell(payload, { variantId: other.variantId, quantity: 1 })).toEqual({
      ok: false,
      missing: 1,
    });

    await payload.update({ collection: "variants", id: d, data: { active: true } });
    const eProduct = (await payload.findByID({ collection: "variants", id: e, depth: 0 }))
      .product as number;
    await payload.update({ collection: "products", id: eProduct, data: { status: "archived" } });
    expect((await stockOf(pages)).get(other.variantId)).toBe(0);
    const eSku = (await payload.findByID({ collection: "variants", id: e })).sku;
    expect(await unsellableComponents(payload, other.productId)).toEqual([
      { sku: eSku, reason: "archived" },
    ]);
    expect(await unsellableComponents(payload, eProduct)).toEqual([]);
  });

  it("a component variant cannot be deleted while a pack uses it", async () => {
    const d = await variant(await product({}));
    await makePack([
      { variant: d, quantity: 1 },
      { variant: b, quantity: 1 },
    ]);
    await expect(payload.delete({ collection: "variants", id: d })).rejects.toThrow(
      /Forma parte del pack/,
    );
  });

  it("CA-2: publishing a pack needs 2 units of valid components", async () => {
    const single = await product({ kind: "pack", components: [{ variant: b, quantity: 1 }] });
    expect(
      await refusal(
        payload.update({ collection: "products", id: single, data: { status: "published" } }),
      ),
    ).toMatch(/Falta que el pack tenga al menos 2 unidades de componentes válidos\./);
  });
});
