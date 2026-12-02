import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { addToCart } from "./cart-actions";
import { getPublishedProduct, getPublishedSlugs } from "./catalog";
import { sell } from "./packs";
import { offeredPackaging, resolveChosenPackaging } from "./packaging";
import { productRoute } from "./product-gate";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
}));

/** F-016 against a real, migrated Postgres, through the Local API and the stock functions. */
const url = process.env.DATABASE_URL;
const tag = `pkg-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
const SKIP_PUBLISH = { skipPublishCheck: true };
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

async function variant(productId: number, price: number): Promise<number> {
  const doc = await payload.create({
    collection: "variants",
    data: { product: productId, sku: `${tag}-${n++}`, price, active: true },
    overrideAccess: true,
  });
  return doc.id;
}

/** A packaging option with one variant; published without the content check (photos, texts). */
async function packaging(price: number, units: number, status = "published") {
  const productId = await product({ kind: "packaging", slug: `${tag}-${n++}` });
  const variantId = await variant(productId, price);
  if (units > 0) await receiveLot(payload, admin, { variantId, code: "L1", quantity: units });
  await setStatus(productId, status);
  return { productId, variantId };
}

async function setStatus(id: number, status: string) {
  await payload.update({
    collection: "products",
    id,
    data: { status } as never,
    overrideAccess: true,
    context: SKIP_PUBLISH,
  });
}

/** The field messages of a refused save (Payload's ValidationError keeps them in `data`). */
async function refusal(save: Promise<unknown>): Promise<string> {
  try {
    await save;
  } catch (error) {
    const errors = (error as { data?: { errors?: { message: string }[] } }).data?.errors ?? [];
    return errors.map((e) => e.message).join(" ") || String(error);
  }
  throw new Error("the save was not refused");
}

/** The options offered now, limited to the ones this test made. */
async function offered(mine: number[]) {
  const { options } = await offeredPackaging(payload, "es");
  return options.filter((o) => mine.includes(o.productId)).map((o) => o.variantId);
}

describe.runIf(url)("packaging in Postgres (F-016)", () => {
  let bag: { productId: number; variantId: number };
  let box: { productId: number; variantId: number };
  let empty: { productId: number; variantId: number };
  let draft: { productId: number; variantId: number };
  let mine: number[];

  beforeAll(async () => {
    payload = await getPayload({ config });
    bag = await packaging(0, 5);
    box = await packaging(6.9, 2);
    empty = await packaging(24, 0);
    draft = await packaging(3, 4, "draft");
    mine = [bag, box, empty, draft].map((p) => p.productId);
  });

  afterAll(async () => {
    await payload.db.destroy?.();
  });

  it("CA-1, CA-5: offers published options with stock, cheapest first", async () => {
    expect(await offered(mine)).toEqual([bag.variantId, box.variantId]);
  });

  it("CA-1: a free option is valid, but a product still needs a price above 0", async () => {
    const standard = await product({});
    expect(await refusal(variant(standard, 0))).toContain("mayor que 0");
    await expect(variant(await product({ kind: "packaging" }), 0)).resolves.toBeTypeOf("number");
  });

  it("CA-1: inactive is draft; a packaging option is never hidden", async () => {
    expect(await refusal(setStatus(draft.productId, "hidden"))).toContain(
      "Un packaging no puede estar oculto",
    );
    const other = await packaging(1, 3);
    expect(await offered([other.productId])).toEqual([other.variantId]);
    await setStatus(other.productId, "draft");
    expect(await offered([other.productId])).toEqual([]);
  });

  it("CA-5, CA-6: selling takes 1 in FEFO with a sale movement; sold out, it is not offered", async () => {
    const one = await packaging(2, 1);
    const result = await sell(payload, { variantId: one.variantId, quantity: 1, refId: tag });
    expect(result.ok).toBe(true);
    const { rows } = await payload.db.drizzle.execute<{ delta: number; reason: string }>(sql`
      SELECT delta, reason FROM stock_movements
      WHERE variant_id = ${one.variantId} AND ref_id = ${tag}`);
    expect(rows.map((r) => [Number(r.delta), r.reason])).toEqual([[-1, "sale"]]);
    expect(await offered([one.productId])).toEqual([]);
  });

  it("edge case: a chosen option switched off or sold out is removed", async () => {
    expect(await resolveChosenPackaging(payload, "es", null)).toEqual({ kind: "none" });
    const chosen = await resolveChosenPackaging(payload, "es", box.variantId);
    expect(chosen.kind === "chosen" && chosen.option.price).toBe(6.9);
    expect(await resolveChosenPackaging(payload, "es", empty.variantId)).toEqual({
      kind: "removed",
    });
    expect(await resolveChosenPackaging(payload, "es", draft.variantId)).toEqual({
      kind: "removed",
    });
  });

  it("never reaches the shop's catalogue: no page, no slug list, no cart line", async () => {
    const doc = await payload.findByID({ collection: "products", id: bag.productId, locale: "es" });
    const slug = doc.slug!;
    expect(await productRoute("es", slug)).toEqual({ kind: "missing" });
    expect(await getPublishedProduct("es", slug)).toBeNull();
    expect(await getPublishedSlugs("es")).not.toContain(slug);

    const form = new FormData();
    form.set("locale", "es");
    form.set("product", String(bag.productId));
    form.set("quantity", "1");
    expect(await addToCart(form)).toEqual({ ok: false, message: "unavailable" });
  });

  it("is not a pack component, takes no promotions and joins no collection", async () => {
    const standard = await variant(await product({}), 10);
    expect(
      await refusal(
        product({
          kind: "pack",
          components: [
            { variant: standard, quantity: 1 },
            { variant: bag.variantId, quantity: 1 },
          ],
        }),
      ),
    ).toContain("Un pack solo puede contener productos.");

    expect(
      await refusal(
        payload.create({
          collection: "promotions",
          data: {
            name: tag,
            type: "percentage",
            value: 10,
            products: [box.productId],
            startsAt: "2026-01-01T00:00:00.000Z",
            endsAt: "2099-01-01T00:00:00.000Z",
          },
          overrideAccess: true,
        }),
      ),
    ).toContain("El packaging no lleva promociones.");

    expect(
      await refusal(
        payload.create({
          collection: "product-collections",
          locale: "es",
          data: { name: tag, slug: `${tag}-col`, products: [box.productId] } as never,
          overrideAccess: true,
        }),
      ),
    ).toContain("selecciones inválidas");
  });

  it("D-2: a packaging option keeps no categories, attributes or components", async () => {
    const category = (await payload.find({ collection: "categories", limit: 1, depth: 0 })).docs[0];
    const id = await product({
      kind: "packaging",
      categories: category ? [category.id] : [],
      options: [{ attribute: "size", values: [{ label: "50 ml" }] }],
    });
    const doc = await payload.findByID({ collection: "products", id, depth: 0 });
    expect([doc.categories, doc.options, doc.components]).toEqual([[], [], []]);
  });
});
