import { describe, expect, it } from "vitest";

import { firstPublishedAt } from "@/domain/products/status";

import {
  byNewest,
  cardPrice,
  categoryScope,
  isPageSegment,
  PAGE_SIZE,
  pageCount,
  pageSlice,
  parsePageNumber,
  splitCategoryPage,
  stockBadge,
} from "./listing";
import { buildTree, type CategoryNode } from "./tree";

function node(
  id: number,
  parent: number | null,
  es: string,
  extra: Partial<CategoryNode> = {},
): CategoryNode {
  const slug = es.toLowerCase();
  return {
    id,
    parent,
    position: 0,
    status: "published",
    names: { es, en: `${es} EN`, de: `${es} DE` },
    slugs: { es: slug, en: `${slug}-en`, de: `${slug}-de` },
    ...extra,
  };
}

const variant = (price: number, extra = {}) => ({ price, available: 10, ...extra });

describe("card price (F-021 CA-4, D-4)", () => {
  it("one variant: its price, no «desde»", () => {
    expect(cardPrice([variant(24.9)])).toEqual({
      amount: 24.9,
      from: false,
      compareAt: null,
      unit: null,
      discountPercent: null,
    });
  });

  it("variants at the same price: no «desde»", () => {
    expect(cardPrice([variant(24.9), variant(24.9)])?.from).toBe(false);
  });

  it("different prices: «desde» the cheapest, with its «before» and unit prices", () => {
    expect(
      cardPrice([
        variant(39.9, { compareAtPrice: 49.9, netQuantity: 100, netUnit: "ml" }),
        variant(24.9, { compareAtPrice: 29.9, netQuantity: 50, netUnit: "ml" }),
      ]),
    ).toEqual({
      amount: 24.9,
      from: true,
      compareAt: 29.9,
      unit: { amount: 49.8, per: "100 ml" },
      discountPercent: null,
    });
  });

  it("F-017 CA-5: carries the cheapest variant's promotion percentage", () => {
    expect(
      cardPrice([
        variant(20, { compareAtPrice: 25, discountPercent: 20 }),
        variant(30, { discountPercent: 10 }),
      ])?.discountPercent,
    ).toBe(20);
  });

  it("a «before» price that is not higher is ignored", () => {
    expect(cardPrice([variant(24.9, { compareAtPrice: 24.9 })])?.compareAt).toBeNull();
    expect(cardPrice([variant(24.9, { compareAtPrice: null })])?.compareAt).toBeNull();
  });

  it("no active variant: no price", () => {
    expect(cardPrice([])).toBeNull();
  });
});

describe("stock badge, per variant (F-021 CA-4, D-3)", () => {
  it("no variant with units: sold out (a variant without lots counts as 0)", () => {
    expect(stockBadge([0, 0])).toEqual({ kind: "soldOut" });
    expect(stockBadge([])).toEqual({ kind: "soldOut" });
  });

  it("exactly one variant with 1 to 5 units: only that many left", () => {
    expect(stockBadge([0, 1])).toEqual({ kind: "few", count: 1 });
    expect(stockBadge([5])).toEqual({ kind: "few", count: 5 });
  });

  it("one variant with more than 5: no badge", () => {
    expect(stockBadge([6, 0])).toBeNull();
  });

  it("two variants with stock, even if each has few: no badge (never a summed count)", () => {
    expect(stockBadge([2, 1])).toBeNull();
  });

  it("reservable without stock (F-060)", () => {
    expect(stockBadge([0], true)).toEqual({ kind: "reservable" });
    expect(stockBadge([3], true)).toEqual({ kind: "few", count: 3 });
  });
});

describe("category scope (F-021 CA-3)", () => {
  const tree = buildTree([
    node(1, null, "Rostro"),
    node(2, 1, "Cremas"),
    node(3, 2, "Noche"),
    node(4, 1, "Oculta", { status: "hidden" }),
    node(5, 4, "Bajo oculta"),
    node(6, 1, "Sin alemán", { names: { es: "Sin alemán", en: "No German" } }),
    node(7, null, "Cuerpo"),
  ]);

  it("the category, its children and grandchildren", () => {
    expect(categoryScope(tree, 1, "es").sort()).toEqual([1, 2, 3, 6]);
  });

  it("a hidden or untranslated branch is left out", () => {
    expect(categoryScope(tree, 1, "de").sort()).toEqual([1, 2, 3]);
  });

  it("a hidden category has no scope", () => {
    expect(categoryScope(tree, 4, "es")).toEqual([]);
  });

  it("survives a cycle in bad data", () => {
    const cyclic = buildTree([node(1, null, "A"), node(2, 1, "B"), node(3, 2, "C")]);
    (cyclic.get(1) as CategoryNode).parent = null;
    expect(categoryScope(cyclic, 1, "es").sort()).toEqual([1, 2, 3]);
    const loop = new Map([
      [1, node(1, 2, "A")],
      [2, node(2, 1, "B")],
    ]);
    expect(categoryScope(loop, 1, "es").sort()).toEqual([1, 2]);
  });
});

describe("pagination (F-021 CA-6, D-2)", () => {
  it("24 per page; an empty listing has one page", () => {
    expect(PAGE_SIZE).toBe(24);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(24)).toBe(1);
    expect(pageCount(25)).toBe(2);
  });

  it("page numbers from 2; page 1 is the base URL", () => {
    expect(parsePageNumber("2")).toBe(2);
    expect(parsePageNumber("10")).toBe(10);
    expect(parsePageNumber("1")).toBeNull();
    expect(parsePageNumber("0")).toBeNull();
    expect(parsePageNumber("02")).toBeNull();
    expect(parsePageNumber("x")).toBeNull();
  });

  it("splits the page from a category path, in each language", () => {
    expect(splitCategoryPage(["rostro"], "es")).toEqual({ path: ["rostro"], page: 1 });
    expect(splitCategoryPage(["rostro", "cremas", "pagina", "2"], "es")).toEqual({
      path: ["rostro", "cremas"],
      page: 2,
    });
    expect(splitCategoryPage(["gesicht", "seite", "3"], "de")).toEqual({
      path: ["gesicht"],
      page: 3,
    });
    expect(splitCategoryPage(["face", "pagina", "2"], "en")).toEqual({
      path: ["face", "pagina", "2"],
      page: 1,
    });
  });

  it("an invalid page is a 404; a root «pagina» is just a (reserved) slug", () => {
    expect(splitCategoryPage(["rostro", "pagina", "1"], "es")).toBeNull();
    expect(splitCategoryPage(["rostro", "pagina", "x"], "es")).toBeNull();
    expect(splitCategoryPage(["pagina", "2"], "es")).toEqual({ path: ["pagina", "2"], page: 1 });
  });

  it("the page segment is reserved per language", () => {
    expect(isPageSegment("pagina", "es")).toBe(true);
    expect(isPageSegment("pagina", "en")).toBe(false);
    expect(isPageSegment("seite", "de")).toBe(true);
    expect(isPageSegment(null, "de")).toBe(false);
  });

  it("slices one page", () => {
    const items = Array.from({ length: 30 }, (_, i) => i);
    expect(pageSlice(items, 1)).toHaveLength(24);
    expect(pageSlice(items, 2)).toEqual([24, 25, 26, 27, 28, 29]);
    expect(pageSlice(items, 3)).toEqual([]);
  });
});

describe("newest first (F-021 CA-5, D-1)", () => {
  it("by first publication, then by name; unknown dates last", () => {
    const products = [
      { name: "Bálsamo", publishedAt: "2026-11-01T00:00:00.000Z" },
      { name: "Aceite", publishedAt: "2026-11-20T00:00:00.000Z" },
      { name: "Crema", publishedAt: "2026-11-01T00:00:00.000Z" },
      { name: "Antiguo", publishedAt: null },
    ];
    expect(products.sort(byNewest("es")).map((p) => p.name)).toEqual([
      "Aceite",
      "Bálsamo",
      "Crema",
      "Antiguo",
    ]);
  });

  it("compares unknown dates on either side", () => {
    const compare = byNewest<{ name: string; publishedAt?: string | null }>("es");
    expect(compare({ name: "A" }, { name: "B", publishedAt: "2026-11-01" })).toBeGreaterThan(0);
    expect(compare({ name: "A", publishedAt: "2026-11-01" }, { name: "B" })).toBeLessThan(0);
  });

  it("first publication is set once and kept", () => {
    const now = new Date("2026-11-29T10:00:00Z");
    expect(firstPublishedAt("published", null, now)).toBe("2026-11-29T10:00:00.000Z");
    expect(firstPublishedAt("draft", undefined, now)).toBeNull();
    expect(firstPublishedAt("published", "2026-01-01T00:00:00.000Z", now)).toBe(
      "2026-01-01T00:00:00.000Z",
    );
    expect(firstPublishedAt("hidden", "2026-01-01T00:00:00.000Z", now)).toBe(
      "2026-01-01T00:00:00.000Z",
    );
  });
});
