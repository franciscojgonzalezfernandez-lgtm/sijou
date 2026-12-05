import { productStatuses } from "@/domain/products/status";
import { ATTRIBUTES } from "@/domain/products/variant-options";
import { LOW_STOCK } from "@/domain/catalog/listing";

import {
  DEMO_CODE,
  DEMO_PREFIX,
  DETAIL_FIELDS,
  type DemoCatalog,
  type DemoCategory,
  type DemoProduct,
} from "./catalog";

const units = (product: DemoProduct) =>
  product.variants.map((variant) => variant.lots.reduce((sum, lot) => sum + lot.quantity, 0));

const total = (product: DemoProduct) => units(product).reduce((sum, n) => sum + n, 0);

function depth(categories: DemoCategory[], category: DemoCategory): number {
  const parent = categories.find((candidate) => candidate.key === category.parent);
  return parent ? 1 + depth(categories, parent) : 1;
}

/**
 * F-008 CA-3…CA-7: the states of the spec that the catalogue does not cover yet. A test requires
 * this to be empty, so removing a case from the catalogue fails the build.
 */
export function missingStates(catalog: DemoCatalog): string[] {
  const { products, categories, collections } = catalog;
  // F-016: packaging is not a catalogue product, so it never counts for the shop's states.
  const packaging = products.filter((p) => p.packaging && p.status === "published");
  const published = products.filter((p) => p.status === "published" && !p.packaging);
  const visible = new Set(
    categories.filter((category) => category.status === "published").map((c) => c.key),
  );
  const checks: [string, boolean][] = [
    ...productStatuses.map((status): [string, boolean] => [
      `status:${status}`,
      products.some((product) => product.status === status),
    ]),
    ["stock:plenty", published.some((p) => units(p).some((n) => n > LOW_STOCK))],
    [
      "stock:few",
      published.some((p) => p.variants.length === 1 && total(p) > 0 && total(p) <= LOW_STOCK),
    ],
    ["stock:soldOutLimited", published.some((p) => p.restockType === "limited" && total(p) === 0)],
    [
      "stock:soldOutReplenishable",
      published.some((p) => p.restockType === "replenishable" && total(p) === 0),
    ],
    [
      "stock:oneVariantInStock",
      published.some((p) => p.variants.length > 1 && units(p).filter((n) => n > 0).length === 1),
    ],
    [
      "stock:expiringSoon",
      published.some((p) => p.variants.some((v) => v.lots.some((lot) => lot.kind === "soon"))),
    ],
    ["data:noVariants", published.some((p) => p.options.length === 0)],
    ...ATTRIBUTES.map((attribute): [string, boolean] => [
      `data:attribute:${attribute}`,
      published.some((p) => p.options.some((option) => option.attribute === attribute)),
    ]),
    [
      "data:photoPerVariant",
      published.some((p) => p.photos.some((photo) => photo.variants.length > 0)),
    ],
    [
      "data:allDetails",
      published.some((p) => DETAIL_FIELDS.every((field) => p.details[field] !== undefined)),
    ],
    ["data:noDetails", published.some((p) => Object.keys(p.details).length === 0)],
    [
      "data:netQuantity",
      published.some((p) => p.variants.some((v) => v.netQuantity !== undefined)),
    ],
    ["category:threeLevels", categories.some((category) => depth(categories, category) === 3)],
    ["category:hidden", categories.some((category) => category.status === "hidden")],
    [
      "category:archivedRedirect",
      products.some((p) => p.status === "archived" && p.categories.some((key) => visible.has(key))),
    ],
    [
      "collection:visible",
      collections.some((c) => c.status === "published" && c.visibleInDays === undefined),
    ],
    [
      "collection:future",
      collections.some((c) => c.status === "published" && (c.visibleInDays ?? 0) > 0),
    ],
    ["pack", published.some((p) => (p.components?.length ?? 0) > 0)],
    ["packaging:offered", packaging.some((p) => total(p) > 0)],
    ["packaging:soldOut", packaging.some((p) => total(p) === 0)],
    // F-031 D-6: the cart can offer countries only with shipping rules.
    ["shipping", catalog.shipping?.zones.some((zone) => zone.countries.includes("CH")) ?? false],
    [
      "promotion:active",
      catalog.promotions.some((promotion) =>
        promotion.products.some((key) => published.some((p) => p.key === key)),
      ),
    ],
  ];
  return checks.flatMap(([state, covered]) => (covered ? [] : [state]));
}

/** F-008: references that point nowhere, duplicate keys and names without the demo prefix. */
export function catalogErrors(catalog: DemoCatalog): string[] {
  const errors: string[] = [];
  const keys = (kind: string, list: { key: string }[]) => {
    const seen = new Set<string>();
    for (const { key } of list) {
      if (seen.has(key)) errors.push(`${kind} ${key}: duplicate key`);
      seen.add(key);
    }
    return seen;
  };
  const images = keys("image", catalog.images);
  const categories = keys("category", catalog.categories);
  const products = keys("product", catalog.products);
  keys("collection", catalog.collections);
  keys("promotion", catalog.promotions);
  keys(
    "variant",
    catalog.products.flatMap((p) => p.variants),
  );

  const named = [...catalog.categories, ...catalog.collections, ...catalog.products];
  for (const { key, name } of named) {
    if (Object.values(name).some((text) => !text.startsWith(DEMO_PREFIX))) {
      errors.push(`${key}: name without "${DEMO_PREFIX}"`);
    }
  }
  for (const category of catalog.categories) {
    if (category.parent !== null && !categories.has(category.parent)) {
      errors.push(`category ${category.key}: unknown parent ${category.parent}`);
    }
  }
  for (const promotion of catalog.promotions) {
    if (!promotion.name.startsWith(DEMO_PREFIX)) {
      errors.push(`${promotion.key}: name without "${DEMO_PREFIX}"`);
    }
    for (const key of promotion.products) {
      if (!products.has(key)) errors.push(`promotion ${promotion.key}: unknown product ${key}`);
    }
  }
  for (const collection of catalog.collections) {
    for (const key of collection.products) {
      if (!products.has(key)) errors.push(`collection ${collection.key}: unknown product ${key}`);
    }
  }
  // F-015: a pack's components come from products listed before it, which the writer saves first.
  const listed = new Set<string>();
  for (const product of catalog.products) {
    const variantKeys = new Set(product.variants.map((v) => v.key));
    for (const key of product.categories) {
      if (!categories.has(key)) errors.push(`product ${product.key}: unknown category ${key}`);
    }
    for (const photo of product.photos) {
      if (!images.has(photo.image)) {
        errors.push(`product ${product.key}: unknown image ${photo.image}`);
      }
      for (const key of photo.variants) {
        if (!variantKeys.has(key)) errors.push(`product ${product.key}: unknown variant ${key}`);
      }
    }
    for (const component of product.components ?? []) {
      if (!listed.has(component.variant)) {
        errors.push(`product ${product.key}: unknown component ${component.variant}`);
      }
    }
    for (const variant of product.variants) listed.add(variant.key);
    for (const variant of product.variants) {
      if (!variant.sku.startsWith(DEMO_CODE)) {
        errors.push(`variant ${variant.key}: SKU without "${DEMO_CODE}"`);
      }
    }
  }
  return errors;
}
