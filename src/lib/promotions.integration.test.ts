import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { linePrice } from "./promotions";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-017 against a real, migrated Postgres, through the Local API like the checkout will. */
const url = process.env.DATABASE_URL;
const tag = `promo-${Date.now()}`;
const HOUR = 3_600_000;
let payload: Payload;
const created: { collection: "promotions" | "variants" | "products" | "categories"; id: number }[] =
  [];

async function make<T extends { id: number }>(
  collection: "promotions" | "variants" | "products" | "categories",
  data: Record<string, unknown>,
): Promise<T> {
  const doc = (await payload.create({
    collection,
    locale: "es",
    data: data as never,
    overrideAccess: true,
  })) as unknown as T;
  created.unshift({ collection, id: doc.id });
  return doc;
}

const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

describe.runIf(url)("promotions in Postgres (F-017)", () => {
  let parent: number;
  let product: number;
  let variant: number;

  beforeAll(async () => {
    payload = await getPayload({ config });
    parent = (await make("categories", { name: `${tag} Rostro`, status: "draft" })).id;
    const child = (await make("categories", { name: `${tag} Cremas`, status: "draft", parent })).id;
    product = (
      await make("products", {
        name: `${tag} Crema`,
        status: "draft",
        restockType: "replenishable",
        categories: [child],
      })
    ).id;
    variant = (
      await make("variants", {
        product,
        sku: `${tag.toUpperCase()}-1`,
        price: 29.9,
        compareAtPrice: 34.9,
        active: true,
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    for (const { collection, id } of created) {
      await payload.delete({ collection, id, overrideAccess: true }).catch(() => undefined);
    }
  });

  it("CA-6, D-2: a live promotion on the parent category reaches the variant, read fresh", async () => {
    expect(await linePrice(variant)).toMatchObject({ price: 29.9, promotion: null });
    const promo = await make<{ id: number; endsAt: string }>("promotions", {
      name: `${tag} 20 %`,
      type: "percentage",
      value: 20,
      categories: [parent],
      startsAt: iso(-HOUR),
      endsAt: iso(HOUR),
    });
    // CA-7: what an order line stores. CA-9: the manual «before» price is higher.
    expect(await linePrice(variant)).toEqual({
      price: 23.9,
      compareAtPrice: 34.9,
      discountPercent: 32,
      original: 29.9,
      discount: 6,
      // F-025 CA-6: the end date becomes the JSON-LD `priceValidUntil`.
      promotion: { id: promo.id, name: `${tag} 20 %`, endsAt: promo.endsAt },
    });
  });

  it("CA-2, CA-3: the best live one wins; future and inactive ones do not count", async () => {
    await make("promotions", {
      name: `${tag} futura`,
      type: "fixed",
      value: 20,
      products: [product],
      startsAt: iso(HOUR),
      endsAt: iso(2 * HOUR),
    });
    await make("promotions", {
      name: `${tag} inactiva`,
      type: "percentage",
      value: 90,
      products: [product],
      startsAt: iso(-HOUR),
      endsAt: iso(HOUR),
      active: false,
    });
    const best = await make<{ id: number }>("promotions", {
      name: `${tag} 10 CHF`,
      type: "fixed",
      value: 10,
      products: [product],
      startsAt: iso(-HOUR),
      endsAt: iso(HOUR),
    });
    expect((await linePrice(variant))?.promotion?.id).toBe(best.id);
    // In 90 minutes only the fixed 20 CHF one runs; in 3 hours none does.
    expect((await linePrice(variant, Date.now() + 1.5 * HOUR))?.price).toBe(9.9);
    expect((await linePrice(variant, Date.now() + 3 * HOUR))?.price).toBe(29.9);
  });

  it("CA-1 edge cases: end before start, bad value and empty scope are rejected", async () => {
    // One instant for both: two calls can fall in different milliseconds and pass as a range.
    const at = iso(HOUR);
    const base = {
      name: `${tag} mala`,
      type: "percentage",
      value: 10,
      products: [product],
      startsAt: at,
      endsAt: at,
    };
    const refused = async (data: Record<string, unknown>) => {
      const error = await make("promotions", data).then(
        () => null,
        (e: unknown) => e as { data?: { errors?: { message: string }[] } },
      );
      return error?.data?.errors?.map((e) => e.message).join(" | ");
    };
    expect(await refused(base)).toMatch(/posterior a la de inicio/);
    expect(await refused({ ...base, endsAt: iso(2 * HOUR), value: 120 })).toMatch(/Porcentaje/);
    expect(await refused({ ...base, endsAt: iso(2 * HOUR), products: [] })).toMatch(/al menos/);
  });

  it("edge case: an archived product gets no promotional price", async () => {
    await payload.update({
      collection: "products",
      id: product,
      data: { status: "archived" },
      overrideAccess: true,
    });
    expect(await linePrice(variant)).toMatchObject({ price: 29.9, promotion: null });
    expect(await linePrice(999_999_999)).toBeNull();
  });
});
