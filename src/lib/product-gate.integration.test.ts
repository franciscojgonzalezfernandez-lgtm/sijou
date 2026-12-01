import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { productRoute } from "./product-gate";

/** F-022 D-4 against a real, migrated Postgres: the query matches the products tables. */
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const tag = `pgate-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const products: number[] = [];
const categories: number[] = [];

async function category(status: string, slug: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO categories (parent_id, position, status) VALUES (NULL, 0, $1) RETURNING id",
    [status],
  );
  const id = Number(rows[0]?.id);
  for (const locale of ["es", "en", "de"]) {
    await pool.query(
      "INSERT INTO categories_locales (_parent_id, _locale, name, slug) VALUES ($1, $2, $3, $4)",
      [id, locale, `${slug} ${locale}`, `${slug}-${locale}`],
    );
  }
  categories.push(id);
  return id;
}

async function product(status: string, slug: string, inCategories: number[] = []) {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO products (status, restock_type) VALUES ($1, 'replenishable') RETURNING id",
    [status],
  );
  const id = Number(rows[0]?.id);
  for (const locale of ["es", "en", "de"]) {
    await pool.query(
      "INSERT INTO products_locales (_parent_id, _locale, name, slug) VALUES ($1, $2, $3, $4)",
      [id, locale, `${slug} ${locale}`, `${slug}-${locale}`],
    );
  }
  for (const [order, categoryId] of inCategories.entries()) {
    await pool.query(
      `INSERT INTO products_rels (parent_id, path, "order", categories_id) VALUES ($1, 'categories', $2, $3)`,
      [id, order + 1, categoryId],
    );
  }
  products.push(id);
}

beforeAll(async () => {
  const hidden = await category("hidden", `${tag}-hidden-cat`);
  const visible = await category("published", `${tag}-cat`);
  await product("published", `${tag}-shown`);
  await product("hidden", `${tag}-hidden`);
  await product("draft", `${tag}-draft`);
  await product("archived", `${tag}-old`, [hidden, visible]);
  await product("archived", `${tag}-alone`, [hidden]);
});

afterAll(async () => {
  await pool.query("DELETE FROM products WHERE id = ANY($1)", [products]);
  await pool.query("DELETE FROM categories WHERE id = ANY($1)", [categories]);
  await pool.end();
});

describe("product gate (F-022 D-4)", () => {
  it("shows published products, in each language", async () => {
    expect(await productRoute("es", `${tag}-shown-es`)).toEqual({ kind: "show" });
    expect(await productRoute("de", `${tag}-shown-de`)).toEqual({ kind: "show" });
  });

  it("refuses unknown, hidden and draft products and other languages' slugs", async () => {
    for (const slug of ["no-existe", `${tag}-hidden-es`, `${tag}-draft-es`, `${tag}-shown-en`]) {
      expect(await productRoute("es", slug)).toEqual({ kind: "missing" });
    }
  });

  it("moves an archived product to its first visible category, or to all products", async () => {
    expect(await productRoute("en", `${tag}-old-en`)).toEqual({
      kind: "moved",
      category: [`${tag}-cat-en`],
    });
    expect(await productRoute("en", `${tag}-alone-en`)).toEqual({ kind: "moved", category: null });
  });

  it("shows a product published after a miss once the miss expires", async () => {
    const slug = `${tag}-late`;
    expect(await productRoute("es", `${slug}-es`)).toEqual({ kind: "missing" });
    await product("published", slug);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6_000 });
    try {
      expect(await productRoute("es", `${slug}-es`)).toEqual({ kind: "show" });
    } finally {
      vi.useRealTimers();
    }
  });
});
