import { Pool } from "pg";

import { withExplicitSslMode } from "@/db-url";
import type { ProductStatus } from "@/domain/products/status";
import type { Locale } from "@/i18n/locales";

import { firstVisibleCategoryPath } from "./category-gate";
import { serverEnv } from "@/env";

/**
 * F-022 D-4: the product page's real 404 and 301, decided before rendering. With Cache
 * Components the page sends its shell (status 200) before it can call `notFound()`, and a
 * redirect from it is no real 301 on a first visit. Like the category gate (F-020 D-5), one small
 * query is kept in memory and re-read (at most every few seconds) when a slug is not published,
 * so a product published a moment ago shows. Products change status more often than categories:
 * the copy lives 10 seconds, so a product just archived or hidden leaves within that time. Any
 * database problem lets the request through: the page still decides.
 */
const MAX_AGE_MS = 10_000;
const MIN_REFRESH_MS = 5_000;

interface Entry {
  status: ProductStatus;
  categories: number[];
}

let pool: Pool | null = null;
let products: Map<string, Entry> | null = null;
let loadedAt = 0;
let loading: Promise<void> | null = null;

interface Row {
  status: ProductStatus;
  locale: Locale;
  slug: string;
  categories: (number | string)[] | null;
}

const key = (locale: Locale, slug: string) => `${locale}/${slug}`;

async function load(): Promise<void> {
  const startedAt = Date.now();
  pool ??= new Pool({
    connectionString: withExplicitSslMode(serverEnv().DATABASE_URL),
    max: 1,
    idleTimeoutMillis: 10_000,
  });
  const { rows } = await pool.query<Row>(`
    SELECT p.status, l._locale AS locale, l.slug,
      (SELECT array_agg(r.categories_id ORDER BY r."order")
       FROM products_rels r
       WHERE r.parent_id = p.id AND r.path = 'categories' AND r.categories_id IS NOT NULL
      ) AS categories
    FROM products p JOIN products_locales l ON l._parent_id = p.id
    WHERE l.slug IS NOT NULL`);
  products = new Map(
    rows.map((row) => [
      key(row.locale, row.slug),
      { status: row.status, categories: (row.categories ?? []).map(Number) },
    ]),
  );
  loadedAt = startedAt;
}

function refresh(): Promise<void> {
  loading ??= load().finally(() => {
    loading = null;
  });
  return loading;
}

async function entryFor(locale: Locale, slug: string): Promise<Entry | undefined> {
  if (!products || Date.now() - loadedAt > MAX_AGE_MS) await refresh();
  const entry = products?.get(key(locale, slug));
  if (entry?.status === "published" || Date.now() - loadedAt < MIN_REFRESH_MS) return entry;
  await refresh();
  return products?.get(key(locale, slug));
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
