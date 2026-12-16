import { randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { deleteAccount, exportAccount } from "./account-data";
import type { Customer } from "./auth/customer";
import { noticesOf, openNoticeVariants, toggleNotice } from "./restock-notices";
import { adjustLot, consume, receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-063 against a real, migrated Postgres (CI's is not seeded: own fixtures). */
const tag = `rst${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;

async function customer(name: string, verified = true, locale = "de"): Promise<Customer> {
  const id = randomUUID();
  const email = `${tag}-${name}@example.com`;
  await payload.db.drizzle.execute(sql`
    INSERT INTO auth_user (id, name, email, email_verified, locale, created_at, updated_at)
    VALUES (${id}, 'Ana', ${email}, ${verified}, ${locale}, now(), now())`);
  return { id, name: "Ana", email, locale };
}

/** A published product with one active variant and no stock. */
async function soldOut(options: { restockType?: "limited"; kind?: "pack" } = {}) {
  const slug = `${tag}-p${n++}`;
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: {
      name: `${slug} jabón`,
      slug,
      status: "draft",
      restockType: options.restockType ?? "replenishable",
      ...(options.kind ? { kind: options.kind } : {}),
    } as never,
    overrideAccess: true,
  });
  await payload.update({
    collection: "products",
    id: product.id,
    locale: "de",
    data: { name: `${slug} Seife`, slug: `${slug}-de` },
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  const variant = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${slug}-sku`, price: 10, active: true },
    overrideAccess: true,
  });
  await payload.update({
    collection: "products",
    id: product.id,
    data: { status: "published" } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
  return { product: product.id, variant: variant.id, slug, sku: variant.sku };
}

async function restockEmails(to: string) {
  const { rows } = await payload.db.drizzle.execute<{
    idempotency_key: string;
    locale: string;
    data: { product: string; url: string };
  }>(sql`SELECT idempotency_key, locale, data FROM emails
         WHERE template = 'restock' AND "to" = ${to} ORDER BY id`);
  return rows;
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" LIKE ${`${tag}-%`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM auth_user WHERE email LIKE ${`${tag}-%`}`);
  await payload.destroy();
});

describe("back-in-stock notices (F-063)", () => {
  it("CA-1…CA-5: one open notice, one email in the account's language when stock returns", async () => {
    const item = await soldOut();
    const ana = await customer("ana");
    const ben = await customer("ben", true, "en");

    expect(await toggleNotice(payload, ana.id, item.variant)).toBe(true);
    expect(await toggleNotice(payload, ben.id, item.variant)).toBe(true);
    expect(await openNoticeVariants(payload, ana.id)).toEqual([item.variant]);
    // A second press cancels; a third opens it again (CA-3).
    expect(await toggleNotice(payload, ana.id, item.variant)).toBe(false);
    expect(await toggleNotice(payload, ana.id, item.variant)).toBe(true);

    await receiveLot(payload, admin, { variantId: item.variant, code: "L1", quantity: 3 });
    const [toAna] = await restockEmails(ana.email);
    expect(toAna?.locale).toBe("de");
    expect(toAna?.data.product).toBe(`${item.slug} Seife`);
    expect(toAna?.data.url).toMatch(
      new RegExp(`/de/produkte/${item.slug}-de\\?v=${item.sku.toUpperCase()}$`),
    );
    expect((await restockEmails(ben.email))[0]?.locale).toBe("en");

    // CA-5: the notice is closed and kept as sent; more stock sends nothing more.
    expect(await openNoticeVariants(payload, ana.id)).toEqual([]);
    const [notice] = await noticesOf(payload, ana.id, "de");
    expect(notice).toMatchObject({ product: `${item.slug} Seife`, slug: `${item.slug}-de` });
    expect(notice?.notifiedAt).not.toBeNull();
    await receiveLot(payload, admin, { variantId: item.variant, code: "L2", quantity: 2 });
    expect(await restockEmails(ana.email)).toHaveLength(1);

    // While in stock nobody can ask (CA-1).
    expect(await toggleNotice(payload, ana.id, item.variant)).toBe(false);
  });

  it("CA-4: a positive adjustment from 0 notifies; an expired lot does not", async () => {
    const item = await soldOut();
    const ana = await customer("adjust");
    await toggleNotice(payload, ana.id, item.variant);

    // Already expired on arrival: still 0 units to sell.
    await receiveLot(payload, admin, {
      variantId: item.variant,
      code: "OLD",
      quantity: 4,
      expiresAt: "2020-01-01",
    });
    expect(await restockEmails(ana.email)).toHaveLength(0);

    const lot = await receiveLot(payload, admin, {
      variantId: item.variant,
      code: "L1",
      quantity: 1,
    });
    expect(await restockEmails(ana.email)).toHaveLength(1);

    // Sold out again, asked again, back by an adjustment.
    await consume(payload, {
      variantId: item.variant,
      quantity: 1,
      reason: "sale",
      refType: "order",
    });
    expect(await toggleNotice(payload, ana.id, item.variant)).toBe(true);
    await adjustLot(payload, admin, {
      lotId: lot.lot.id,
      delta: 2,
      reason: "correction",
      comment: "Recuento",
    });
    expect(await restockEmails(ana.email)).toHaveLength(2);
  });

  it("CA-1, CA-2: no notices for limited editions, packs, unverified accounts or unknown variants", async () => {
    const ana = await customer("refused");
    const limited = await soldOut({ restockType: "limited" });
    expect(await toggleNotice(payload, ana.id, limited.variant)).toBe(false);
    const unverified = await customer("unverified", false);
    const item = await soldOut();
    expect(await toggleNotice(payload, unverified.id, item.variant)).toBe(false);
    expect(await toggleNotice(payload, ana.id, 987654321)).toBe(false);
    expect(await openNoticeVariants(payload, ana.id)).toEqual([]);
  });

  it("F-034 CA-7, CA-8: the export lists the notices and deleting the account removes them", async () => {
    const item = await soldOut();
    const ana = await customer("export");
    await toggleNotice(payload, ana.id, item.variant);
    const exported = await exportAccount(payload, ana, new Date());
    expect(exported.notices).toMatchObject([
      { product: `${item.slug} Seife`, variant: "", notifiedAt: null },
    ]);
    expect(exported.notices[0]?.createdAt).toMatch(/^\d{4}-/);
    await deleteAccount(payload, ana);
    const { rows } = await payload.db.drizzle.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM restock_notices WHERE user_id = ${ana.id}`,
    );
    expect(rows[0]?.count).toBe(0);
  });
});
