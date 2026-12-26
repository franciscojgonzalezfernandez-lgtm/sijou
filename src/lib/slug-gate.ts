import { Pool } from "pg";

import type { SlugKind } from "@/collections/SlugHistory";
import { withExplicitSslMode } from "@/db-url";
import { serverEnv } from "@/env";
import type { Locale } from "@/i18n/locales";

/**
 * F-025 CA-8 (plan D-7): old slugs for the proxy's 301s. Only asked on the 404 path (a slug that
 * does not exist now), one indexed query per URL, the answer kept a few seconds like the other
 * gates. Any database problem answers «nothing known», so the URL stays a 404.
 */
const MAX_AGE_MS = 5_000;
const MAX_ENTRIES = 1_000;

let pool: Pool | null = null;
const cache = new Map<string, { value: unknown; at: number }>();

function db(): Pool {
  pool ??= new Pool({
    connectionString: withExplicitSslMode(serverEnv().DATABASE_URL),
    max: 1,
    idleTimeoutMillis: 10_000,
  });
  return pool;
}

async function remembered<T>(key: string, fallback: T, read: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < MAX_AGE_MS) return hit.value as T;
  const at = Date.now();
  try {
    const value = await read();
    if (cache.size >= MAX_ENTRIES) cache.clear();
    cache.set(key, { value, at });
    return value;
  } catch (error) {
    console.error("slug gate: could not read the slug history", error);
    return fallback;
  }
}

/** Old slugs among `slugs` in `locale`, with the document each one belonged to. */
export function oldSlugs(
  kind: SlugKind,
  locale: Locale,
  slugs: readonly string[],
): Promise<Map<string, number>> {
  return remembered(`${kind}/${locale}/${slugs.join("/")}`, new Map<string, number>(), async () => {
    const { rows } = await db().query<{ slug: string; doc: string | number }>(
      "SELECT slug, doc FROM slug_history WHERE kind = $1 AND locale = $2 AND slug = ANY($3)",
      [kind, locale, slugs],
    );
    return new Map(rows.map((row) => [row.slug, Number(row.doc)]));
  });
}

const TABLES = {
  product: "products",
  collection: "product_collections",
  page: "pages",
  post: "posts",
  topic: "post_topics",
} as const;

/** The current slug in `locale` of the product, collection or page an old `slug` belonged to. */
export async function currentSlug(
  kind: keyof typeof TABLES,
  locale: Locale,
  slug: string,
): Promise<string | null> {
  const id = (await oldSlugs(kind, locale, [slug])).get(slug);
  if (id === undefined) return null;
  const now = await remembered(`${kind}#${locale}/${id}`, null, async () => {
    const { rows } = await db().query<{ slug: string | null }>(
      `SELECT slug FROM ${TABLES[kind]}_locales WHERE _parent_id = $1 AND _locale = $2 LIMIT 1`,
      [id, locale],
    );
    return rows[0]?.slug ?? null;
  });
  // A slug taken back is the current one again: nothing moved.
  return now && now !== slug ? now : null;
}

/** True when `slug` is some collection's slug now in `locale` (the page decides the rest). */
export function collectionExists(locale: Locale, slug: string): Promise<boolean> {
  return remembered(`collection?${locale}/${slug}`, true, async () => {
    const { rowCount } = await db().query(
      "SELECT 1 FROM product_collections_locales WHERE _locale = $1 AND slug = $2 LIMIT 1",
      [locale, slug],
    );
    return (rowCount ?? 0) > 0;
  });
}

/**
 * F-041 D-4: true when some order has this «Mis pedidos» secret, so a link nobody was given is a
 * real 404 before the page starts streaming. With the database down the page decides.
 */
export function orderLinkExists(token: string): Promise<boolean> {
  return remembered(`order-link?${token}`, true, async () => {
    const { rowCount } = await db().query("SELECT 1 FROM orders WHERE access_token = $1 LIMIT 1", [
      token,
    ]);
    return (rowCount ?? 0) > 0;
  });
}

/** F-042 plan D-12: the same for an edit's payment link. */
export function paymentLinkExists(token: string): Promise<boolean> {
  return remembered(`payment-link?${token}`, true, async () => {
    const { rowCount } = await db().query("SELECT 1 FROM order_payments WHERE token = $1 LIMIT 1", [
      token,
    ]);
    return (rowCount ?? 0) > 0;
  });
}

/** F-061 D-4: the same for the choice of an overdue reservation. */
export function reservationLinkExists(token: string): Promise<boolean> {
  return remembered(`reservation-link?${token}`, true, async () => {
    const { rowCount } = await db().query(
      "SELECT 1 FROM reservation_choices WHERE token = $1 LIMIT 1",
      [token],
    );
    return (rowCount ?? 0) > 0;
  });
}

/** F-050: true when `slug` is a published page's slug now in `locale`. */
export function pageExists(locale: Locale, slug: string): Promise<boolean> {
  return remembered(`page?${locale}/${slug}`, true, async () => {
    const { rowCount } = await db().query(
      `SELECT 1 FROM pages_locales l JOIN pages p ON p.id = l._parent_id
       WHERE l._locale = $1 AND l.slug = $2 AND p.status = 'published' LIMIT 1`,
      [locale, slug],
    );
    return (rowCount ?? 0) > 0;
  });
}

/** F-051 CA-3: true when `slug` is an article the shop shows now (published, its date come). */
export function postExists(locale: Locale, slug: string): Promise<boolean> {
  return remembered(`post?${locale}/${slug}`, true, async () => {
    const { rowCount } = await db().query(
      `SELECT 1 FROM posts_locales l JOIN posts p ON p.id = l._parent_id
       WHERE l._locale = $1 AND l.slug = $2 AND p.status = 'published'
         AND (p.published_at IS NULL OR p.published_at <= now()) LIMIT 1`,
      [locale, slug],
    );
    return (rowCount ?? 0) > 0;
  });
}

/** F-051: true when `slug` is a published blog topic's slug now in `locale`. */
export function topicExists(locale: Locale, slug: string): Promise<boolean> {
  return remembered(`topic?${locale}/${slug}`, true, async () => {
    const { rowCount } = await db().query(
      `SELECT 1 FROM post_topics_locales l JOIN post_topics p ON p.id = l._parent_id
       WHERE l._locale = $1 AND l.slug = $2 AND p.status = 'published' LIMIT 1`,
      [locale, slug],
    );
    return (rowCount ?? 0) > 0;
  });
}
