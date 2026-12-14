import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { SLUG_HISTORY } from "@/collections/SlugHistory";
import config from "@/payload.config";

import { movedCategoryPath } from "./category-gate";
import { collectionExists, currentSlug } from "./slug-gate";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-025 CA-8 against a real, migrated Postgres: old slugs are kept and lead to the current URL. */
const url = process.env.DATABASE_URL;
const tag = `slug${Date.now()}${Math.floor(Math.random() * 1e6)}`;
let payload: Payload;
const created: { collection: "categories" | "products" | "product-collections"; id: number }[] = [];

type Kind = (typeof created)[number]["collection"];

async function make(collection: Kind, slug: string, extra: Record<string, unknown> = {}) {
  const doc = await payload.create({
    collection,
    locale: "es",
    data: { name: slug, slug: `${slug}-es`, ...extra } as never,
    overrideAccess: true,
  });
  for (const locale of ["en", "de"] as const) {
    await payload.update({
      collection,
      id: doc.id,
      locale,
      data: { name: slug, slug: `${slug}-${locale}` },
      overrideAccess: true,
    });
  }
  created.push({ collection, id: doc.id });
  return doc.id;
}

const rename = (collection: Kind, id: number, slug: string) =>
  payload.update({
    collection,
    id,
    locale: "es",
    data: { slug },
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });

const history = async (doc: number) =>
  (
    await payload.find({
      collection: SLUG_HISTORY,
      where: { doc: { equals: doc } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
  ).docs.map((row) => `${row.kind}/${row.locale}/${row.slug}`);

describe.runIf(url)("slug history (F-025 CA-8)", () => {
  let root = 0;
  let child = 0;
  let product = 0;
  let collection = 0;

  beforeAll(async () => {
    payload = await getPayload({ config });
    root = await make("categories", `${tag}-root`);
    child = await make("categories", `${tag}-child`, { parent: root });
    for (const id of [root, child]) {
      await payload.update({
        collection: "categories",
        id,
        data: { status: "published" } as never,
        overrideAccess: true,
      });
    }
    product = await make("products", `${tag}-prod`, { status: "draft" });
    collection = await make("product-collections", `${tag}-col`);
    await payload.update({
      collection: "product-collections",
      id: collection,
      data: { status: "published" } as never,
      overrideAccess: true,
    });

    // Two renames in a row: both old slugs must lead to the current one (no chains).
    await rename("categories", root, `${tag}-root2-es`);
    await rename("categories", root, `${tag}-root3-es`);
    await rename("products", product, `${tag}-prod2-es`);
    await rename("product-collections", collection, `${tag}-col2-es`);
  });

  afterAll(async () => {
    for (const { collection: name, id } of [...created].reverse()) {
      await payload.delete({ collection: name, id, overrideAccess: true });
    }
    await payload.delete({
      collection: SLUG_HISTORY,
      where: { slug: { like: tag } },
      overrideAccess: true,
    });
  });

  it("keeps every old slug, only in the language it changed in", async () => {
    expect((await history(root)).sort()).toEqual([
      `category/es/${tag}-root-es`,
      `category/es/${tag}-root2-es`,
    ]);
    expect(await history(product)).toEqual([`product/es/${tag}-prod-es`]);
    expect(await history(collection)).toEqual([`collection/es/${tag}-col-es`]);
  });

  it("a category path with old slugs leads to the current one in one hop, at any level", async () => {
    for (const old of [`${tag}-root-es`, `${tag}-root2-es`]) {
      expect(await movedCategoryPath("es", [old, `${tag}-child-es`])).toEqual([
        `${tag}-root3-es`,
        `${tag}-child-es`,
      ]);
    }
    expect(await movedCategoryPath("es", [`${tag}-root-es`])).toEqual([`${tag}-root3-es`]);
    expect(await movedCategoryPath("es", [`${tag}-root3-es`])).toBeNull();
    expect(await movedCategoryPath("en", [`${tag}-root-es`])).toBeNull();
  });

  it("a product's or collection's old slug leads to its current one", async () => {
    expect(await currentSlug("product", "es", `${tag}-prod-es`)).toBe(`${tag}-prod2-es`);
    expect(await currentSlug("collection", "es", `${tag}-col-es`)).toBe(`${tag}-col2-es`);
    expect(await currentSlug("product", "es", `${tag}-never`)).toBeNull();
    expect(await collectionExists("es", `${tag}-col2-es`)).toBe(true);
    expect(await collectionExists("es", `${tag}-col-es`)).toBe(false);
  });

  it("a slug taken back is no redirect", async () => {
    await rename("products", product, `${tag}-prod-es`);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6_000 });
    try {
      expect(await currentSlug("product", "es", `${tag}-prod-es`)).toBeNull();
      expect(await currentSlug("product", "es", `${tag}-prod2-es`)).toBe(`${tag}-prod-es`);
    } finally {
      vi.useRealTimers();
    }
  });
});
