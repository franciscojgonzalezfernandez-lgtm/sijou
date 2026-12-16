import { revalidateTag } from "next/cache";
import type { CollectionSlug, TextField, Validate, Where } from "payload";

import { slugify } from "@/domain/products/slug";

/** Cache tag for everything the storefront reads from the catalog. */
export const CATALOG_TAG = "catalog";

/**
 * Expire the storefront's catalog cache so publishing, hiding or archiving shows at once.
 * Outside a Next.js request (seed script, migrations) there is no cache to expire.
 */
export function expireCatalog(): void {
  try {
    revalidateTag(CATALOG_TAG, { expire: 0 });
  } catch {
    // Not running inside Next.js: nothing cached to expire.
  }
}

/**
 * F-021 D-3: cache tag of one product's stock. Stock changes per variant, but every listing
 * (and the product page) that shows the product carries its tag, so the whole product is
 * refreshed and only where it appears.
 */
export function stockTag(productId: number): string {
  return `stock:${productId}`;
}

/** Expire one product's stock tag after a committed stock change. */
export function expireProductStock(productId: number | null): void {
  if (productId === null) return;
  try {
    revalidateTag(stockTag(productId), { expire: 0 });
  } catch {
    // Not running inside Next.js (scripts, integration tests without the mock).
  }
}

/**
 * Localized slug (F-010 CA-6): generated from `name` in the language being edited when empty,
 * editable, URL-safe and unique per language within the collection.
 */
export function slugField(
  collection: CollectionSlug,
  /** A further rule: the reason a slug is refused, or null. */
  refuse: (slug: string) => string | null = () => null,
): TextField {
  const validate: Validate<string> = async (value, { req, id }) => {
    if (!value) return true;
    if (value !== slugify(value)) return "Solo minúsculas sin acentos, números y guiones.";
    const refused = refuse(value);
    if (refused) return refused;
    const locale = typeof req.locale === "string" && req.locale !== "all" ? req.locale : undefined;
    const clash = await req.payload.find({
      collection,
      locale,
      where: {
        and: [{ slug: { equals: value } }, ...(id ? [{ id: { not_equals: id } }] : [])],
      },
      limit: 1,
      depth: 0,
      pagination: false,
      req,
    });
    return clash.docs.length === 0 ? true : "Ya existe otro elemento con este slug en este idioma.";
  };

  return {
    name: "slug",
    type: "text",
    label: "Slug (URL)",
    localized: true,
    index: true,
    admin: {
      description: "Se genera a partir del nombre si lo dejas vacío. Una por idioma.",
    },
    hooks: {
      beforeValidate: [
        ({ value, siblingData }): unknown => {
          const current: unknown = value;
          if (typeof current === "string" && current.trim()) return slugify(current);
          const name = (siblingData as { name?: unknown }).name;
          return typeof name === "string" && name.trim() ? slugify(name) : current;
        },
      ],
    },
    validate,
  };
}

/**
 * F-008 D-1: marks demo data and identifies it across runs (`lavender-cream`, `lavender-cream/50ml`).
 * Hidden in the admin and closed to the API: only the demo script writes it (Local API).
 */
export const demoKeyField: TextField = {
  name: "demoKey",
  type: "text",
  label: "Clave de demostración",
  unique: true,
  admin: { hidden: true, disableListColumn: true, disableListFilter: true },
  access: { create: () => false, update: () => false },
};

/**
 * The same rule as a query filter (`isVisibleInStore`), for every public read of products: the
 * product page, the listings, and later search (F-023) and the sitemap (F-025).
 */
export const shopProductWhere: Where = {
  and: [
    { status: { equals: "published" } },
    // `kind` may be null on rows written before F-015: they are standard products.
    { or: [{ kind: { not_equals: "packaging" } }, { kind: { exists: false } }] },
  ],
};
