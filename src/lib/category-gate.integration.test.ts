import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { isCategoryPath } from "./category-gate";

/** F-020 D-5 against a real, migrated Postgres: the query matches the categories tables. */
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const tag = `gate-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const ids: number[] = [];

async function category(parent: number | null, status: string, slug: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO categories (parent_id, position, status) VALUES ($1, 0, $2) RETURNING id",
    [parent, status],
  );
  const id = Number(rows[0]?.id);
  for (const locale of ["es", "en", "de"]) {
    await pool.query(
      "INSERT INTO categories_locales (_parent_id, _locale, name, slug) VALUES ($1, $2, $3, $4)",
      [id, locale, `${slug} ${locale}`, `${slug}-${locale}`],
    );
  }
  ids.push(id);
  return id;
}

beforeAll(async () => {
  const root = await category(null, "published", `${tag}-root`);
  await category(root, "published", `${tag}-child`);
  const hidden = await category(null, "hidden", `${tag}-hidden`);
  await category(hidden, "published", `${tag}-under-hidden`);
});

afterAll(async () => {
  await pool.query("DELETE FROM categories WHERE id = ANY($1)", [[...ids].reverse()]);
  await pool.end();
});

describe("category gate (F-020 D-5)", () => {
  it("knows visible categories, in each language and level", async () => {
    expect(await isCategoryPath("es", [`${tag}-root-es`])).toBe(true);
    expect(await isCategoryPath("de", [`${tag}-root-de`, `${tag}-child-de`])).toBe(true);
  });

  it("refuses unknown paths, other languages' slugs and hidden branches", async () => {
    expect(await isCategoryPath("es", ["no-existe"])).toBe(false);
    expect(await isCategoryPath("es", [`${tag}-root-en`])).toBe(false);
    expect(await isCategoryPath("en", [`${tag}-hidden-en`, `${tag}-under-hidden-en`])).toBe(false);
  });

  it("finds a category created after a miss once the tree may be re-read", async () => {
    expect(await isCategoryPath("es", [`${tag}-late-es`])).toBe(false);
    await category(null, "published", `${tag}-late`);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6_000 });
    try {
      expect(await isCategoryPath("es", ["no-existe"])).toBe(false);
      expect(await isCategoryPath("es", [`${tag}-late-es`])).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
