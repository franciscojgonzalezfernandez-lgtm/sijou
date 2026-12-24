import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CART_MAX_AGE, parseCart } from "@/domain/cart/cart";
import config from "@/payload.config";

import { CART_COOKIE, cartView } from "./cart";
import { acknowledgeCart, addOfferToCart, addToCart, changeCart } from "./cart-actions";
import { CART_COUNT_COOKIE } from "./cart-count";
import { sell } from "./packs";
import { linePrice, linePrices } from "./promotions";
import { addDays } from "@/domain/stock/move";
import { zurichToday } from "@/domain/stock/lots";

import { receiveLot } from "./stock";

/** The request's cookies, in memory: what `cookies()` reads and the actions write. */
const jar = vi.hoisted(
  () => new Map<string, { value: string; options: Record<string, unknown> }>(),
);

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  redirect: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
}));
vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const cookie = jar.get(name);
        return cookie && { name, value: cookie.value };
      },
      set: (name: string, value: string, options: Record<string, unknown> = {}) =>
        jar.set(name, { value, options }),
      delete: (cookie: string | { name: string }) =>
        jar.delete(typeof cookie === "string" ? cookie : cookie.name),
    }),
}));

/** The signed-in customer, or a guest (null). */
const customer = vi.hoisted(() => ({ current: null as { id: string; email: string } | null }));
vi.mock("./auth/customer", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  currentCustomer: () => Promise.resolve(customer.current),
}));

/** F-030 against a real, migrated Postgres: the actions, the cookie and the cart page's view. */
const url = process.env.DATABASE_URL;
const tag = `cart-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function setStatus(id: number, status: string) {
  await payload.update({
    collection: "products",
    id,
    data: { status } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
}

/** A published product with one variant and `units` in stock. */
async function stocked(price: number, units: number, kind?: string) {
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n}`, slug: `${tag}-${n++}`, status: "draft", kind } as never,
    overrideAccess: true,
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-${n++}`, price, active: true },
    overrideAccess: true,
  });
  if (units > 0) {
    await receiveLot(payload, admin, { variantId: variant.id, code: "L1", quantity: units });
  }
  await setStatus(product.id, "published");
  return { productId: product.id, variantId: variant.id };
}

function form(fields: Record<string, string | number>): FormData {
  const data = new FormData();
  data.set("locale", "es");
  for (const [key, value] of Object.entries(fields)) data.set(key, String(value));
  return data;
}

const add = (productId: number, quantity: number) =>
  addToCart(form({ product: productId, quantity }));
const cart = () => parseCart(jar.get(CART_COOKIE)?.value);

describe.runIf(url)("cart in Postgres (F-030)", () => {
  let cream: { productId: number; variantId: number };
  let soap: { productId: number; variantId: number };
  let box: { productId: number; variantId: number };

  beforeAll(async () => {
    payload = await getPayload({ config });
    cream = await stocked(24.9, 5);
    soap = await stocked(9.5, 3);
    box = await stocked(6.9, 4, "packaging");
  });

  beforeEach(() => jar.clear());

  afterAll(async () => {
    await payload.db.destroy?.();
  });

  it("CA-1, CA-8, CA-10: adds lines to the cookie, 30 days, with the header count", async () => {
    expect(await add(cream.productId, 2)).toEqual({ ok: true, message: "added", count: 2 });
    expect(await add(cream.productId, 1)).toMatchObject({ ok: true, count: 3 });
    expect(await add(soap.productId, 1)).toMatchObject({ ok: true, count: 4 });
    expect(cart().lines).toEqual([
      { variantId: cream.variantId, quantity: 3, seenPrice: 2490 },
      { variantId: soap.variantId, quantity: 1, seenPrice: 950 },
    ]);
    const cookie = jar.get(CART_COOKIE);
    expect(cookie?.options).toMatchObject({ httpOnly: true, maxAge: CART_MAX_AGE, path: "/" });
    expect(jar.get(CART_COUNT_COOKIE)).toMatchObject({
      value: "4",
      options: { httpOnly: false, maxAge: CART_MAX_AGE },
    });
  });

  it("CA-3, CA-7: the stock counts what is in the cart, and nothing is reserved", async () => {
    await add(cream.productId, 4);
    expect(await add(cream.productId, 2)).toEqual({ ok: false, message: "tooMany" });
    await add(cream.productId, 1);
    expect(await add(cream.productId, 1)).toEqual({ ok: false, message: "allInCart" });
    const { rows } = await payload.db.drizzle.execute<{ reason: string }>(sql`
      SELECT reason FROM stock_movements WHERE variant_id = ${cream.variantId}`);
    expect(rows.map((r) => r.reason)).toEqual(["receipt"]);
  });

  describe("F-060: «Reservar»", () => {
    const until = (id: number, day: string | null, extra = {}) =>
      payload.update({
        collection: "products",
        id,
        data: { restockBy: day && `${day}T12:00:00.000Z`, ...extra },
        overrideAccess: true,
        context: { skipPublishCheck: true },
      });
    const reserve = (productId: number, quantity: number | string = 1) =>
      addToCart(form({ product: productId, quantity, reserve: 1 }));
    let balm: { productId: number; variantId: number };

    beforeAll(async () => {
      balm = await stocked(12, 0);
      await until(balm.productId, "2099-04-01");
    });
    beforeEach(() => {
      customer.current = { id: "c1", email: "ana@example.test" };
    });

    it("CA-4: a guest is sent to sign in, and back to the product with its variant", async () => {
      customer.current = null;
      const { docs } = await payload.find({
        collection: "variants",
        where: { id: { equals: balm.variantId } },
        depth: 1,
      });
      const { sku, product } = docs[0]!;
      const slug = typeof product === "object" ? product.slug : "";
      const result = await reserve(balm.productId);
      expect(result).toMatchObject({ ok: false, message: "reserveAccount" });
      const target = new URL(result.signIn!, "https://shop.example");
      expect(target.pathname).toBe("/es/cuenta");
      expect(target.searchParams.get("reserve")).toBe("1");
      expect(target.searchParams.get("next")).toBe(`/es/productos/${slug}?v=${sku}`);
      expect(cart().lines).toEqual([]);
    });

    it("CA-3: signed in, any quantity up to the cart's own limit", async () => {
      expect(await reserve(balm.productId, 60)).toEqual({
        ok: true,
        message: "reserved",
        count: 60,
      });
      expect(cart().lines).toEqual([
        { variantId: balm.variantId, quantity: 60, seenPrice: 1200, reserve: true },
      ]);
      expect(await reserve(balm.productId, 40)).toEqual({ ok: false, message: "maxQuantity" });
      expect(await reserve(balm.productId, 100)).toEqual({ ok: false, message: "maxQuantity" });
      expect(await reserve(balm.productId, "x")).toEqual({ ok: false, message: "invalid" });
    });

    it("CA-1: only a replenishable product with its date ahead; never a limited one", async () => {
      const other = await stocked(12, 0);
      expect(await reserve(other.productId)).toEqual({ ok: false, message: "notReservable" });
      await until(other.productId, "2020-01-01");
      expect(await reserve(other.productId)).toEqual({ ok: false, message: "notReservable" });
      await until(other.productId, "2099-04-01", { restockType: "limited" });
      expect(await reserve(other.productId)).toEqual({ ok: false, message: "notReservable" });
    });

    it("«Añadir» never reserves by itself, and with stock «Reservar» is a purchase", async () => {
      expect(await add(balm.productId, 1)).toEqual({ ok: false, message: "soldOut" });
      await receiveLot(payload, admin, { variantId: balm.variantId, code: "L9", quantity: 2 });
      customer.current = null;
      expect(await reserve(balm.productId)).toMatchObject({ ok: true, message: "added" });
      expect(cart().lines).toEqual([{ variantId: balm.variantId, quantity: 1, seenPrice: 1200 }]);
    });
  });

  it("F-016: a packaging option is never a cart line", async () => {
    expect(await add(box.productId, 1)).toEqual({ ok: false, message: "unavailable" });
  });

  it("CA-2, CA-5: the view prices each line and adds up the totals in Rappen", async () => {
    await add(cream.productId, 2);
    await add(soap.productId, 1);
    await changeCart(form({ intent: "packaging", packaging: box.variantId }));
    const view = await cartView("es");
    expect(view.lines.map((l) => [l.status, l.quantity, l.price, l.details?.name])).toEqual([
      ["ok", 2, 2490, `${tag} 0`],
      ["ok", 1, 950, `${tag} 2`],
    ]);
    expect(view.packaging.choice.kind).toBe("chosen");
    expect(view.totals).toMatchObject({ subtotal: 5930, discounts: 0, packaging: 690 });
    expect(view.totals.total).toBe(5930 + 690 + (view.totals.shipping ?? 0));
    expect(view.stale).toBe(false);
  });

  it("CA-2: updates a quantity within the stock and removes lines", async () => {
    await add(cream.productId, 1);
    await add(soap.productId, 1);
    const line = { variant: cream.variantId };
    expect(await changeCart(form({ intent: "update", ...line, quantity: 4 }))).toMatchObject({
      ok: true,
      count: 5,
    });
    expect(await changeCart(form({ intent: "update", ...line, quantity: 9 }))).toEqual({
      ok: false,
      message: "tooMany",
    });
    expect(await changeCart(form({ intent: "update", ...line, quantity: 100 }))).toEqual({
      ok: false,
      message: "maxQuantity",
    });
    expect(await changeCart(form({ intent: "update", ...line, quantity: "x" }))).toEqual({
      ok: false,
      message: "error",
    });
    expect(await changeCart(form({ intent: "update", ...line, quantity: 0 }))).toMatchObject({
      ok: true,
      message: "removed",
      count: 1,
    });
    expect(await changeCart(form({ intent: "remove", variant: soap.variantId }))).toMatchObject({
      ok: true,
      count: 0,
    });
    expect(jar.has(CART_COOKIE)).toBe(false);
    expect(jar.get(CART_COUNT_COOKIE)?.value).toBe("0");
    expect(await changeCart(form({ intent: "nothing" }))).toEqual({ ok: false, message: "error" });
    expect(await changeCart(form({ intent: "remove", variant: "x" }))).toEqual({
      ok: false,
      message: "error",
    });
  });

  it("CA-4, F-016: a country or packaging not offered is refused", async () => {
    expect(await changeCart(form({ intent: "country", country: "ZZ" }))).toEqual({
      ok: false,
      message: "countryRemoved",
    });
    expect(await changeCart(form({ intent: "packaging", packaging: cream.variantId }))).toEqual({
      ok: false,
      message: "packagingRemoved",
    });
    expect(await changeCart(form({ intent: "packaging", packaging: "none" }))).toMatchObject({
      ok: true,
      message: "packagingNone",
    });
  });

  it("CA-3, CA-6, D-4: unpublished lines are marked, lower stock clamps, and it is saved", async () => {
    const gone = await stocked(12, 2);
    const scarce = await stocked(15, 4);
    await add(gone.productId, 1);
    await add(scarce.productId, 4);
    await setStatus(gone.productId, "hidden");
    await sell(payload, { variantId: scarce.variantId, quantity: 3, refId: tag });

    const view = await cartView("es");
    expect(view.lines.map((l) => [l.status, l.quantity, l.requested])).toEqual([
      ["unavailable", 1, 1],
      ["clamped", 1, 4],
    ]);
    expect(view.lines[0]?.details?.slug).toBeNull();
    expect(view.totals.subtotal).toBe(1500);
    expect(view.stale).toBe(true);
    expect(view.count).toBe(2);

    expect(await acknowledgeCart("es")).toEqual({ ok: true, message: "", count: 2 });
    expect(cart().lines.map((l) => l.quantity)).toEqual([1, 1]);
    expect((await cartView("es")).stale).toBe(false);
  });

  it("edge case: a price change is shown once, then the new price is the one seen", async () => {
    await add(soap.productId, 1);
    await payload.update({
      collection: "variants",
      id: soap.variantId,
      data: { price: 8.5 },
      overrideAccess: true,
    });
    const view = await cartView("es");
    expect(view.lines[0]).toMatchObject({ price: 850, previousPrice: 950 });
    expect(view.stale).toBe(true);
    await acknowledgeCart("es");
    expect((await cartView("es")).lines[0]?.previousPrice).toBeNull();
  });

  it("linePrices matches linePrice line by line", async () => {
    const ids = [cream.variantId, soap.variantId];
    const prices = await linePrices([...ids, 999_999_999]);
    expect(prices.size).toBe(2);
    for (const id of ids) expect(prices.get(id)).toEqual(await linePrice(id));
    expect(await linePrices([])).toEqual(new Map());
  });
  it("F-014 D-10, D-11, D-14: an offer line, priced and limited by the lots on offer", async () => {
    const item = await stocked(10, 4);
    await payload.update({
      collection: "products",
      id: item.productId,
      data: { offerDiscount: 35 },
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });
    const offer = (variant: number | string) => addOfferToCart(form({ variant }));
    // Nothing on offer yet: refused, even with normal stock.
    expect(await offer(item.variantId)).toEqual({ ok: false, message: "unavailable" });
    const expiresAt = addDays(zurichToday(), 3);
    await receiveLot(payload, admin, {
      variantId: item.variantId,
      code: "OF",
      quantity: 2,
      expiresAt,
    });

    expect(await offer(item.variantId)).toMatchObject({ ok: true, count: 1 });
    expect(await offer(item.variantId)).toMatchObject({ ok: true, count: 2 });
    expect(await offer(item.variantId)).toEqual({ ok: false, message: "allInCart" });
    expect(await offer("x")).toEqual({ ok: false, message: "unavailable" });
    await add(item.productId, 1);
    expect(cart().lines).toEqual([
      { variantId: item.variantId, quantity: 2, seenPrice: 650, offer: true },
      { variantId: item.variantId, quantity: 1, seenPrice: 1000 },
    ]);

    const view = await cartView("es");
    expect(view.lines.map((l) => [l.offer, l.quantity, l.price, l.original, l.limit])).toEqual([
      [true, 2, 650, 1000, 2],
      [false, 1, 1000, 1000, 4],
    ]);
    expect(view.lines[0]?.offerDetails).toEqual({ compareAt: 10, discountPercent: 35, expiresAt });
    expect(view.lines[1]?.offerDetails).toBeNull();
    expect(view.totals).toMatchObject({ subtotal: 3000, discounts: 700 });

    // The offer line is changed and removed on its own; the normal one stays.
    const line = { variant: item.variantId, offer: 1 };
    expect(await changeCart(form({ intent: "update", ...line, quantity: 3 }))).toEqual({
      ok: false,
      message: "tooMany",
    });
    expect(await changeCart(form({ intent: "update", ...line, quantity: 1 }))).toMatchObject({
      ok: true,
      count: 2,
    });
    expect(await changeCart(form({ intent: "remove", ...line }))).toMatchObject({
      ok: true,
      count: 1,
    });
    expect(cart().lines).toEqual([{ variantId: item.variantId, quantity: 1, seenPrice: 1000 }]);
  });
});
