import { Pool } from "pg";

import { withExplicitSslMode } from "@/db-url";
import type { ProductStatus } from "@/domain/products/status";
import type { Locale } from "@/i18n/locales";

import { firstVisibleCategoryPath } from "./category-gate";
import { serverEnv } from "@/env";

/**
 * F-022 D-4: the product page's real 404 and 301, decided before rendering. With Cache
 * Components the page sends its shell (status 200) before it can call `notFound()`, and a
 * redirect from it is no real 301 on a first visit. Each requested slug is looked up on its own
 * (one row: an index lookup on the slug) and the answer kept in memory for a few seconds, so a
 * product published, archived or hidden a moment ago shows or leaves within that time. Reading
 * one slug instead of the whole table keeps database transfer flat as the catalogue grows. Any
 * database problem lets the request through: the page still decides.
 */
/** How long a found product's answer is kept. */
const FOUND_MAX_AGE_MS = 10_000;
/** How long «no such product» is kept: a product published a moment ago shows soon. */
const MISSING_MAX_AGE_MS = 5_000;
/** Bound on remembered slugs, so a crawler asking for random URLs cannot grow memory. */
const MAX_ENTRIES = 1_000;

interface Entry {
  status: ProductStatus;
  categories: number[];
}

interface Cached {
  entry: Entry | undefined;
  at: number;
}

let pool: Pool | null = null;
const cache = new Map<string, Cached>();
const pending = new Map<string, Promise<Entry | undefined>>();

interface Row {
  status: ProductStatus;
  categories: (number | string)[] | null;
}

const key = (locale: Locale, slug: string) => `${locale}/${slug}`;

async function load(locale: Locale, slug: string): Promise<Entry | undefined> {
  pool ??= new Pool({
    connectionString: withExplicitSslMode(serverEnv().DATABASE_URL),
    max: 1,
    idleTimeoutMillis: 10_000,
  });
  const { rows } = await pool.query<Row>(
    `SELECT p.status,
      (SELECT array_agg(r.categories_id ORDER BY r."order")
       FROM products_rels r
       WHERE r.parent_id = p.id AND r.path = 'categories' AND r.categories_id IS NOT NULL
      ) AS categories
    FROM products p JOIN products_locales l ON l._parent_id = p.id
    WHERE l._locale = $1 AND l.slug = $2 AND p.kind IS DISTINCT FROM 'packaging'
    LIMIT 1`,
    [locale, slug],
  );
  const row = rows[0];
  return row && { status: row.status, categories: (row.categories ?? []).map(Number) };
}

async function entryFor(locale: Locale, slug: string): Promise<Entry | undefined> {
  const id = key(locale, slug);
  const cached = cache.get(id);
  if (cached) {
    const maxAge = cached.entry ? FOUND_MAX_AGE_MS : MISSING_MAX_AGE_MS;
    if (Date.now() - cached.at < maxAge) return cached.entry;
  }
  let loading = pending.get(id);
  if (!loading) {
    // The answer is as fresh as the moment its query started, not when it ended.
    const startedAt = Date.now();
    loading = load(locale, slug)
      .then((entry) => {
        if (cache.size >= MAX_ENTRIES) cache.clear();
        cache.set(id, { entry, at: startedAt });
        return entry;
      })
      .finally(() => pending.delete(id));
    pending.set(id, loading);
  }
  return loading;
}

export type ProductRoute =
  | { kind: "show" }
  | { kind: "missing" }
  /** Archived: its main category's slug path, or null for «Todos los productos». */
  | { kind: "moved"; category: string[] | null };

/** What the product URL `slug` leads to in `locale`. */
export async function productRoute(locale: Locale, slug: string): Promise<ProductRoute> {
  try {
    const entry = await entryFor(locale, slug);
    if (entry?.status === "published") return { kind: "show" };
    if (entry?.status === "archived") {
      return { kind: "moved", category: await firstVisibleCategoryPath(locale, entry.categories) };
    }
    return { kind: "missing" };
  } catch (error) {
    console.error("product gate: could not read the products", error);
    return { kind: "show" };
  }
}
