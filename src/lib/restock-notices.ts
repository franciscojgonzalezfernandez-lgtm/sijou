import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { zurichToday } from "@/domain/stock/lots";
import { canSubscribe, MAX_OPEN_NOTICES } from "@/domain/stock/restock";
import { serverEnv } from "@/env";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { routing } from "@/i18n/routing";
import type { Product, Variant } from "@/payload-types";

import { enqueueEmail } from "./email/outbox";
import type { Tx } from "./stock";

/**
 * F-063: «Avísame cuando vuelva». Accounts by id from the session (plan D-1, D-2). No
 * `server-only` and no Next.js navigation: `src/lib/stock.ts` calls `notifyRestocked`, and the
 * seed script runs it.
 */

/**
 * Plan D-3: units of a variant's lots that have not expired, read in `db` (a transaction too).
 * F-014 D-3: normal stock only, without lots on offer.
 */
export async function unitsAvailable(db: Pick<Tx, "execute">, variantId: number): Promise<number> {
  const { rows } = await db.execute<{ units: number | string | null }>(sql`
    SELECT coalesce(sum(quantity_available), 0) AS units FROM lots
    WHERE variant_id = ${variantId} AND offer_since IS NULL
      AND (expires_at IS NULL
           OR (expires_at AT TIME ZONE 'Europe/Zurich')::date >= ${zurichToday()}::date)`);
  return Number(rows[0]?.units ?? 0);
}

/** The catalogue is written in Spanish first (the admin's language). */
const CONTENT_LOCALE: Locale = "es";

/** The product page in one language (`localePrefix: "always"`). */
function productPath(locale: Locale, slug: string): string {
  const pattern = routing.pathnames["/products/[slug]"][locale];
  return `/${locale}${pattern.replace("[slug]", encodeURIComponent(slug))}`;
}

/** «50 ml, Lavender», from the product's options in one language. */
export function variantLabel(product: Pick<Product, "options">, variant: Partial<Variant>): string {
  return (product.options ?? [])
    .flatMap((option) => {
      const code = variant[option.attribute];
      const value = (option.values ?? []).find((v) => v.code && v.code === code);
      return value?.label ? [value.label] : [];
    })
    .join(", ");
}

async function target(payload: Payload, variantId: number) {
  const variant = await payload.findByID({
    collection: "variants",
    id: variantId,
    depth: 0,
    disableErrors: true,
    select: { product: true, active: true },
  });
  if (!variant) return null;
  const productId =
    typeof variant.product === "object" && variant.product !== null
      ? variant.product.id
      : variant.product;
  const product = await payload.findByID({
    collection: "products",
    id: productId,
    depth: 0,
    disableErrors: true,
    select: { status: true, kind: true, restockType: true },
  });
  if (!product) return null;
  const available = await unitsAvailable(payload.db.drizzle, variantId);
  return {
    status: product.status,
    kind: product.kind,
    restockType: product.restockType,
    active: variant.active !== false,
    available,
  };
}

/**
 * CA-1…CA-3: opens a notice, or cancels the open one. Returns whether one is open now. Refused
 * (false, nothing written) when the variant does not qualify today (D-2).
 */
export async function toggleNotice(
  payload: Payload,
  userId: string,
  variantId: number,
): Promise<boolean> {
  const db = payload.db.drizzle;
  const cancelled = await db.execute(sql`
    DELETE FROM restock_notices
    WHERE user_id = ${userId} AND variant_id = ${variantId} AND notified_at IS NULL`);
  if ((cancelled.rowCount ?? 0) > 0) return false;
  const { rows: users } = await db.execute<{ email_verified: boolean }>(
    sql`SELECT email_verified FROM auth_user WHERE id = ${userId}`,
  );
  if (!users[0]?.email_verified) return false;
  const found = await target(payload, variantId);
  if (!found || !canSubscribe(found)) return false;
  const inserted = await db.execute(sql`
    INSERT INTO restock_notices (user_id, variant_id)
    SELECT ${userId}, ${variantId}
    WHERE (SELECT count(*) FROM restock_notices
           WHERE user_id = ${userId} AND notified_at IS NULL) < ${MAX_OPEN_NOTICES}
    ON CONFLICT DO NOTHING`);
  return (inserted.rowCount ?? 0) > 0;
}

/** CA-6: cancels an open notice of this account (no-op otherwise). */
export async function cancelNotice(payload: Payload, userId: string, id: number): Promise<void> {
  await payload.db.drizzle.execute(sql`
    DELETE FROM restock_notices WHERE id = ${id} AND user_id = ${userId} AND notified_at IS NULL`);
}

/** Plan D-6: the variants with an open notice, for the buttons of the product page. */
export async function openNoticeVariants(payload: Payload, userId: string): Promise<number[]> {
  const { rows } = await payload.db.drizzle.execute<{ variant_id: number }>(sql`
    SELECT variant_id FROM restock_notices WHERE user_id = ${userId} AND notified_at IS NULL`);
  return rows.map((row) => Number(row.variant_id));
}

export interface Notice {
  id: number;
  product: string;
  /** The variant's values («50 ml, Lavender»); empty for a product with one variant. */
  variant: string;
  /** The product's slug in that language; null when the shop no longer shows it. */
  slug: string | null;
  /** Opens the product page on this variant (`?v=`, F-022 CA-4). */
  sku: string;
  createdAt: string;
  notifiedAt: string | null;
}

interface NoticeRow extends Record<string, unknown> {
  id: number;
  variant_id: number;
  created_at: string | Date;
  notified_at: string | Date | null;
}

const iso = (value: string | Date | null) =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();

export interface About {
  product: string;
  variant: string;
  slug: string | null;
  sku: string;
}

/** The names and product page of some variants in one language, with `?v={sku}` (F-022 CA-4). */
export async function describeVariants(
  payload: Payload,
  variantIds: readonly number[],
  locale: Locale,
): Promise<Map<number, About>> {
  const described = new Map<number, About>();
  if (variantIds.length === 0) return described;
  const { docs: variants } = await payload.find({
    collection: "variants",
    where: { id: { in: [...variantIds] } },
    depth: 0,
    pagination: false,
    select: { product: true, sku: true, size: true, scent: true, color: true },
  });
  const productIds = [...new Set(variants.map((v) => Number(v.product)))];
  const { docs: products } = await payload.find({
    collection: "products",
    locale,
    where: { id: { in: productIds } },
    depth: 0,
    pagination: false,
    select: { name: true, slug: true, status: true, kind: true, options: true },
  });
  const byId = new Map(products.map((product) => [product.id, product]));
  for (const variant of variants) {
    const product = byId.get(Number(variant.product));
    if (!product?.name) continue;
    const shown = product.status === "published" && Boolean(product.slug);
    described.set(variant.id, {
      product: product.name,
      variant: variantLabel(product, variant),
      slug: shown ? (product.slug ?? null) : null,
      sku: variant.sku,
    });
  }
  return described;
}

/** The absolute address of a visible variant's page, with it chosen, or null. */
export async function variantLink(
  payload: Payload,
  variantId: number,
  locale: Locale,
): Promise<string | null> {
  const about = (await describeVariants(payload, [variantId], locale)).get(variantId);
  if (!about?.slug) return null;
  const origin = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  return `${origin}${productPath(locale, about.slug)}?v=${encodeURIComponent(about.sku)}`;
}

/** CA-6: the account's notices, newest first; the sent ones say when. */
export async function noticesOf(
  payload: Payload,
  userId: string,
  locale: Locale,
): Promise<Notice[]> {
  const { rows } = await payload.db.drizzle.execute<NoticeRow>(sql`
    SELECT id, variant_id, created_at, notified_at FROM restock_notices
    WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC`);
  const described = await describeVariants(
    payload,
    rows.map((row) => Number(row.variant_id)),
    locale,
  );
  return rows.flatMap((row) => {
    const about = described.get(Number(row.variant_id));
    return about
      ? [
          {
            id: Number(row.id),
            ...about,
            createdAt: iso(row.created_at) ?? "",
            notifiedAt: iso(row.notified_at),
          },
        ]
      : [];
  });
}

/**
 * CA-4, CA-5, plan D-3: inside the stock transaction that brought the variant back, one email
 * per open notice (in the account's language) and the notice closes. Exactly once: the rows are
 * locked and closed in that transaction, and the email key is the notice.
 */
export async function notifyRestocked(
  payload: Payload,
  tx: Tx,
  variantId: number,
): Promise<number> {
  const { rows } = await tx.execute<{ id: number; email: string; locale: string | null }>(sql`
    SELECT n.id, u.email, u.locale
    FROM restock_notices n JOIN auth_user u ON u.id = n.user_id
    WHERE n.variant_id = ${variantId} AND n.notified_at IS NULL
    ORDER BY n.id
    FOR UPDATE OF n`);
  if (rows.length === 0) return 0;
  const origin = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  // A product missing a language (only possible in test data: publishing needs all three) is
  // named and linked in Spanish.
  const texts = new Map<Locale, { about: About; pathLocale: Locale } | null>();
  const describeIn = async (locale: Locale) => {
    if (!texts.has(locale)) {
      const own = (await describeVariants(payload, [variantId], locale)).get(variantId);
      const fallback =
        own?.slug || locale === CONTENT_LOCALE
          ? null
          : (await describeVariants(payload, [variantId], CONTENT_LOCALE)).get(variantId);
      const about = own?.slug ? own : (fallback ?? own);
      texts.set(
        locale,
        about ? { about, pathLocale: about === own ? locale : CONTENT_LOCALE } : null,
      );
    }
    return texts.get(locale) ?? null;
  };
  for (const row of rows) {
    const locale = row.locale && isLocale(row.locale) ? row.locale : defaultLocale;
    const found = await describeIn(locale);
    await tx.execute(sql`UPDATE restock_notices SET notified_at = now() WHERE id = ${row.id}`);
    // A product taken off the shop since: the notice closes without an email.
    if (!found?.about.slug) continue;
    const { about, pathLocale } = found;
    const url = `${origin}${productPath(pathLocale, about.slug!)}?v=${encodeURIComponent(about.sku)}`;
    await enqueueEmail(
      payload,
      {
        key: `restock-${row.id}`,
        template: "restock",
        locale,
        to: row.email,
        data: { product: about.product, variant: about.variant, url },
      },
      tx,
    );
  }
  return rows.length;
}
