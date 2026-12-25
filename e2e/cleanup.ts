import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { request, type APIRequestContext, type FullConfig } from "@playwright/test";

import {
  lateSamples,
  SEED_SKU,
  seedProduct,
  seedReservations,
  seedTaxonomy,
} from "../scripts/seed-data";

/**
 * Every preview shares one database (ADR-15). The specs create products, variants, categories,
 * collections and photos on each run; left behind, they pile up run after run, and every build
 * and page then reads more of them (each published product is one more prerendered page, and the
 * listings read every published product). The global teardown removes what this run created:
 * documents created since the run started that are neither seed (F-002 CA-7) nor demo (F-008,
 * marked with `demoKey`) data. A product with stock history cannot be deleted (F-013 D-3): it is
 * archived instead, so it leaves the shop, its listings and the build.
 */
const RUN_FILE = path.join(import.meta.dirname, "../playwright/.auth/run.json");
const SESSION_FILE = path.join(import.meta.dirname, "../playwright/.auth/admin.json");

/** Called by the global setup: remembers when this run started. */
export async function markRunStart(): Promise<void> {
  // A minute of margin for clock skew between the runner and the database.
  const since = new Date(Date.now() - 60_000).toISOString();
  await writeFile(RUN_FILE, JSON.stringify({ since }));
}

interface Doc {
  id: number;
  slug?: string | null;
  sku?: string | null;
  status?: string;
  kind?: string | null;
  parent?: number | null;
  demoKey?: string | null;
  gallery?: { image?: number | null }[] | null;
  headerImage?: number | null;
}

const seedSlugs = new Set<string>([
  seedProduct.slug.es,
  seedReservations.slug,
  ...lateSamples.map((sample) => sample.slug),
  seedTaxonomy.category.slug.es,
  seedTaxonomy.subcategory.slug.es,
  seedTaxonomy.collection.slug.es,
]);

const seedSkus = new Set<string>([
  SEED_SKU,
  seedReservations.busy.sku,
  seedReservations.large.sku,
  ...lateSamples.map((sample) => sample.sku),
]);

const isSeedOrDemo = (doc: Doc) =>
  Boolean(doc.demoKey) ||
  (doc.slug != null && seedSlugs.has(doc.slug)) ||
  (doc.sku != null && seedSkus.has(doc.sku));

export default async function globalTeardown(config: FullConfig): Promise<void> {
  const [run, session] = await Promise.all([
    readFile(RUN_FILE, "utf8").catch(() => null),
    readFile(SESSION_FILE, "utf8").catch(() => null),
  ]);
  // No test admin (production, or no credentials): the specs created nothing.
  if (!run || !session) return;
  const { since } = JSON.parse(run) as { since: string };
  const { token } = JSON.parse(session) as { token: string };

  const { baseURL, extraHTTPHeaders } = config.projects[0]?.use ?? {};
  const context = await request.newContext({
    baseURL,
    extraHTTPHeaders: { ...extraHTTPHeaders, Authorization: `JWT ${token}` },
  });
  try {
    const report = await removeCreatedSince(context, since);
    console.log(`E2E cleanup since ${since}: ${JSON.stringify(report)}`);
  } catch (error) {
    // Cleanup must never fail the run; the next run (or the scheduled reset) catches up.
    console.warn("E2E cleanup failed", error);
  } finally {
    await context.dispose();
    await rm(RUN_FILE, { force: true });
  }
}

async function createdSince(
  context: APIRequestContext,
  collection: string,
  since: string,
): Promise<Doc[]> {
  const query = new URLSearchParams({
    "where[createdAt][greater_than_equal]": since,
    locale: "es",
    depth: "0",
    limit: "500",
  });
  const response = await context.get(`/api/${collection}?${query.toString()}`);
  if (!response.ok()) throw new Error(`GET ${collection} → ${response.status()}`);
  return ((await response.json()) as { docs: Doc[] }).docs.filter((doc) => !isSeedOrDemo(doc));
}

const remove = (context: APIRequestContext, collection: string, id: number) =>
  context.delete(`/api/${collection}/${id}`).then((response) => response.ok());

async function removeCreatedSince(context: APIRequestContext, since: string) {
  const report = { deleted: 0, archived: 0, kept: 0 };
  const keptMedia = new Set<number>();

  // Products first: deleting one deletes its variants (CA-8). Packs before the rest: a variant
  // that is still in a pack cannot be deleted (F-015).
  const products = (await createdSince(context, "products", since)).sort(
    (a, b) => Number(b.kind === "pack") - Number(a.kind === "pack"),
  );
  for (const product of products) {
    if (await remove(context, "products", product.id)) {
      report.deleted++;
      continue;
    }
    // Stock history: archive it if the shop shows it, and keep its photos.
    for (const item of product.gallery ?? []) if (item.image) keptMedia.add(item.image);
    if (product.status !== "published") {
      report.kept++;
      continue;
    }
    const archived = await context.patch(`/api/products/${product.id}?locale=es`, {
      data: { status: "archived" },
    });
    if (archived.ok()) report.archived++;
    else report.kept++;
  }

  // Variants the specs added to products that stay (the seed product). With stock history they
  // cannot go (D-3): switched off instead, so the product sells only its own variants again.
  for (const variant of await createdSince(context, "variants", since)) {
    if (await remove(context, "variants", variant.id)) {
      report.deleted++;
      continue;
    }
    const off = await context.patch(`/api/variants/${variant.id}`, { data: { active: false } });
    if (off.ok()) report.archived++;
    else report.kept++;
  }

  for (const collection of await createdSince(context, "product-collections", since)) {
    if (collection.headerImage) keptMedia.add(collection.headerImage);
    if (await remove(context, "product-collections", collection.id)) {
      keptMedia.delete(collection.headerImage ?? -1);
      report.deleted++;
    } else report.kept++;
  }

  // Categories: children before parents (a category with children cannot be deleted, CA-5).
  let categories = await createdSince(context, "categories", since);
  for (let pass = 0; pass < 5 && categories.length > 0; pass++) {
    const left: Doc[] = [];
    for (const category of categories) {
      if (await remove(context, "categories", category.id)) report.deleted++;
      else left.push(category);
    }
    if (left.length === categories.length) break;
    categories = left;
  }
  report.kept += categories.length;

  // Photos last, except those an archived product or a kept collection still shows.
  for (const media of await createdSince(context, "media", since)) {
    if (keptMedia.has(media.id)) {
      report.kept++;
      continue;
    }
    if (await remove(context, "media", media.id)) report.deleted++;
    else report.kept++;
  }
  return report;
}
