import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CHECKOUT_SESSION_LIMIT } from "@/domain/auth/auth";
import { parseCart, serializeCart, type Cart } from "@/domain/cart/cart";
import { chargedTotal, sessionParams } from "@/domain/checkout/checkout";
import config from "@/payload.config";

import { attemptKey, recordFailure } from "./auth/attempts";
import { CART_COOKIE } from "./cart";
import { addToCart, changeCart } from "./cart-actions";
import {
  CHECKOUT_COOKIE,
  checkoutSummary,
  createCheckoutSession,
  prepareCheckout,
  type SessionsApi,
} from "./checkout";
import { startCheckout } from "./checkout-actions";
import { addMovement, availableCredit } from "./credit";
import { sell } from "./packs";
import { consume, receiveLot } from "./stock";

const jar = vi.hoisted(
  () => new Map<string, { value: string; options: Record<string, unknown> }>(),
);

/** Stripe's sessions API in memory: what was asked for, and sessions that answer like Stripe's. */
const stripe = vi.hoisted(() => {
  interface Fake {
    id: string;
    status: string;
    payment_status: string;
    client_secret: string;
    amount_total: number;
    expires_at: number;
    metadata: Record<string, string>;
    params: Record<string, unknown>;
  }
  const sessions = new Map<string, Fake>();
  const coupons = new Map<string, { amount_off: number; max_redemptions: number }>();
  const state = { created: 0, skew: 0 };
  const createCoupon = (params: { amount_off: number; max_redemptions: number }) => {
    const id = `co_fake${coupons.size + 1}`;
    coupons.set(id, params);
    return Promise.resolve({ id });
  };
  const api = {
    create: (params: {
      line_items: { quantity: number; price_data: { unit_amount: number } }[];
      shipping_options?: { shipping_rate_data: { fixed_amount: { amount: number } } }[];
      discounts?: { coupon: string }[];
      metadata: Record<string, string>;
      expires_at: number;
    }) => {
      state.created += 1;
      const id = `cs_test_fake${state.created}`;
      const goods = params.line_items.reduce(
        (sum, item) => sum + item.quantity * item.price_data.unit_amount,
        0,
      );
      const shipping = params.shipping_options?.[0]?.shipping_rate_data.fixed_amount.amount ?? 0;
      const discount = (params.discounts ?? []).reduce(
        (sum, { coupon }) => sum + (coupons.get(coupon)?.amount_off ?? 0),
        0,
      );
      const session: Fake = {
        id,
        status: "open",
        payment_status: "unpaid",
        client_secret: `${id}_secret`,
        amount_total: Math.max(0, goods + shipping - discount) + state.skew,
        expires_at: params.expires_at,
        metadata: params.metadata,
        params,
      };
      sessions.set(id, session);
      return Promise.resolve(session);
    },
    retrieve: (id: string) => {
      const session = sessions.get(id);
      return session ? Promise.resolve(session) : Promise.reject(new Error("No such session"));
    },
    expire: (id: string) => {
      const session = sessions.get(id);
      if (!session || session.status !== "open") return Promise.reject(new Error("Not open"));
      session.status = "expired";
      return Promise.resolve(session);
    },
  };
  return { sessions, coupons, state, api, createCoupon };
});

class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
}));
vi.mock("@/i18n/navigation", () => ({
  getPathname: ({ locale, href }: { locale: string; href: string }) => `/${locale}${href}`,
}));
/** F-070 CA-2: the IP the request comes from; a new one per test, so limits do not carry over. */
const client = vi.hoisted(() => ({ ip: "198.51.100.1" }));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ "x-forwarded-for": client.ip })),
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
vi.mock("./stripe", () => ({
  paymentsEnabled: () => true,
  paymentsMode: () => "test",
  stripeClient: () => ({
    checkout: { sessions: stripe.api },
    coupons: { create: stripe.createCoupon },
  }),
}));
/** F-045: who is signed in; null = a guest. */
const signedIn = vi.hoisted(() => ({ email: null as string | null }));
vi.mock("./auth/customer", async (original) => ({
  ...(await original<typeof import("./auth/customer")>()),
  currentCustomer: () =>
    Promise.resolve(
      signedIn.email ? { id: "u1", name: "Ana", email: signedIn.email, locale: "es" } : null,
    ),
}));

/** F-032 against a real, migrated Postgres, with Stripe replaced by a double in memory. */
const url = process.env.DATABASE_URL;
const tag = `checkout-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
const sessions = stripe.api as unknown as SessionsApi;
let payload: Payload;
let n = 0;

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
  await receiveLot(payload, admin, { variantId: variant.id, code: "L1", quantity: units });
  await payload.update({
    collection: "products",
    id: product.id,
    data: { status: "published" } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  return { productId: product.id, variantId: variant.id };
}

function form(fields: Record<string, string | number> = {}): FormData {
  const data = new FormData();
  data.set("locale", "es");
  for (const [key, value] of Object.entries(fields)) data.set(key, String(value));
  return data;
}

/** Where «Pagar» sends the customer. */
async function pay(fields: Record<string, string> = {}): Promise<string> {
  try {
    await startCheckout(form(fields));
  } catch (error) {
    if (error instanceof Redirected) return error.url;
    throw error;
  }
  throw new Error("startCheckout did not redirect");
}

const saveShipping = (data: Record<string, unknown>) =>
  payload.updateGlobal({
    slug: "shipping",
    data: data,
    depth: 0,
    overrideAccess: true,
    user: admin,
  });

describe.runIf(url)("checkout in Postgres (F-032)", () => {
  let cream: { productId: number; variantId: number };
  let soap: { productId: number; variantId: number };
  let box: { productId: number; variantId: number };
  /** The shipping rules that were saved before this file ran; `null` on a fresh database. */
  let original: Record<string, unknown> | null;

  beforeAll(async () => {
    payload = await getPayload({ config });
    const { rows } = await payload.db.drizzle.execute(sql`SELECT id FROM shipping LIMIT 1`);
    original = rows.length
      ? ((await payload.findGlobal({ slug: "shipping", depth: 0 })) as never)
      : null;
    await saveShipping({
      zones: [
        { name: "Suiza", countries: ["CH", "LI"], rate: 8.5 },
        { name: "Europa", countries: ["DE"], rate: 19 },
      ],
      freeShippingThreshold: null,
      blockedCountries: [],
    });
    cream = await stocked(24.9, 5);
    soap = await stocked(9.5, 3);
    box = await stocked(6.9, 4, "packaging");
  });

  beforeEach(() => {
    jar.clear();
    stripe.sessions.clear();
    stripe.coupons.clear();
    signedIn.email = null;
    stripe.state.created = 0;
    stripe.state.skew = 0;
    client.ip = `198.51.100.${Math.floor(Math.random() * 1e6)}-${Date.now()}`;
  });

  afterAll(async () => {
    // A single row shared with the demo: put back what was there.
    if (original) {
      const { id: _id, createdAt: _c, updatedAt: _u, globalType: _g, ...rest } = original;
      await payload.db.updateGlobal({ slug: "shipping", data: rest });
    } else {
      // Nothing was saved: leave the database as fresh as it was (the zones go with the row).
      await payload.db.drizzle.execute(sql`DELETE FROM shipping`);
    }
    await payload.db.destroy?.();
  });

  async function fill() {
    await addToCart(form({ product: cream.productId, quantity: 2 }));
    await addToCart(form({ product: soap.productId, quantity: 1 }));
    await changeCart(form({ intent: "country", country: "CH" }));
    await changeCart(form({ intent: "packaging", packaging: box.variantId }));
  }

  it("CA-2: the session is opened with the server's amounts, in CHF, for the cart's country", async () => {
    await fill();
    const { input, problems } = await prepareCheckout("es");
    expect(problems).toEqual([]);
    expect(input).not.toBeNull();
    const params = sessionParams(input!);
    expect(params.line_items?.map((item) => [item.quantity, item.price_data?.unit_amount])).toEqual(
      [
        [2, 2490],
        [1, 950],
        [1, 690],
      ],
    );
    expect(params.line_items?.[0]?.price_data?.product_data?.metadata).toMatchObject({
      kind: "product",
      variant: String(cream.variantId),
      original: "2490",
    });
    expect(params.line_items?.[2]?.price_data?.product_data?.metadata).toMatchObject({
      kind: "packaging",
      variant: String(box.variantId),
    });
    expect(params.shipping_address_collection).toEqual({ allowed_countries: ["CH"] });
    expect(chargedTotal(input!)).toBe(2 * 2490 + 950 + 690 + 850);
    expect(params.return_url).toContain("/api/checkout/return?locale=es&session_id=");

    const open = await createCheckoutSession(input!, sessions);
    expect(open).toEqual({ id: "cs_test_fake1", clientSecret: "cs_test_fake1_secret" });
  });

  it("constitution IV: a session whose total is not ours is never handed to the customer", async () => {
    await fill();
    const { input } = await prepareCheckout("es");
    stripe.state.skew = 1;
    await expect(createCheckoutSession(input!, sessions)).rejects.toThrow(/expected 7470/);
  });

  it("CA-2, D-5: «Pagar» opens one session per cart and reuses it while the cart is the same", async () => {
    await fill();
    expect(await pay()).toBe("/es/checkout");
    expect(jar.get(CHECKOUT_COOKIE)).toMatchObject({
      value: "cs_test_fake1",
      options: { httpOnly: true, sameSite: "lax", path: "/" },
    });
    expect(await pay()).toBe("/es/checkout");
    expect(stripe.state.created).toBe(1);

    // A different cart gets its own session.
    await changeCart(form({ intent: "update", variant: soap.variantId, quantity: 2 }));
    expect(await pay()).toBe("/es/checkout");
    expect(stripe.state.created).toBe(2);
    expect(jar.get(CHECKOUT_COOKIE)?.value).toBe("cs_test_fake2");
  });

  it("F-070 CA-2: past the limit of new sessions for one IP, no session is opened", async () => {
    await fill();
    const key = attemptKey("ip", `checkout:${client.ip}`);
    await recordFailure(
      Array.from({ length: CHECKOUT_SESSION_LIMIT - 1 }, () => key),
      new Date(),
    );
    // The last one allowed is opened and counted.
    expect(await pay()).toBe("/es/checkout");
    expect(stripe.state.created).toBe(1);
    // A session already open for the same cart is still handed back: it costs Stripe nothing.
    expect(await pay()).toBe("/es/checkout");
    // A new cart needs a new session, and there is no room left.
    await changeCart(form({ intent: "update", variant: soap.variantId, quantity: 2 }));
    expect(await pay()).toBe("/es/cart?payment=unavailable");
    expect(stripe.state.created).toBe(1);
  });

  it("CA-1: a tampered cookie price never reaches Stripe: back to the cart with a notice", async () => {
    await fill();
    const tampered = parseCart(jar.get(CART_COOKIE)?.value);
    const { serializeCart } = await import("@/domain/cart/cart");
    jar.set(CART_COOKIE, {
      value: serializeCart({
        ...tampered,
        lines: tampered.lines.map((line) => ({ ...line, seenPrice: 1 })),
      }),
      options: {},
    });
    expect(await pay()).toBe("/es/cart?changed=1");
    expect(stripe.state.created).toBe(0);
    // The cart is left as it was, so its page says what changed, line by line.
    expect(parseCart(jar.get(CART_COOKIE)?.value).lines[0]?.seenPrice).toBe(1);
    // From that page «Pagar» accepts the correction and goes through at the real price.
    expect(await pay({ seen: "1" })).toBe("/es/checkout");
    expect(parseCart(jar.get(CART_COOKIE)?.value).lines[0]?.seenPrice).toBe(2490);
    const params = stripe.sessions.get("cs_test_fake1")?.params as ReturnType<typeof sessionParams>;
    expect(params.line_items?.[0]?.price_data?.unit_amount).toBe(2490);
  });

  it("CA-1: a price changed in the panel between the cart and «Pagar»", async () => {
    await fill();
    await payload.update({
      collection: "variants",
      id: soap.variantId,
      data: { price: 11 },
      overrideAccess: true,
    });
    try {
      expect((await prepareCheckout("es")).problems).toEqual(["lines"]);
      expect(await pay()).toBe("/es/cart?changed=1");
      expect(stripe.state.created).toBe(0);
    } finally {
      await payload.update({
        collection: "variants",
        id: soap.variantId,
        data: { price: 9.5 },
        overrideAccess: true,
      });
    }
  });

  it("CA-1: stock sold between the cart and «Pagar»", async () => {
    const candle = await stocked(30, 2);
    await addToCart(form({ product: candle.productId, quantity: 2 }));
    await changeCart(form({ intent: "country", country: "CH" }));
    await sell(payload, { variantId: candle.variantId, quantity: 1 });
    expect((await prepareCheckout("es")).problems).toEqual(["lines"]);
    expect(await pay()).toBe("/es/cart?changed=1");
    expect(parseCart(jar.get(CART_COOKIE)?.value).lines[0]?.quantity).toBe(2);
    // Seen on the cart page: the quantity that is left is what gets paid.
    expect(await pay({ seen: "1" })).toBe("/es/checkout");
    expect(parseCart(jar.get(CART_COOKIE)?.value).lines[0]?.quantity).toBe(1);
  });

  it("CA-1: a country blocked between the cart and «Pagar», read without cache", async () => {
    await addToCart(form({ product: cream.productId, quantity: 1 }));
    await changeCart(form({ intent: "country", country: "DE" }));
    const before = await payload.findGlobal({ slug: "shipping", depth: 0 });
    await saveShipping({ blockedCountries: ["DE"] });
    try {
      expect((await prepareCheckout("es")).problems).toEqual(["country"]);
      expect(await pay()).toBe("/es/cart?changed=1");
      expect(parseCart(jar.get(CART_COOKIE)?.value).country).toBe("DE");
      // Accepting cannot pick a country for the customer: the cart asks for one again.
      expect(await pay({ seen: "1" })).toBe("/es/cart?changed=1");
      expect(parseCart(jar.get(CART_COOKIE)?.value).country).toBeNull();
    } finally {
      await saveShipping({
        blockedCountries: (before as { blockedCountries?: string[] }).blockedCountries ?? [],
      });
    }
  });

  it("an empty cart goes back to the cart without a notice", async () => {
    expect(await pay()).toBe("/es/cart");
  });

  describe("F-045 phase 2: store credit", () => {
    let email: string;
    let k = 0;
    const credit = (amount: number) =>
      payload.db.drizzle.transaction((tx) =>
        addMovement(tx, { email, amount, reason: "manual", comment: "test", author: "test" }),
      );
    const holds = async () =>
      (
        await payload.db.drizzle.execute<{ session_id: string; amount: number }>(
          sql`SELECT session_id, amount FROM credit_holds WHERE email = ${email} ORDER BY session_id`,
        )
      ).rows.map((row) => [row.session_id, Number(row.amount)]);
    const total = 2 * 2490 + 950 + 690 + 850;

    beforeEach(() => {
      email = `${tag}-${k++}@example.test`;
      signedIn.email = email;
    });

    it("CA-4: applies the credit as a one-use coupon and holds it while the session is open", async () => {
      await credit(3000);
      await fill();
      expect(await pay({ credit: "1" })).toBe("/es/checkout");
      const session = stripe.sessions.get("cs_test_fake1")!;
      expect(session.amount_total).toBe(total - 3000);
      expect(session.metadata).toMatchObject({ credit: "3000", credit_email: email });
      expect(session.params).toMatchObject({
        discounts: [{ coupon: "co_fake1" }],
        customer_email: email,
      });
      expect(stripe.coupons.get("co_fake1")).toMatchObject({
        amount_off: 3000,
        max_redemptions: 1,
      });
      expect(await holds()).toEqual([["cs_test_fake1", 3000]]);
      // Held, so neither another checkout nor the panel can spend it.
      expect(await availableCredit(payload, email)).toBe(0);
      expect(await availableCredit(payload, email, "cs_test_fake1")).toBe(3000);
      await expect(credit(-100)).rejects.toThrow(/reservados en un pago abierto/);

      // D-5: the same cart and the same credit reuse the session.
      expect(await pay({ credit: "1" })).toBe("/es/checkout");
      expect(stripe.state.created).toBe(1);
    });

    it("CA-4: unticked, the card pays everything and the old session gives its credit back", async () => {
      await credit(3000);
      await fill();
      await pay({ credit: "1" });
      expect(await pay()).toBe("/es/checkout");
      expect(stripe.state.created).toBe(2);
      expect(stripe.sessions.get("cs_test_fake2")!.amount_total).toBe(total);
      expect(stripe.sessions.get("cs_test_fake1")!.status).toBe("expired");
      expect(await holds()).toEqual([]);
    });

    it("CA-7: credit that covers the order makes it free; Stripe only takes the address", async () => {
      await credit(10_000);
      await fill();
      await pay({ credit: "1" });
      const session = stripe.sessions.get("cs_test_fake1")!;
      expect(session.amount_total).toBe(0);
      expect(session.metadata.credit).toBe(String(total));
      expect(await holds()).toEqual([["cs_test_fake1", total]]);
    });

    it("leaves Stripe at least 0.50 CHF to charge", async () => {
      await credit(total - 20);
      await fill();
      await pay({ credit: "1" });
      expect(stripe.sessions.get("cs_test_fake1")!.amount_total).toBe(50);
    });

    it("a guest never uses credit, whatever the form says", async () => {
      await credit(3000);
      signedIn.email = null;
      await fill();
      await pay({ credit: "1" });
      expect(stripe.sessions.get("cs_test_fake1")!.amount_total).toBe(total);
      expect(stripe.coupons.size).toBe(0);
    });
  });

  describe("F-060: reservations", () => {
    async function reservable() {
      const { productId, variantId } = await stocked(10, 1);
      await consume(payload, {
        variantId,
        quantity: 1,
        reason: "sale",
        refType: "order",
        refId: "0",
      });
      await payload.update({
        collection: "products",
        id: productId,
        data: { restockBy: "2099-04-01T12:00:00.000Z" },
        overrideAccess: true,
        context: { skipPublishCheck: true },
      });
      return variantId;
    }
    const cookie = (lines: Cart["lines"]) =>
      jar.set("cart", {
        value: serializeCart({ lines, country: "CH", packaging: null }),
        options: {},
      });

    afterEach(() => {
      signedIn.email = null;
    });

    it("CA-5: «Pagar» without an account asks for one and comes back to the cart", async () => {
      const variantId = await reservable();
      cookie([{ variantId, quantity: 2, seenPrice: 1000, reserve: true }]);
      const before = stripe.sessions.size;
      expect(await pay()).toBe(`/es/account?reserve=1&next=${encodeURIComponent("/es/cart")}`);
      expect(stripe.sessions.size).toBe(before);
    });

    it("CA-6, D-3: signed in, one session with both lines, the date and the email fixed", async () => {
      signedIn.email = `${tag}-Reserva@example.com`;
      const variantId = await reservable();
      const other = await stocked(20, 5);
      cookie([
        { variantId: other.variantId, quantity: 1, seenPrice: 2000 },
        { variantId, quantity: 2, seenPrice: 1000, reserve: true },
      ]);
      expect(await pay()).toBe("/es/checkout");
      const params = stripe.sessions.get(jar.get("checkout")!.value)!.params as {
        customer_email?: string;
        line_items: { price_data: { product_data: { metadata: Record<string, string> } } }[];
      };
      expect(params.customer_email).toBe(`${tag}-reserva@example.com`);
      expect(params.line_items.map((l) => l.price_data.product_data.metadata.pool)).toEqual([
        undefined,
        "reserve",
      ]);
      expect(params.line_items[1]?.price_data.product_data.metadata.until).toBe("2099-04-01");
    });

    it("D-2: stock that came back is shown on the cart before paying it as a purchase", async () => {
      const variantId = await reservable();
      await receiveLot(payload, admin, { variantId, code: "L2", quantity: 5 });
      cookie([{ variantId, quantity: 2, seenPrice: 1000, reserve: true }]);
      expect(await pay()).toBe("/es/cart?changed=1");
      // Seen and accepted: a guest pays it like anything in stock.
      expect(await pay({ seen: "1" })).toBe("/es/checkout");
    });
  });

  it("CA-7: the summary of a session, and nothing for one that is not ours", async () => {
    await fill();
    await pay();
    const session = stripe.sessions.get("cs_test_fake1")!;
    expect(await checkoutSummary("cs_test_fake1", sessions)).toMatchObject({
      outcome: "open",
      total: session.amount_total,
      locale: "es",
    });
    session.status = "complete";
    session.payment_status = "paid";
    expect((await checkoutSummary("cs_test_fake1", sessions))?.outcome).toBe("paid");
    expect(await checkoutSummary("cs_test_unknown", sessions)).toBeNull();
    expect(await checkoutSummary("not-a-session", sessions)).toBeNull();
    // The same Stripe account may serve another environment: its sessions are not ours.
    session.metadata = { ...session.metadata, site: "https://other.example" };
    expect(await checkoutSummary("cs_test_fake1", sessions)).toBeNull();
    session.metadata = {};
    expect(await checkoutSummary("cs_test_fake1", sessions)).toBeNull();
  });
});
