import { Pool } from "pg";

import { withExplicitSslMode } from "@/db-url";
import {
  buildBreadcrumbs,
  buildTree,
  type CategoryNode,
  type CategoryTree,
  isCategoryVisible,
  resolveCategoryPath,
  type TaxonomyStatus,
} from "@/domain/catalog/tree";
import type { Locale } from "@/i18n/locales";
import { serverEnv } from "@/env";

import { oldSlugs } from "./slug-gate";

/**
 * F-020 D-5: lets the proxy answer a real 404 for a path that is no category. With Cache
 * Components the category page sends its shell (status 200) before it can call `notFound()`, so
 * the check has to run before rendering. The tree is read with one small query and kept in memory
 * for a minute; an unknown path whose last segment is some category's slug re-reads it (at most
 * every few seconds), so a category created a moment ago is found. Any database problem lets the request through: the page still decides.
 */
const MAX_AGE_MS = 60_000;
const MIN_REFRESH_MS = 5_000;

let pool: Pool | null = null;
let tree: CategoryTree | null = null;
let loadedAt = 0;
let loading: Promise<void> | null = null;

interface Row {
  id: number;
  parent_id: number | null;
  position: string | number;
  status: TaxonomyStatus;
  locale: Locale | null;
  name: string | null;
  slug: string | null;
}

async function load(): Promise<void> {
  // The copy is as fresh as the moment its query started, not when it ended.
  const startedAt = Date.now();
  pool ??= new Pool({
    connectionString: withExplicitSslMode(serverEnv().DATABASE_URL),
    max: 1,
    idleTimeoutMillis: 10_000,
  });
  const { rows } = await pool.query<Row>(`
    SELECT c.id, c.parent_id, c.position, c.status, l._locale AS locale, l.name, l.slug
    FROM categories c LEFT JOIN categories_locales l ON l._parent_id = c.id`);
  const nodes = new Map<number, CategoryNode>();
  for (const row of rows) {
    const node = nodes.get(row.id) ?? {
      id: row.id,
      parent: row.parent_id,
      position: Number(row.position),
      status: row.status,
      names: {},
      slugs: {},
    };
    if (row.locale) {
      node.names[row.locale] = row.name;
      node.slugs[row.locale] = row.slug;
    }
    nodes.set(row.id, node);
  }
  tree = buildTree([...nodes.values()]);
  loadedAt = startedAt;
}

function refresh(): Promise<void> {
  loading ??= load().finally(() => {
    loading = null;
  });
  return loading;
}

async function slugExists(locale: Locale, slug: string | undefined): Promise<boolean> {
  if (!slug || !pool) return Boolean(slug);
  const { rowCount } = await pool.query(
    "SELECT 1 FROM categories_locales WHERE _locale = $1 AND slug = $2 LIMIT 1",
    [locale, slug],
  );
  return (rowCount ?? 0) > 0;
}

function exists(locale: Locale, segments: string[]): boolean {
  const node = tree && resolveCategoryPath(tree, locale, segments);
  return Boolean(tree && node && isCategoryVisible(tree, node.id, locale));
}

/** True when `segments` is a visible category in `locale`, or when that cannot be told. */
export async function isCategoryPath(locale: Locale, segments: string[]): Promise<boolean> {
  try {
    if (!tree || Date.now() - loadedAt > MAX_AGE_MS) await refresh();
    if (exists(locale, segments)) return true;
    if (Date.now() - loadedAt < MIN_REFRESH_MS) return false;
    // Most unknown paths are no category at all (typos, crawlers): one indexed row tells, and
    // the whole tree is only re-read when the last segment is some category's slug.
    if (!(await slugExists(locale, segments.at(-1)))) return false;
    await refresh();
    return exists(locale, segments);
  } catch (error) {
    console.error("category gate: could not read the categories", error);
    return true;
  }
}

/**
 * F-022 D-4: the slug path of the first of `ids` that is a visible category in `locale`, for the
 * redirect of an archived product. Null when none is, or when that cannot be told.
 */
export async function firstVisibleCategoryPath(
  locale: Locale,
  ids: readonly number[],
): Promise<string[] | null> {
  try {
    if (!tree || Date.now() - loadedAt > MAX_AGE_MS) await refresh();
    const found = () => {
      const current = tree as CategoryTree;
      const id = ids.find((candidate) => isCategoryVisible(current, candidate, locale));
      return id === undefined ? null : (buildBreadcrumbs(current, id, locale).at(-1)?.path ?? null);
    };
    // A category made visible a moment ago: re-read, as `isCategoryPath` does.
    if (found() !== null || ids.length === 0 || Date.now() - loadedAt < MIN_REFRESH_MS) {
      return found();
    }
    await refresh();
    return found();
  } catch (error) {
    console.error("category gate: could not read the categories", error);
    return null;
  }
}

/**
 * F-025 CA-8 (plan D-7): where a path with old slugs leads now, level by level: the visible
 * category's current slug path, or null when there is none (the URL stays a 404).
 */
export async function movedCategoryPath(
  locale: Locale,
  segments: string[],
): Promise<string[] | null> {
  try {
    if (!tree || Date.now() - loadedAt > MAX_AGE_MS) await refresh();
    const history = await oldSlugs("category", locale, segments);
    if (history.size === 0) return null;
    const current = tree as CategoryTree;
    const node = resolveCategoryPath(current, locale, segments, history);
    if (!node || !isCategoryVisible(current, node.id, locale)) return null;
    const path = buildBreadcrumbs(current, node.id, locale).at(-1)?.path ?? null;
    return path && path.join("/") !== segments.join("/") ? path : null;
  } catch (error) {
    console.error("category gate: could not read the categories", error);
    return null;
  }
}
