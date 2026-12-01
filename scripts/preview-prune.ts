/**
 * One-off: removes the catalogue rows that E2E runs left on the shared preview database before
 * the E2E teardown existed (ADR-15). Same rules as `e2e/cleanup.ts`, without the time window:
 * everything that is neither seed (F-002 CA-7) nor demo (F-008, `demoKey`) data goes; products
 * and variants with stock history are archived or switched off instead (F-013 D-3).
 * Usage: `DATABASE_URL=<preview> PREVIEW_PRUNE=yes pnpm exec tsx scripts/preview-prune.ts`.
 */
import { getPayload, type Payload } from "payload";

import config from "../src/payload.config";
import { SEED_SKU, seedProduct, seedTaxonomy } from "./seed-data";

if (process.env.VERCEL_ENV === "production" || process.env.PREVIEW_PRUNE !== "yes") {
  throw new Error("Refusing to prune: set PREVIEW_PRUNE=yes, never in production.");
}

type Collection = "products" | "variants" | "product-collections" | "categories" | "media";

interface Doc {
  id: number;
  slug?: string | null;
  sku?: string | null;
  status?: string | null;
  demoKey?: string | null;
  gallery?: { image?: number | { id: number } | null }[] | null;
  headerImage?: number | { id: number } | null;
  product?: number | { id: number } | null;
}

const seedSlugs = new Set<string>([
  seedProduct.slug.es,
  seedTaxonomy.category.slug.es,
  seedTaxonomy.subcategory.slug.es,
  seedTaxonomy.collection.slug.es,
]);
const keep = (doc: Doc) =>
  Boolean(doc.demoKey) || (doc.slug != null && seedSlugs.has(doc.slug)) || doc.sku === SEED_SKU;
const idOf = (value: number | { id: number } | null | undefined) =>
  typeof value === "object" && value !== null ? value.id : (value ?? null);

const payload = await getPayload({ config });
const report = { deleted: 0, archived: 0, kept: 0 };

async function all(collection: Collection): Promise<Doc[]> {
  const { docs } = await payload.find({
    collection,
    locale: "es",
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  return (docs as unknown as Doc[]).filter((doc) => !keep(doc));
}

async function remove(collection: Collection, id: number): Promise<boolean> {
  try {
    await payload.delete({ collection, id, overrideAccess: true });
    return true;
  } catch {
    return false;
  }
}

async function update(
  collection: "products" | "variants",
  id: number,
  data: Record<string, unknown>,
): Promise<boolean> {
  try {
    await payload.update({ collection, id, locale: "es", data, overrideAccess: true });
    return true;
  } catch (error) {
    payload.logger.warn(`Preview prune: ${collection} ${id} left as it is (${String(error)})`);
    return false;
  }
}

async function prune(payload: Payload) {
  // Photos still shown by seed or demo products, collections and categories, which stay.
  const keptMedia = new Set<number>();
  const keptProducts = new Set<number>();
  for (const collection of ["products", "product-collections", "categories"] as const) {
    const { docs } = await payload.find({
      collection,
      locale: "es",
      depth: 0,
      pagination: false,
      overrideAccess: true,
    });
    for (const doc of (docs as unknown as Doc[]).filter(keep)) {
      if (collection === "products") keptProducts.add(doc.id);
      for (const id of [
        ...(doc.gallery ?? []).map((item) => idOf(item.image)),
        idOf(doc.headerImage),
      ])
        if (id) keptMedia.add(id);
    }
  }

  for (const product of await all("products")) {
    if (await remove("products", product.id)) {
      report.deleted++;
      continue;
    }
    for (const item of product.gallery ?? []) {
      const id = idOf(item.image);
      if (id) keptMedia.add(id);
    }
    // Only what the shop shows: drafts and hidden products stay out of it as they are.
    if (
      product.status === "published" &&
      (await update("products", product.id, { status: "archived" }))
    )
      report.archived++;
    else report.kept++;
  }

  // Variants of products that stay: removed, or switched off with stock history. Those of the
  // products left above (archived, draft, hidden) stay with them, out of the shop.
  for (const variant of await all("variants")) {
    const product = idOf(variant.product);
    if (product === null || !keptProducts.has(product)) report.kept++;
    else if (await remove("variants", variant.id)) report.deleted++;
    else if (await update("variants", variant.id, { active: false })) report.archived++;
    else report.kept++;
  }

  for (const collection of await all("product-collections")) {
    if (await remove("product-collections", collection.id)) report.deleted++;
    else {
      const id = idOf(collection.headerImage);
      if (id) keptMedia.add(id);
      report.kept++;
    }
  }

  let categories = await all("categories");
  for (let pass = 0; pass < 10 && categories.length > 0; pass++) {
    const left: Doc[] = [];
    for (const category of categories)
      if (await remove("categories", category.id)) report.deleted++;
      else left.push(category);
    if (left.length === categories.length) break;
    categories = left;
  }
  report.kept += categories.length;

  for (const media of await all("media")) {
    if (keptMedia.has(media.id)) report.kept++;
    else if (await remove("media", media.id)) report.deleted++;
    else report.kept++;
  }
}

await prune(payload);
payload.logger.info(`Preview prune: ${JSON.stringify(report)}`);
process.exit(0);
