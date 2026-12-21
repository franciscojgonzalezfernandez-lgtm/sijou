import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG, shopProductWhere } from "@/collections/shared";
import { plainText } from "@/domain/catalog/rich-text";
import { buildBreadcrumbs, isCategoryVisible } from "@/domain/catalog/tree";
import {
  entryWords,
  rank,
  type SearchEntry,
  SUGGESTION_COUNT,
  cleanQuery,
  searchKey,
} from "@/domain/search/search";
import type { Locale } from "@/i18n/locales";

import { type Entry, type Listing, listingPage } from "./listing";
import { categoryTree } from "./navigation";

/** A product of the search index (plan D-1), with what a suggestion links to. */
export interface IndexEntry extends SearchEntry {
  slug: string;
}

/** One suggestion while typing (CA-5): the route turns the slug into the product URL. */
export interface Suggestion {
  name: string;
  slug: string;
}

const relationId = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

/** Ids of the products with at least one active variant: the only ones a listing shows. */
async function sellableProducts(payload: Payload): Promise<Set<number>> {
  const { docs } = await payload.find({
    collection: "variants",
    where: { active: { equals: true } },
    select: { product: true },
    depth: 0,
    pagination: false,
  });
  return new Set(docs.map((doc) => relationId(doc.product)).filter((id) => id !== null));
}

/**
 * The search index of one language (plan D-1): every shop product (CA-8: published, not packaging,
 * with an active variant) with the words of its name, descriptions, INCI and the names of its
 * visible categories and their ancestors (CA-1). Rebuilt when the catalogue changes.
 */
export async function searchIndex(locale: Locale): Promise<IndexEntry[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("hours");
  const payload = await getPayload({ config });
  const [{ docs }, tree, sellable] = await Promise.all([
    payload.find({
      collection: "products",
      locale,
      where: shopProductWhere,
      select: {
        name: true,
        slug: true,
        publishedAt: true,
        shortDescription: true,
        description: true,
        inci: true,
        categories: true,
      },
      depth: 0,
      pagination: false,
    }),
    categoryTree(payload),
    sellableProducts(payload),
  ]);
  return docs.flatMap((doc): IndexEntry[] => {
    if (!doc.name || !doc.slug || !sellable.has(doc.id)) return [];
    const categories = (doc.categories ?? [])
      .map(relationId)
      .filter((id) => id !== null && isCategoryVisible(tree, id, locale))
      .flatMap((id) => buildBreadcrumbs(tree, id as number, locale).map((crumb) => crumb.name));
    return [
      {
        id: doc.id,
        name: doc.name,
        slug: doc.slug,
        publishedAt: doc.publishedAt ?? null,
        words: entryWords({
          name: [doc.name],
          categories,
          shortDescription: [doc.shortDescription ?? ""],
          inci: [doc.inci ?? ""],
          description: [plainText(doc.description)],
        }),
      },
    ];
  });
}

/** The matching products of the index, most relevant first. */
async function matches(locale: Locale, query: string): Promise<IndexEntry[]> {
  const index = await searchIndex(locale);
  const byId = new Map(index.map((entry) => [entry.id, entry]));
  return rank(index, query, locale).flatMap((id) => byId.get(id) ?? []);
}

/** CA-4: one page of results, with the same cards as the listings. */
export async function getSearchListing(
  locale: Locale,
  query: string,
  page: number,
): Promise<Listing> {
  return searchListing(locale, searchKey(query), page);
}

async function searchListing(locale: Locale, query: string, page: number): Promise<Listing> {
  "use cache";
  cacheTag(CATALOG_TAG);
  const payload = await getPayload({ config });
  const found: Entry[] = (await matches(locale, cleanQuery(query))).map(
    ({ id, name, publishedAt }) => ({ id, name, publishedAt }),
  );
  return listingPage(payload, locale, found, page);
}

/** CA-5: the first products for a query being typed. */
export async function getSuggestions(locale: Locale, query: string): Promise<Suggestion[]> {
  return suggestions(locale, searchKey(query));
}

async function suggestions(locale: Locale, query: string): Promise<Suggestion[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("hours");
  const found = await matches(locale, cleanQuery(query));
  return found.slice(0, SUGGESTION_COUNT).map(({ name, slug }) => ({ name, slug }));
}
