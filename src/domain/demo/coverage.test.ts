import { describe, expect, it } from "vitest";

import { demoCatalog, type DemoCatalog } from "./catalog";
import { catalogErrors, missingStates } from "./coverage";

const empty: DemoCatalog = {
  images: [],
  categories: [],
  collections: [],
  products: [],
  promotions: [],
};

describe("demo catalogue coverage (F-008)", () => {
  it("CA-3…CA-6: covers every product, stock, data, category and collection state", () => {
    expect(missingStates(demoCatalog)).toEqual([]);
  });

  it("CA-7, CA-9: every reference exists, keys are unique and names and SKUs are marked demo", () => {
    expect(catalogErrors(demoCatalog)).toEqual([]);
  });

  it("an empty catalogue misses every state", () => {
    expect(missingStates(empty)).toEqual([
      "status:draft",
      "status:published",
      "status:hidden",
      "status:archived",
      "stock:plenty",
      "stock:few",
      "stock:soldOutLimited",
      "stock:soldOutReplenishable",
      "stock:oneVariantInStock",
      "stock:expiringSoon",
      "data:noVariants",
      "data:attribute:size",
      "data:attribute:scent",
      "data:attribute:color",
      "data:photoPerVariant",
      "data:allDetails",
      "data:noDetails",
      "data:netQuantity",
      "category:threeLevels",
      "category:hidden",
      "category:archivedRedirect",
      "collection:visible",
      "collection:future",
      "pack",
      "packaging:offered",
      "packaging:soldOut",
      "shipping",
      "promotion:active",
    ]);
  });

  it("reports broken references, duplicates and unmarked names or SKUs", () => {
    const [product] = demoCatalog.products;
    const [category] = demoCatalog.categories;
    const [collection] = demoCatalog.collections;
    const [promotion] = demoCatalog.promotions;
    const broken: DemoCatalog = {
      images: [demoCatalog.images[0]!, demoCatalog.images[0]!],
      categories: [{ ...category!, parent: "nowhere", name: { ...category!.name, de: "Pflege" } }],
      collections: [{ ...collection!, products: ["ghost"] }],
      products: [
        {
          ...product!,
          categories: ["nowhere"],
          photos: [
            { image: "missing", variants: ["ghost/variant"] },
            { image: demoCatalog.images[0]!.key, variants: [] },
          ],
          variants: [{ ...product!.variants[0]!, sku: "REAL-1" }],
          components: [{ variant: "ghost/variant", quantity: 1 }],
        },
      ],
      promotions: [{ ...promotion!, name: "Rebaja", products: ["ghost"] }],
    };
    expect(catalogErrors(broken)).toEqual([
      `image ${demoCatalog.images[0]!.key}: duplicate key`,
      `${category!.key}: name without "Demo · "`,
      `category ${category!.key}: unknown parent nowhere`,
      `${promotion!.key}: name without "Demo · "`,
      `promotion ${promotion!.key}: unknown product ghost`,
      `collection ${collection!.key}: unknown product ghost`,
      `product ${product!.key}: unknown category nowhere`,
      `product ${product!.key}: unknown image missing`,
      `product ${product!.key}: unknown variant ghost/variant`,
      `product ${product!.key}: unknown component ghost/variant`,
      `variant ${product!.variants[0]!.key}: SKU without "DEMO-"`,
    ]);
  });
});
