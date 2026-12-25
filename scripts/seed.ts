/**
 * Seeds test data (F-002 CA-7). Each feature extends this with its own collections.
 * Idempotent: safe to run on every preview deploy and locally.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";

import { contentLocales } from "../src/domain/products/readiness";
import { addMovement } from "../src/lib/credit";
import { recordHistory } from "../src/lib/order-management";
import { sell } from "../src/lib/packs";
import { lotsOf, receiveLot } from "../src/lib/stock";
import config from "../src/payload.config";
import {
  SEED_EDIT_ORDER_NUMBER,
  SEED_EXCHANGE_ORDER_NUMBER,
  SEED_LATE_ORDER_NUMBER,
  SEED_LATE_TOKEN,
  SEED_PAYMENT_AMOUNT,
  SEED_PAYMENT_ORDER_NUMBER,
  SEED_PAYMENT_TOKEN,
  SEED_ORDER_NUMBER,
  SEED_ORDER_TOKEN,
  SEED_CUSTOMER_EMAIL,
  SEED_SKU,
  LATE_DAY,
  type lateSample,
  lateSamples,
  seedBlog,
  seedLegal,
  seedPages,
  seedProduct,
  seedReservations,
  seedTaxonomy,
} from "./seed-data";

// Test data must never reach production: previews seed their own Neon branch (F-002 CA-2).
if (process.env.VERCEL_ENV === "production") {
  throw new Error("Refusing to seed: VERCEL_ENV is production.");
}

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
if (!email || !password) {
  throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required to seed.");
}

const payload = await getPayload({ config });

const existing = await payload.find({
  collection: "users",
  where: { email: { equals: email } },
  limit: 1,
});

if (existing.totalDocs === 0) {
  await payload.create({ collection: "users", data: { email, password } });
  payload.logger.info(`Seed: created test admin ${email}`);
} else {
  payload.logger.info(`Seed: test admin ${email} already exists`);
}

await seedCatalog(payload);
await seedCategoriesAndCollections(payload);
await seedLots(payload);
await seedOrder(payload);
await seedExchangeOrder(payload);
await seedEditOrder(payload);
await seedPaymentOrder(payload);
await seedReservationOrders(payload);
await seedLateOrders(payload);
await seedAlertEmail(payload);
await seedContentPages(payload);
await seedBlogPosts(payload);
await seedLegalPages(payload);
await seedCustomer(payload, password);

process.exit(0);

/**
 * F-007: a verified test customer for the E2E tests (CI and previews only, like the admin), with
 * the seed admin's password. Created through Better Auth, so its password is hashed the same way.
 */
async function seedCustomer(payload: Payload, secret: string) {
  const { rows } = await payload.db.drizzle.execute<{ id: string }>(
    sql`SELECT id FROM auth_user WHERE email = ${SEED_CUSTOMER_EMAIL}`,
  );
  if (rows.length === 0) {
    const { getAuth } = await import("../src/lib/auth/server");
    // Through Better Auth's own adapter: the password is hashed like any other, but the
    // environment's secret need not meet the 12-character rule of the shop's forms.
    const context = await (await getAuth()).$context;
    const user = await context.internalAdapter.createUser(
      { email: SEED_CUSTOMER_EMAIL, name: "Test", emailVerified: true, locale: "en" },
      { method: "email-password" },
    );
    await context.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: await context.password.hash(secret),
    });
  }
  await payload.db.drizzle.execute(
    sql`UPDATE auth_user SET email_verified = true WHERE email = ${SEED_CUSTOMER_EMAIL}`,
  );
  payload.logger.info(`Seed: test customer ${SEED_CUSTOMER_EMAIL} ready`);
}

function richText(text: string) {
  return {
    root: {
      type: "root",
      format: "" as const,
      indent: 0,
      version: 1,
      direction: "ltr" as const,
      children: [
        {
          type: "paragraph",
          format: "" as const,
          indent: 0,
          version: 1,
          direction: "ltr" as const,
          textFormat: 0,
          children: [
            { type: "text", text, format: 0, detail: 0, mode: "normal", style: "", version: 1 },
          ],
        },
      ],
    },
  };
}

/** F-010: one complete, published product in es, en and de, with category, variant and photo. */
async function seedCatalog(payload: Payload) {
  const existing = await payload.find({
    collection: "variants",
    where: { sku: { equals: SEED_SKU } },
    limit: 1,
  });
  if (existing.totalDocs > 0) {
    payload.logger.info("Seed: sample product already exists");
    return;
  }

  const p = seedProduct;
  const category = await payload.create({
    collection: "categories",
    locale: "es",
    data: { name: p.category.es, status: "draft", position: 0 },
  });
  const image = await payload.create({
    collection: "media",
    locale: "es",
    data: { alt: p.alt.es },
    filePath: path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../e2e/fixtures/sample-product.jpg",
    ),
  });
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: {
      name: p.name.es,
      status: "draft",
      restockType: "replenishable",
      categories: [category.id],
      gallery: [{ image: image.id }],
    },
  });
  for (const locale of contentLocales) {
    await payload.update({
      collection: "categories",
      id: category.id,
      locale,
      data: { name: p.category[locale] },
    });
    await payload.update({
      collection: "media",
      id: image.id,
      locale,
      data: { alt: p.alt[locale] },
    });
    await payload.update({
      collection: "products",
      id: product.id,
      locale,
      data: {
        name: p.name[locale],
        slug: p.slug[locale],
        shortDescription: p.shortDescription[locale],
        description: richText(p.description[locale]),
        usage: p.usage[locale],
        pao: p.pao[locale],
      },
    });
  }
  await payload.create({
    collection: "variants",
    data: { product: product.id, sku: SEED_SKU, price: p.price, active: true },
  });
  await payload.update({ collection: "products", id: product.id, data: { status: "published" } });
  payload.logger.info("Seed: created and published the sample product");
}

/**
 * F-012: the sample category published with its texts and banner, a published subcategory and a
 * published collection with the sample product. Each step checks first, so reruns change nothing.
 */
async function seedCategoriesAndCollections(payload: Payload) {
  const t = seedTaxonomy;
  const [category] = (
    await payload.find({
      collection: "categories",
      locale: "es",
      where: { slug: { equals: t.category.slug.es } },
      limit: 1,
      depth: 0,
    })
  ).docs;
  const [variant] = (
    await payload.find({
      collection: "variants",
      where: { sku: { equals: SEED_SKU } },
      limit: 1,
      depth: 0,
    })
  ).docs;
  if (!category || !variant) {
    payload.logger.warn("Seed: sample category or product missing, skipping F-012 data");
    return;
  }
  const productId = typeof variant.product === "object" ? variant.product.id : variant.product;
  const product = await payload.findByID({ collection: "products", id: productId, depth: 0 });
  const first = product.gallery?.[0]?.image;
  const headerImage = typeof first === "object" && first !== null ? first.id : first;

  // The migration publishes categories that already exist, so look at the texts, not the status.
  if (!category.description) {
    for (const locale of contentLocales) {
      await payload.update({
        collection: "categories",
        id: category.id,
        locale,
        data: { description: richText(t.category.description[locale]), headerImage },
      });
    }
  }
  if (category.status !== "published") {
    await payload.update({
      collection: "categories",
      id: category.id,
      data: { status: "published" },
    });
  }

  const subcategory = await payload.find({
    collection: "categories",
    locale: "es",
    where: { slug: { equals: t.subcategory.slug.es } },
    limit: 1,
    depth: 0,
  });
  if (subcategory.totalDocs === 0) {
    const created = await payload.create({
      collection: "categories",
      locale: "es",
      data: { name: t.subcategory.name.es, parent: category.id, status: "draft", position: 0 },
    });
    for (const locale of contentLocales) {
      await payload.update({
        collection: "categories",
        id: created.id,
        locale,
        data: { name: t.subcategory.name[locale], slug: t.subcategory.slug[locale] },
      });
    }
    await payload.update({
      collection: "categories",
      id: created.id,
      data: { status: "published" },
    });
  }

  const collection = await payload.find({
    collection: "product-collections",
    locale: "es",
    where: { slug: { equals: t.collection.slug.es } },
    limit: 1,
    depth: 0,
  });
  if (collection.totalDocs === 0) {
    const created = await payload.create({
      collection: "product-collections",
      locale: "es",
      data: { name: t.collection.name.es, status: "draft", products: [productId], headerImage },
    });
    for (const locale of contentLocales) {
      await payload.update({
        collection: "product-collections",
        id: created.id,
        locale,
        data: {
          name: t.collection.name[locale],
          slug: t.collection.slug[locale],
          description: richText(t.collection.description[locale]),
        },
      });
    }
    await payload.update({
      collection: "product-collections",
      id: created.id,
      data: { status: "published" },
    });
  }
  payload.logger.info("Seed: sample categories and collection ready");
}

/**
 * F-013: two lots of the sample variant, one expiring in six months and one that does not
 * expire, each with its receipt movement by the System. Skipped when the variant has lots.
 */
async function seedLots(payload: Payload) {
  const [variant] = (
    await payload.find({
      collection: "variants",
      where: { sku: { equals: SEED_SKU } },
      limit: 1,
      depth: 0,
    })
  ).docs;
  if (!variant) return;
  if ((await lotsOf(payload, variant.id)).length > 0) return;
  const inSixMonths = new Date();
  inSixMonths.setUTCMonth(inSixMonths.getUTCMonth() + 6);
  await receiveLot(payload, null, {
    variantId: variant.id,
    code: "SEED-A",
    quantity: 20,
    expiresAt: inSixMonths.toISOString().slice(0, 10),
  });
  await receiveLot(payload, null, { variantId: variant.id, code: "SEED-B", quantity: 10 });
  payload.logger.info("Seed: registered 2 lots of the sample variant");
}

/**
 * F-041 D-8: one shipped order of the sample product, with a parcel on its way, so «Mis pedidos»
 * can be opened by Lighthouse and the E2E tests. Written as the payment webhook writes orders
 * (plain SQL); it takes no stock. Skipped when it already exists.
 */
async function seedOrder(payload: Payload) {
  const db = payload.db.drizzle;
  const existing = await db.execute(sql`SELECT id FROM orders WHERE number = ${SEED_ORDER_NUMBER}`);
  if (existing.rows.length > 0) return;
  const found = await db.execute<{ id: number; image: number | null }>(sql`
    SELECT variants.id,
           (SELECT image_id FROM products_gallery
            WHERE _parent_id = variants.product_id ORDER BY _order LIMIT 1) AS image
    FROM variants WHERE sku = ${SEED_SKU}`);
  const variant = found.rows[0];
  if (!variant) return;

  const price = Math.round(seedProduct.price * 100);
  const lineId = "seed-order-line-1";
  const { rows } = await db.execute<{ id: number }>(sql`
    INSERT INTO orders
      (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
       refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
       country, stripe_session_id, access_token, updated_at, created_at)
    VALUES
      (${SEED_ORDER_NUMBER}, 'shipped', ${SEED_CUSTOMER_EMAIL}, 'en', ${price * 2}, 0, 0,
       790, ${price * 2 + 790}, 0, 'none', 'CHF', 'Sample Customer', 'Musterstrasse 1', '8000',
       'Zürich', 'CH', 'cs_test_seed_sample_order', ${SEED_ORDER_TOKEN}, now(), now())
    RETURNING id`);
  const orderId = Number(rows[0]!.id);
  await db.execute(sql`
    INSERT INTO orders_lines
      (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
       refunded_amount, variant_id, image_id)
    VALUES
      (1, ${orderId}, ${lineId}, ${seedProduct.name.en}, ${SEED_SKU}, 'product', 2, ${price},
       ${price}, 'shipped', 0, ${Number(variant.id)}, ${variant.image})`);
  await db.execute(sql`
    INSERT INTO orders_shipments
      (_order, _parent_id, id, carrier, tracking_number, tracking_url, paid_by_shop, line_ids,
       shipped_at, created_by)
    VALUES
      (1, ${orderId}, 'seed-order-parcel-1', 'Die Post', '99.00.000000.00000001',
       'https://example.com/track/99.00.000000.00000001', false,
       ${JSON.stringify([lineId])}::jsonb, now(), 'seed')`);
  await db.execute(sql`
    INSERT INTO orders_history (_order, _parent_id, id, "from", "to", "by", at)
    VALUES (1, ${orderId}, 'seed-order-history-1', NULL, 'paid', NULL, now()),
           (2, ${orderId}, 'seed-order-history-2', 'paid', 'shipped', 'seed', now())`);
  payload.logger.info(`Seed: sample order ${SEED_ORDER_NUMBER} with a parcel on its way`);
}

/** F-050: a page of each kind, published and without links in the menu or the footer. */
/**
 * F-044: a delivered order to Germany for the exchanges E2E test. Unlike the sample order, its
 * sale takes 2 units of the sample variant (FEFO, with their `sale` movements), so a returned
 * unit can go back to its lot. Skipped when it already exists.
 */
async function seedExchangeOrder(payload: Payload) {
  const db = payload.db.drizzle;
  const existing = await db.execute(
    sql`SELECT id FROM orders WHERE number = ${SEED_EXCHANGE_ORDER_NUMBER}`,
  );
  if (existing.rows.length > 0) return;
  const found = await db.execute<{ id: number }>(
    sql`SELECT id FROM variants WHERE sku = ${SEED_SKU}`,
  );
  const variant = found.rows[0];
  if (!variant) return;
  const price = Math.round(seedProduct.price * 100);
  const lineId = "seed-exchange-line-1";
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO orders
        (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
         refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
         country, stripe_session_id, access_token, updated_at, created_at)
      VALUES
        (${SEED_EXCHANGE_ORDER_NUMBER}, 'delivered', 'sample-exchange@example.com', 'de', ${price * 2},
         0, 0, 990, ${price * 2 + 990}, 0, 'none', 'CHF', 'Sample Customer', 'Hauptstrasse 1',
         '10115', 'Berlin', 'DE', 'cs_test_seed_exchange_order',
         'sample-exchange-token-only-for-test-data-02', now(), now())
      RETURNING id`);
    const orderId = Number(rows[0]!.id);
    await tx.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id)
      VALUES
        (1, ${orderId}, ${lineId}, ${seedProduct.name.de}, ${SEED_SKU}, 'product', 2, ${price},
         ${price}, 'shipped', 0, ${Number(variant.id)})`);
    const sold = await sell(
      payload,
      { variantId: Number(variant.id), quantity: 2, refId: String(orderId) },
      tx,
    );
    if (!sold.ok) throw new Error("Seed: no stock for the exchange order");
    await tx.execute(sql`
      INSERT INTO orders_shipments
        (_order, _parent_id, id, carrier, tracking_number, paid_by_shop, line_ids, shipped_at,
         delivered_at, created_by)
      VALUES
        (1, ${orderId}, 'seed-exchange-parcel-1', 'DHL', '00340434000000000001', false,
         ${JSON.stringify([lineId])}::jsonb, now(), now(), 'seed')`);
    const now = new Date();
    await recordHistory(tx, orderId, null, "paid", null, now);
    await recordHistory(tx, orderId, "paid", "shipped", "seed", now);
    await recordHistory(tx, orderId, "shipped", "delivered", "seed", now);
  });
  payload.logger.info(`Seed: delivered order ${SEED_EXCHANGE_ORDER_NUMBER} for exchanges`);
}

async function seedContentPages(payload: Payload) {
  const p = seedPages;
  const existing = await payload.find({
    collection: "pages",
    locale: "es",
    where: { slug: { equals: p.glossary.slug.es } },
    limit: 1,
    depth: 0,
  });
  if (existing.totalDocs > 0) return;

  const ingredient = await payload.create({
    collection: "ingredients",
    locale: "es",
    data: { name: p.ingredient.name.es, inci: p.ingredient.inci, status: "draft" },
  });
  const base = { status: "draft" as const, position: 0, showInFooter: false };
  const create = async (kind: "text" | "faq" | "glossary", name: string, slug: string) =>
    payload.create({ collection: "pages", locale: "es", data: { ...base, kind, name, slug } });
  const about = await create("text", p.about.name.es, p.about.slug.es);
  const faq = await create("faq", p.faq.name.es, p.faq.slug.es);
  const glossary = await create("glossary", p.glossary.name.es, p.glossary.slug.es);

  let row: string | null | undefined;
  for (const locale of contentLocales) {
    await payload.update({
      collection: "ingredients",
      id: ingredient.id,
      locale,
      data: { name: p.ingredient.name[locale], properties: p.ingredient.properties[locale] },
    });
    await payload.update({
      collection: "pages",
      id: about.id,
      locale,
      data: {
        name: p.about.name[locale],
        slug: p.about.slug[locale],
        content: richText(p.about.text[locale]),
      },
    });
    const saved = await payload.update({
      collection: "pages",
      id: faq.id,
      locale,
      data: {
        name: p.faq.name[locale],
        slug: p.faq.slug[locale],
        questions: [
          { id: row, question: p.faq.question[locale], answer: richText(p.faq.answer[locale]) },
        ],
      },
    });
    // The same question in every language, not one more per language.
    row = saved.questions?.[0]?.id;
    await payload.update({
      collection: "pages",
      id: glossary.id,
      locale,
      data: { name: p.glossary.name[locale], slug: p.glossary.slug[locale] },
    });
  }
  await payload.update({
    collection: "ingredients",
    id: ingredient.id,
    data: { status: "published" },
  });
  for (const { id } of [about, faq, glossary]) {
    await payload.update({ collection: "pages", id, data: { status: "published" } });
  }
  payload.logger.info("Seed: sample content pages ready");
}

/** F-051: the blog's topics and a sample article about the sample product, published. */
async function seedBlogPosts(payload: Payload) {
  const b = seedBlog;
  const existing = await payload.find({
    collection: "posts",
    locale: "es",
    where: { slug: { equals: b.post.slug.es } },
    limit: 1,
    depth: 0,
  });
  if (existing.totalDocs > 0) return;

  const [product, image] = await Promise.all([
    payload.find({
      collection: "products",
      locale: "es",
      where: { slug: { equals: seedProduct.slug.es } },
      limit: 1,
      depth: 0,
    }),
    payload.find({
      collection: "media",
      locale: "es",
      where: { alt: { equals: seedProduct.alt.es } },
      limit: 1,
      depth: 0,
    }),
  ]);
  const topics: number[] = [];
  for (const topic of b.topics) {
    const doc = await payload.create({
      collection: "post-topics",
      locale: "es",
      data: { name: topic.name.es, slug: topic.slug.es, status: "draft", position: topics.length },
    });
    for (const locale of contentLocales) {
      await payload.update({
        collection: "post-topics",
        id: doc.id,
        locale,
        data: { name: topic.name[locale], slug: topic.slug[locale] },
      });
    }
    await payload.update({ collection: "post-topics", id: doc.id, data: { status: "published" } });
    topics.push(doc.id);
  }
  const post = await payload.create({
    collection: "posts",
    locale: "es",
    data: {
      name: b.post.name.es,
      slug: b.post.slug.es,
      status: "draft",
      topics: topics.slice(1, 2),
      image: image.docs[0]?.id,
      products: product.docs.map((doc) => doc.id),
    },
  });
  for (const locale of contentLocales) {
    await payload.update({
      collection: "posts",
      id: post.id,
      locale,
      data: {
        name: b.post.name[locale],
        slug: b.post.slug[locale],
        excerpt: b.post.excerpt[locale],
        content: richText(b.post.text[locale]),
      },
    });
  }
  await payload.update({
    collection: "posts",
    id: post.id,
    data: { status: "published", publishedAt: "2026-12-01T08:00:00.000Z" },
  });
  payload.logger.info("Seed: blog topics and sample article ready");
}

/** F-053: sample legal pages (impressum, terms, privacy), published with a version. */
async function seedLegalPages(payload: Payload) {
  const l = seedLegal;
  for (const page of l.pages) {
    const existing = await payload.find({
      collection: "pages",
      locale: "es",
      where: { slug: { equals: page.slug.es } },
      limit: 1,
      depth: 0,
    });
    if (existing.totalDocs > 0) continue;
    const doc = await payload.create({
      collection: "pages",
      locale: "es",
      data: {
        kind: "legal",
        legal: page.legal,
        legalVersion: l.version,
        legalDate: l.date,
        name: page.name.es,
        slug: page.slug.es,
        status: "draft",
        position: 0,
        showInFooter: false,
      },
    });
    for (const locale of contentLocales) {
      await payload.update({
        collection: "pages",
        id: doc.id,
        locale,
        data: {
          name: page.name[locale],
          slug: page.slug[locale],
          content: richText(l.text[locale]),
        },
      });
    }
    await payload.update({ collection: "pages", id: doc.id, data: { status: "published" } });
  }
  payload.logger.info("Seed: sample legal pages ready");
}

/**
 * F-042: a paid order to Zürich, not shipped yet, whose sale took 2 units of the sample variant.
 * The edit E2E test changes its address back and forth. Skipped when it already exists.
 */
/** F-042: an older paid order of the test customer whose edit still has to be paid. */
async function seedPaymentOrder(payload: Payload) {
  const db = payload.db.drizzle;
  const existing = await db.execute(
    sql`SELECT id FROM orders WHERE number = ${SEED_PAYMENT_ORDER_NUMBER}`,
  );
  if (existing.rows.length > 0) return;
  const found = await db.execute<{ id: number }>(
    sql`SELECT id FROM variants WHERE sku = ${SEED_SKU}`,
  );
  const variant = found.rows[0];
  if (!variant) return;
  const price = Math.round(seedProduct.price * 100);
  // Older than the customer's other order, so that one stays the latest in the account.
  const placed = "2026-01-15T10:00:00.000Z";
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO orders
        (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
         refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
         country, stripe_session_id, access_token, updated_at, created_at)
      VALUES
        (${SEED_PAYMENT_ORDER_NUMBER}, 'paid', ${SEED_CUSTOMER_EMAIL}, 'es', ${price}, 0, 0,
         790, ${price + 790}, 0, 'none', 'CHF', 'Sample Customer', 'Musterstrasse 4', '8000',
         'Zürich', 'CH', 'cs_test_seed_payment_order', 'sample-payment-order-token-for-test-data-04',
         ${placed}, ${placed})
      RETURNING id`);
    const orderId = Number(rows[0]!.id);
    await tx.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id)
      VALUES
        (1, ${orderId}, 'seed-payment-line-1', ${seedProduct.name.es}, ${SEED_SKU}, 'product', 1,
         ${price}, ${price}, 'allocated', 0, ${Number(variant.id)})`);
    await recordHistory(tx, orderId, null, "paid", null, new Date(placed));
    await tx.execute(sql`
      INSERT INTO order_payments
        (order_id, edit, email, amount, credit_used, status, token, expires_at, snapshot,
         updated_at, created_at)
      VALUES (${orderId}, 'seed-payment-edit', ${SEED_CUSTOMER_EMAIL}, ${SEED_PAYMENT_AMOUNT}, 0,
        'pending', ${SEED_PAYMENT_TOKEN}, '2099-12-31T00:00:00.000Z',
        ${JSON.stringify({ order: {}, lines: [], added: [], removed: [], sold: [] })}::jsonb,
        now(), now())`);
  });
  payload.logger.info(`Seed: order ${SEED_PAYMENT_ORDER_NUMBER} with a pending edit payment`);
}

async function seedEditOrder(payload: Payload) {
  const db = payload.db.drizzle;
  const existing = await db.execute(
    sql`SELECT id FROM orders WHERE number = ${SEED_EDIT_ORDER_NUMBER}`,
  );
  if (existing.rows.length > 0) return;
  const found = await db.execute<{ id: number }>(
    sql`SELECT id FROM variants WHERE sku = ${SEED_SKU}`,
  );
  const variant = found.rows[0];
  if (!variant) return;
  const price = Math.round(seedProduct.price * 100);
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO orders
        (number, status, email, locale, subtotal, discount, packaging_amount, shipping, total,
         refunded, refund_status, currency, shipping_name, address_line1, postal_code, city,
         country, stripe_session_id, access_token, updated_at, created_at)
      VALUES
        (${SEED_EDIT_ORDER_NUMBER}, 'paid', 'sample-edit@example.com', 'es', ${price * 2}, 0, 0,
         790, ${price * 2 + 790}, 0, 'none', 'CHF', 'Sample Customer', 'Musterstrasse 3', '8000',
         'Zürich', 'CH', 'cs_test_seed_edit_order', 'sample-edit-token-only-for-test-data-003',
         now(), now())
      RETURNING id`);
    const orderId = Number(rows[0]!.id);
    await tx.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id)
      VALUES
        (1, ${orderId}, 'seed-edit-line-1', ${seedProduct.name.es}, ${SEED_SKU}, 'product', 2,
         ${price}, ${price}, 'allocated', 0, ${Number(variant.id)})`);
    const sold = await sell(
      payload,
      { variantId: Number(variant.id), quantity: 2, refId: String(orderId) },
      tx,
    );
    if (!sold.ok) throw new Error("Seed: no stock for the edit order");
    await recordHistory(tx, orderId, null, "paid", null, new Date());
  });
  payload.logger.info(`Seed: paid order ${SEED_EDIT_ORDER_NUMBER} for order edits`);
}

/**
 * F-062: three paid reservations of a draft product, for the reservations panel. The one at risk
 * is moved to three days ahead on every run, so it stays at risk.
 */
async function seedReservationOrders(payload: Payload) {
  const db = payload.db.drizzle;
  const { busy, large, orders, name, slug } = seedReservations;
  const { rows: found } = await db.execute<{ id: number; sku: string }>(
    sql`SELECT id, sku FROM variants WHERE sku IN (${busy.sku}, ${large.sku})`,
  );
  const variants = new Map(found.map((row) => [row.sku, Number(row.id)]));
  if (variants.size === 0) {
    const product = await payload.create({
      collection: "products",
      locale: "es",
      data: {
        name,
        slug,
        status: "draft",
        restockType: "replenishable",
        options: [{ attribute: "size", values: [{ label: busy.size }, { label: large.size }] }],
      },
    });
    for (const { sku, size } of [busy, large]) {
      const variant = await payload.create({
        collection: "variants",
        data: { product: product.id, sku, size: size.replace(" ", "-"), price: 10, active: true },
      });
      variants.set(sku, variant.id);
    }
  }
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const wanted = [
    { number: orders.overdue, sku: busy.sku, units: 2, at: "2026-01-10", until: "2026-02-01" },
    { number: orders.atRisk, sku: busy.sku, units: 1, at: "2026-01-11", until: soon },
    { number: orders.onTime, sku: large.sku, units: 5, at: "2026-01-12", until: "2099-01-01" },
  ];
  for (const { number, sku, units, at, until } of wanted) {
    const lineId = `seed-reservation-${number}`;
    const placed = `${at}T10:00:00.000Z`;
    const latest = `${until.slice(0, 10)}T12:00:00.000Z`;
    await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO orders
          (number, status, kind, email, locale, subtotal, discount, packaging_amount, shipping,
           total, refunded, refund_status, currency, shipping_name, address_line1, postal_code,
           city, country, stripe_session_id, access_token, updated_at, created_at)
        SELECT ${number}, 'reserved', 'reservation', 'sample-reservation@example.com', 'es',
           ${units * 1000}, 0, 0, 0, ${units * 1000}, 0, 'none', 'CHF', 'Sample Customer',
           'Musterstrasse 5', '8000', 'Zürich', 'CH', ${`cs_test_seed_${number}`},
           ${`sample-reservation-token-for-test-data-${number}`}, ${placed}, ${placed}
        WHERE NOT EXISTS (SELECT 1 FROM orders WHERE number = ${number})
        RETURNING id`);
      if (!rows[0]) {
        await tx.execute(
          sql`UPDATE orders_lines SET reserved_until = ${latest} WHERE id = ${lineId}`,
        );
        return;
      }
      await tx.execute(sql`
        INSERT INTO orders_lines
          (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
           refunded_amount, variant_id, reserved_until)
        VALUES (1, ${Number(rows[0].id)}, ${lineId}, ${name}, ${sku}, 'product', ${units}, 1000,
           1000, 'reserved', 0, ${variants.get(sku)!}, ${latest})`);
      await recordHistory(tx, Number(rows[0].id), null, "reserved", null, new Date(placed));
    });
  }
  payload.logger.info("Seed: reservations for the panel ready");
}

/** F-061: the overdue reservations of `SEED_LATE_ORDER_NUMBER` and `lateSamples`. */
async function seedLateOrders(payload: Payload) {
  const db = payload.db.drizzle;
  const variantOf = async ({ slug, sku, name }: ReturnType<typeof lateSample>) => {
    const { rows } = await db.execute<{ id: number }>(
      sql`SELECT id FROM variants WHERE sku = ${sku}`,
    );
    if (rows[0]) return Number(rows[0].id);
    const product = await payload.create({
      collection: "products",
      locale: "es",
      data: { name, slug, status: "draft", restockType: "replenishable" },
    });
    const created = await payload.create({
      collection: "variants",
      data: { product: product.id, sku, price: 10, active: true },
    });
    return created.id;
  };

  const account = lateSamples[0]!;
  await seedLateOrder(payload, {
    ...account,
    email: SEED_CUSTOMER_EMAIL,
    number: SEED_LATE_ORDER_NUMBER,
    variant: await variantOf(account),
  });
  await db.execute(sql`
    INSERT INTO reservation_choices (order_id, line_id, until, token, request_id)
    SELECT _parent_id, id, ${LATE_DAY}::date, ${SEED_LATE_TOKEN}, gen_random_uuid()
    FROM orders_lines WHERE id = ${`seed-reservation-${SEED_LATE_ORDER_NUMBER}`}`);

  for (const sample of lateSamples.slice(1)) {
    const variant = await variantOf(sample);
    for (const email of [sample.cancel, sample.wait]) {
      await seedLateOrder(payload, { ...sample, email, variant });
    }
  }
  payload.logger.info("Seed: overdue reservations ready");
}

/**
 * One order still reserved past its date, with nobody asked yet: the one of an earlier run goes
 * back to that, or a new one is made when it was refunded.
 */
async function seedLateOrder(
  payload: Payload,
  sample: { email: string; number?: string; name: string; sku: string; variant: number },
) {
  const { email, name, sku, variant } = sample;
  const until = `${LATE_DAY}T12:00:00.000Z`;
  const placed = new Date("2026-01-09T10:00:00.000Z");
  const [price, shipping] = [1000, 790];
  const total = price + shipping;
  await payload.db.drizzle.transaction(async (tx) => {
    const { rows: waiting } = await tx.execute<{ id: number }>(sql`
      SELECT id FROM orders
      WHERE email = ${email} AND status = 'reserved' AND kind = 'reservation'
        AND EXISTS (SELECT 1 FROM orders_lines WHERE _parent_id = orders.id AND variant_id = ${variant})`);
    if (waiting[0]) {
      const id = Number(waiting[0].id);
      await tx.execute(sql`DELETE FROM reservation_choices WHERE order_id = ${id}`);
      await tx.execute(sql`
        DELETE FROM emails WHERE order_id = ${id}
          AND template IN ('reservation-overdue', 'reservation-new-date')`);
      await tx.execute(
        sql`UPDATE orders_lines SET reserved_until = ${until} WHERE _parent_id = ${id}`,
      );
      return;
    }
    const { rows: last } = await tx.execute<{ number: string | null }>(
      sql`SELECT max(number) AS number FROM orders WHERE number LIKE 'SJ-0000-1%'`,
    );
    const number = sample.number ?? `SJ-0000-${Number(last[0]?.number?.slice(-6) ?? 100_000) + 1}`;
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO orders
        (number, status, kind, email, locale, subtotal, discount, packaging_amount, shipping,
         total, credit, refunded, refund_status, currency, shipping_name, address_line1,
         postal_code, city, country, stripe_session_id, access_token, updated_at, created_at)
      VALUES (${number}, 'reserved', 'reservation', ${email}, 'en', ${price}, 0, 0, ${shipping},
        ${total}, ${total}, 0, 'none', 'CHF', 'Sample Customer', 'Musterstrasse 5', '8000',
        'Zürich', 'CH', ${`cs_test_seed_${number}`},
        ${`sample-reservation-token-for-test-data-${number}`}, ${placed.toISOString()},
        ${placed.toISOString()})
      RETURNING id`);
    const id = Number(rows[0]!.id);
    await tx.execute(sql`
      INSERT INTO orders_lines
        (_order, _parent_id, id, name, sku, kind, quantity, unit_price, original_price, status,
         refunded_amount, variant_id, reserved_until)
      VALUES (1, ${id}, ${`seed-reservation-${number}`}, ${name}, ${sku}, 'product', 1, ${price},
         ${price}, 'reserved', 0, ${variant}, ${until})`);
    // What the order was paid with, so that the refund finds it.
    const credit = { email, author: "Seed", at: placed };
    await addMovement(tx, { ...credit, amount: total, reason: "manual", comment: "Test data" });
    await addMovement(tx, { ...credit, amount: -total, reason: "purchase", orderId: id });
    await recordHistory(tx, id, null, "reserved", null, placed);
  });
}

/** F-014: someone to write the shop's own emails to (the daily digest), unless there is already. */
async function seedAlertEmail(payload: Payload) {
  const settings = await payload.findGlobal({ slug: "settings", depth: 0 });
  if (settings.contactEmail || (settings.alertEmails ?? []).length > 0) return;
  await payload.updateGlobal({
    slug: "settings",
    data: { alertEmails: [{ email: "sample-shop@example.com" }] },
  });
}
