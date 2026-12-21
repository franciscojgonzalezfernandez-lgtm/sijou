import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { type Address, MAX_ADDRESSES } from "@/domain/account/address";
import { EMPTY_CART } from "@/domain/cart/cart";
import config from "@/payload.config";

import {
  accountOrders,
  deleteAccount,
  exportAccount,
  repeatOrder,
  saveAccountLocale,
} from "./account-data";
import type { Customer } from "./auth/customer";
import { addressesOf, deleteAddress, makeDefaultAddress, saveAddress } from "./addresses";
import { myOrders } from "./my-orders";
import { receiveLot } from "./stock";
import { toggleWish, wishedIds, wishlist } from "./wishlist";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-034 against a real, migrated and seeded Postgres. */
const tag = `acc${Date.now()}${Math.floor(Math.random() * 1e6)}`;
let payload: Payload;
let n = 0;
let seedVariant = 0;
let seedProduct = 0;

async function customer(name: string): Promise<Customer> {
  const id = randomUUID();
  const email = `${tag}-${name}@example.com`;
  await payload.db.drizzle.execute(sql`
    INSERT INTO auth_user (id, name, email, email_verified, locale, created_at, updated_at)
    VALUES (${id}, 'Ana', ${email}, true, 'de', now(), now())`);
  await payload.db.drizzle.execute(sql`
    INSERT INTO auth_session (id, expires_at, token, created_at, updated_at, user_id)
    VALUES (${randomUUID()}, now() + interval '1 day', ${randomUUID()}, now(), now(), ${id})`);
  return { id, name: "Ana", email, locale: "de" };
}

/** A paid order as the webhook writes it, with one product line per variant given. */
async function order(email: string, variants: number[], created = new Date()) {
  const number = `T-${tag}-${n++}`;
  const token = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, phone, stripe_session_id, access_token, updated_at, created_at)
    VALUES
      (${number}, 'shipped', ${email}, 'es', 2000, 0, 0, 790, 2790, 0, 'none', 'CHF',
       'Ana Muster', 'Bahnhofweg 9', '3000', 'Bern', 'CH', '+41 79 000 00 00',
       ${`cs_test_${number}`}, ${token}, ${created.toISOString()}, ${created.toISOString()})
    RETURNING id`);
  const id = Number(rows[0]!.id);
  for (const [index, variant] of variants.entries()) {
    await payload.db.drizzle.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id)
      VALUES
        (${index + 1}, ${id}, ${randomUUID()}, ${`Seife ${variant}`}, 'SKU', 'product', 1, 1000,
         1000, 'shipped', 0, ${variant})`);
  }
  await payload.db.drizzle.execute(sql`
    INSERT INTO orders_shipments (_order, _parent_id, id, carrier, tracking_number, shipped_at)
    VALUES (1, ${id}, ${randomUUID()}, 'Post CH', '99.00.123', now())`);
  return { id, number, token };
}

beforeAll(async () => {
  payload = await getPayload({ config });
  // A published product with one variant in stock: CI's database is migrated, not seeded.
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} soap`, slug: `${tag}-soap`, status: "draft" } as never,
    overrideAccess: true,
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-sku`, price: 10, active: true },
    overrideAccess: true,
  });
  await receiveLot(
    payload,
    { id: 1, email: "admin@example.test" },
    {
      variantId: variant.id,
      code: "L1",
      quantity: 5,
    },
  );
  await payload.update({
    collection: "products",
    id: product.id,
    data: { status: "published" } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  seedVariant = variant.id;
  seedProduct = product.id;
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM orders WHERE number LIKE ${`T-${tag}-%`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM auth_user WHERE email LIKE ${`${tag}-%`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" LIKE ${`${tag}-%`}`);
  await payload.destroy();
});

describe("customer account (F-034)", () => {
  it("CA-1, CA-9: the history holds every order of the email, guest ones too, newest first", async () => {
    const ana = await customer("history");
    const old = await order(ana.email.toUpperCase(), [seedVariant], new Date("2026-01-01"));
    const recent = await order(ana.email, [seedVariant]);
    const other = await customer("other");
    await order(other.email, [seedVariant]);

    const orders = await accountOrders(payload, ana);
    expect(orders.map((own) => own.number)).toEqual([recent.number, old.number]);
    expect(orders[0]).toMatchObject({
      total: 2790,
      currency: "CHF",
      status: "shipped",
      parcels: [{ carrier: "Post CH", trackingNumber: "99.00.123" }],
    });
    expect(await accountOrders(payload, { ...other, email: `${tag}-nobody@example.com` })).toEqual(
      [],
    );
  });

  it("CA-4, plan D-2: repeats an own order with what is still sold, and never someone else's", async () => {
    const ana = await customer("repeat");
    const own = await order(ana.email, [seedVariant, 99_999_999]);
    const theirs = await order(`${tag}-stranger@example.com`, [seedVariant]);

    const result = await repeatOrder(payload, ana, own.number, EMPTY_CART, "es");
    expect(result?.added).toEqual([`Seife ${seedVariant}`]);
    expect(result?.missing).toEqual(["Seife 99999999"]);
    expect(result?.cart.lines).toMatchObject([{ variantId: seedVariant, quantity: 1 }]);
    expect(await repeatOrder(payload, ana, theirs.number, EMPTY_CART, "es")).toBeNull();
  });

  it("CA-5: saves the language of the account's emails", async () => {
    const ana = await customer("locale");
    await saveAccountLocale(payload, ana, "en");
    const { rows } = await payload.db.drizzle.execute<{ locale: string }>(
      sql`SELECT locale FROM auth_user WHERE id = ${ana.id}`,
    );
    expect(rows[0]?.locale).toBe("en");
  });

  it("CA-7: the export holds the profile and the orders, and no secret", async () => {
    const ana = await customer("export");
    const own = await order(ana.email, [seedVariant]);
    const document = await exportAccount(payload, ana, new Date("2026-12-16T10:00:00Z"));
    expect(document).toMatchObject({
      version: 2,
      exportedAt: "2026-12-16T10:00:00.000Z",
      profile: { name: "Ana", email: ana.email, locale: "de" },
      orders: [
        {
          number: own.number,
          total: 2790,
          shipping: { name: "Ana Muster", city: "Bern", phone: "+41 79 000 00 00" },
          lines: [{ name: `Seife ${seedVariant}`, quantity: 1, unitPrice: 1000 }],
          parcels: [{ carrier: "Post CH" }],
        },
      ],
    });
    expect(JSON.stringify(document)).not.toContain(own.token);
  });

  it("CA-8: deleting keeps the orders without personal data and removes the account", async () => {
    const ana = await customer("delete");
    const own = await order(ana.email, [seedVariant]);
    await payload.db.drizzle.execute(sql`
      INSERT INTO emails (template, status, "to", locale, idempotency_key, data, updated_at,
                          created_at)
      VALUES ('order-confirmation', 'sent', ${ana.email}, 'de', ${`${tag}-mail`},
              '{"name":"Ana"}'::jsonb, now(), now())`);

    await deleteAccount(payload, ana);

    const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(sql`
      SELECT email, shipping_name, address_line1, city, phone, postal_code, country, total,
             access_token
      FROM orders WHERE id = ${own.id}`);
    expect(rows[0]).toMatchObject({
      email: `borrado-${own.id}@invalid`,
      shipping_name: "—",
      address_line1: "—",
      city: "—",
      phone: null,
      postal_code: "3000",
      country: "CH",
    });
    expect(rows[0]?.access_token).not.toBe(own.token);
    expect(await myOrders(payload, own.token)).toBeNull();
    const { rows: users } = await payload.db.drizzle.execute<{ count: number }>(sql`
      SELECT (SELECT count(*) FROM auth_user WHERE id = ${ana.id})::int
           + (SELECT count(*) FROM auth_session WHERE user_id = ${ana.id})::int AS count`);
    expect(users[0]?.count).toBe(0);
    const { rows: mails } = await payload.db.drizzle.execute<{ to: string; data: unknown }>(
      sql`SELECT "to", data FROM emails WHERE idempotency_key = ${`${tag}-mail`}`,
    );
    expect(mails).toEqual([{ to: "borrado@invalid", data: null }]);
    await payload.db.drizzle.execute(
      sql`DELETE FROM emails WHERE idempotency_key = ${`${tag}-mail`}`,
    );
  });

  it("CA-3: the wishlist saves, marks and forgets products", async () => {
    const ana = await customer("wish");
    const hidden = await payload.create({
      collection: "products",
      locale: "es",
      data: { name: `${tag} draft`, slug: `${tag}-draft`, status: "draft" } as never,
      overrideAccess: true,
    });

    expect(await toggleWish(payload, ana.id, seedProduct)).toBe(true);
    // A product the shop does not show cannot be added.
    expect(await toggleWish(payload, ana.id, hidden.id)).toBe(false);
    expect(await wishedIds(payload, ana.id)).toEqual([seedProduct]);
    expect(await wishlist(payload, ana.id, "es")).toEqual([
      { id: seedProduct, name: `${tag} soap`, slug: `${tag}-soap`, status: "available" },
    ]);

    // Hidden after saving: listed, not linked, marked.
    await payload.update({
      collection: "products",
      id: seedProduct,
      data: { status: "draft" } as never,
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });
    expect(await wishlist(payload, ana.id, "es")).toMatchObject([
      { id: seedProduct, slug: null, status: "unavailable" },
    ]);
    await payload.update({
      collection: "products",
      id: seedProduct,
      data: { status: "published" } as never,
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });

    // A second click removes it; deleting the account removes the list.
    expect(await toggleWish(payload, ana.id, seedProduct)).toBe(false);
    expect(await wishedIds(payload, ana.id)).toEqual([]);
    await toggleWish(payload, ana.id, seedProduct);
    const exported = await exportAccount(payload, ana, new Date());
    expect(exported.wishlist.map((wish) => wish.name)).toEqual([`${tag} soap`]);
    expect(exported.wishlist[0]?.savedAt).toMatch(/^\d{4}-/);
    await deleteAccount(payload, ana);
    const { rows } = await payload.db.drizzle.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM wishlist WHERE user_id = ${ana.id}`,
    );
    expect(rows[0]?.count).toBe(0);
  });

  it("CA-2: saves, edits, chooses the default and deletes addresses, only the account's own", async () => {
    const ana = await customer("addr");
    const bob = await customer("addr-other");
    const home: Address = {
      name: "Ana Muster",
      company: null,
      line1: "Bahnhofweg 9",
      line2: null,
      postalCode: "3000",
      city: "Bern",
      country: "CH",
      phone: null,
    };
    const work: Address = { ...home, company: "Sijou GmbH", line1: "Marktgasse 1" };
    const add = (address: Address, makeDefault = false) =>
      saveAddress(payload, ana.id, address, { id: null, makeDefault });

    // The first one is the default even when the box was not ticked.
    expect(await add(home)).toBe("saved");
    expect(await add(work)).toBe("saved");
    let saved = await addressesOf(payload, ana.id);
    expect(saved.map((a) => [a.line1, a.isDefault])).toEqual([
      ["Bahnhofweg 9", true],
      ["Marktgasse 1", false],
    ]);
    const [first, second] = saved as [(typeof saved)[0], (typeof saved)[0]];

    // Editing; another account can neither edit nor see it.
    expect(
      await saveAddress(
        payload,
        ana.id,
        { ...work, city: "Thun" },
        {
          id: second.id,
          makeDefault: false,
        },
      ),
    ).toBe("saved");
    expect(await saveAddress(payload, bob.id, home, { id: second.id, makeDefault: false })).toBe(
      "gone",
    );
    expect(await addressesOf(payload, bob.id)).toEqual([]);
    await makeDefaultAddress(payload, bob.id, second.id);
    await deleteAddress(payload, bob.id, second.id);

    // Choosing another default takes the mark from the first.
    await makeDefaultAddress(payload, ana.id, second.id);
    saved = await addressesOf(payload, ana.id);
    expect(saved.map((a) => [a.id, a.city, a.isDefault])).toEqual([
      [second.id, "Thun", true],
      [first.id, "Bern", false],
    ]);

    // Deleting the default hands the mark to the one left.
    await deleteAddress(payload, ana.id, second.id);
    saved = await addressesOf(payload, ana.id);
    expect(saved.map((a) => [a.id, a.isDefault])).toEqual([[first.id, true]]);

    // A new address asked as default takes the mark at once.
    await add(work, true);
    saved = await addressesOf(payload, ana.id);
    expect(saved.filter((a) => a.isDefault).map((a) => a.line1)).toEqual(["Marktgasse 1"]);

    // At most MAX_ADDRESSES.
    for (let i = saved.length; i < MAX_ADDRESSES; i++) expect(await add(home)).toBe("saved");
    expect(await add(home)).toBe("full");

    // CA-7: in the export, without ids; CA-8: gone with the account.
    const exported = await exportAccount(payload, ana, new Date());
    expect(exported.addresses).toHaveLength(MAX_ADDRESSES);
    expect(exported.addresses[0]).toMatchObject({ line1: "Marktgasse 1", isDefault: true });
    expect(exported.addresses[0]).not.toHaveProperty("id");
    await deleteAccount(payload, ana);
    expect(await addressesOf(payload, ana.id)).toEqual([]);
    await deleteAccount(payload, bob);
  });
});
