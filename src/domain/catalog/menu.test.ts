import { describe, expect, it } from "vitest";

import { buildMenu, type CollectionEntry, FIXED_LINKS, FIXED_PATHNAMES } from "./menu";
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

const now = new Date("2026-11-28T12:00:00Z");

function collection(id: number, name: string, extra: Partial<CollectionEntry> = {}) {
  return {
    id,
    name,
    slug: name.toLowerCase(),
    status: "published",
    showInMenu: true,
    ...extra,
  } satisfies CollectionEntry;
}

describe("shop menu (F-020 CA-3)", () => {
  it("without categories or collections: only the fixed links", () => {
    const menu = buildMenu(buildTree([]), [], "es", now);
    expect(menu).toEqual({ fixed: FIXED_LINKS, categories: [], collections: [] });
    expect(FIXED_LINKS.map((link) => FIXED_PATHNAMES[link])).toEqual([
      "/products",
      "/featured",
      "/offers",
    ]);
  });

  it("the tree in order, three levels, with each level's path in that language", () => {
    const tree = buildTree([
      node(1, null, "Rostro"),
      node(2, 1, "Cremas"),
      node(3, 2, "Noche"),
      node(4, null, "Cuerpo", { position: -1 }),
      node(5, 1, "Aceites", { position: 1 }),
    ]);
    const { categories } = buildMenu(tree, [], "de", now);
    expect(categories).toEqual([
      { id: 4, name: "Cuerpo DE", path: ["cuerpo-de"], children: [] },
      {
        id: 1,
        name: "Rostro DE",
        path: ["rostro-de"],
        children: [
          {
            id: 2,
            name: "Cremas DE",
            path: ["rostro-de", "cremas-de"],
            children: [
              {
                id: 3,
                name: "Noche DE",
                path: ["rostro-de", "cremas-de", "noche-de"],
                children: [],
              },
            ],
          },
          { id: 5, name: "Aceites DE", path: ["rostro-de", "aceites-de"], children: [] },
        ],
      },
    ]);
  });

  it("a hidden category drops its whole branch; a missing translation drops it in that language", () => {
    const tree = buildTree([
      node(1, null, "Rostro", { status: "hidden" }),
      node(2, 1, "Cremas"),
      node(3, null, "Cuerpo", { names: { es: "Cuerpo", de: "Körper" } }),
      node(4, null, "Velas", { status: "draft" }),
    ]);
    expect(buildMenu(tree, [], "es", now).categories.map((c) => c.id)).toEqual([3]);
    expect(buildMenu(tree, [], "en", now).categories).toEqual([]);
  });

  it("never goes deeper than three levels, even with bad data", () => {
    const tree = buildTree([node(1, null, "A"), node(2, 1, "B"), node(3, 2, "C"), node(4, 3, "D")]);
    const [a] = buildMenu(tree, [], "es", now).categories;
    expect(a?.children[0]?.children[0]?.children).toEqual([]);
  });

  it("collections: only visible ones with «Mostrar en el menú», by name in that language", () => {
    const menu = buildMenu(
      buildTree([]),
      [
        collection(1, "Otoño"),
        collection(2, " Árnica ", { slug: "arnica" }),
        collection(3, "Sin casilla", { showInMenu: false }),
        collection(4, "Sin valor", { showInMenu: null }),
        collection(5, "Borrador", { status: "draft" }),
        collection(6, "Futura", { visibleFrom: "2026-12-01T00:00:00Z" }),
        collection(7, "Pasada", { visibleUntil: "2026-11-01T00:00:00Z" }),
        collection(8, "Zeta", { visibleFrom: "2026-11-01T00:00:00Z" }),
      ],
      "es",
      now,
    );
    expect(menu.collections).toEqual([
      { id: 2, name: "Árnica", slug: "arnica" },
      { id: 1, name: "Otoño", slug: "otoño" },
      { id: 8, name: "Zeta", slug: "zeta" },
    ]);
  });
});
