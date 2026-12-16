import "server-only";

import config from "@payload-config";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG } from "@/collections/shared";
import { serverEnv } from "@/env";
import { buildMenu, type Menu } from "@/domain/catalog/menu";
import { firstParagraph } from "@/domain/catalog/rich-text";
import { isCollectionVisible, nextVisibilityChange } from "@/domain/catalog/taxonomy";
import {
  buildBreadcrumbs,
  buildTree,
  childrenOf,
  type CategoryNode,
  type CategoryTree,
  type Crumb,
  isCategoryVisible,
  type Localized,
  resolveCategoryPath,
} from "@/domain/catalog/tree";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import { locales, type Locale } from "@/i18n/locales";
import type { Media } from "@/payload-types";

import { readBlogIndex } from "./blog";
import { readPageLinks } from "./pages";

interface Taxonomy {
  name: string;
  description: SerializedEditorState | null;
  /** `seo.title` written in the admin, used as is (F-025 CA-1); null for the automatic one. */
  seoTitle: string | null;
  /** `seo.description`, else the first paragraph of the text, else nothing. */
  seoDescription: string | null;
  image: (ResponsiveImage & { alt: string }) | null;
}

export interface StoreCategory extends Taxonomy {
  id: number;
  breadcrumbs: Crumb[];
  /** Slug path of the same category in each language (for hreflang and the switcher). */
  paths: Record<Locale, string[]>;
  children: { name: string; path: string[] }[];
}

export interface StoreCollection extends Taxonomy {
  slugs: Record<Locale, string>;
}

type Doc = Record<string, unknown>;

export async function categoryTree(payload: Payload): Promise<CategoryTree> {
  const { docs } = await payload.find({
    collection: "categories",
    locale: "all",
    depth: 0,
    pagination: false,
    select: { name: true, slug: true, parent: true, position: true, status: true },
  });
  return buildTree(
    docs.map((doc): CategoryNode => ({
      id: doc.id,
      parent: typeof doc.parent === "object" ? (doc.parent?.id ?? null) : (doc.parent ?? null),
      position: doc.position ?? 0,
      status: doc.status,
      names: doc.name as unknown as Localized,
      slugs: doc.slug as unknown as Localized,
    })),
  );
}

function headerImage(value: unknown): Taxonomy["image"] {
  const media = typeof value === "object" && value !== null ? (value as Media) : null;
  const image = responsiveImage(media, serverEnv().NEXT_PUBLIC_SITE_URL);
  return image && media ? { ...image, alt: media.alt ?? "" } : null;
}

function texts(doc: Doc): Taxonomy {
  const description = (doc.description as SerializedEditorState | null | undefined) ?? null;
  const seo = (doc.seo ?? {}) as { title?: string | null; description?: string | null };
  return {
    name: doc.name as string,
    description,
    seoTitle: seo.title?.trim() || null,
    seoDescription: seo.description?.trim() || firstParagraph(description),
    image: headerImage(doc.headerImage),
  };
}

/**
 * A visible category by its slug path in one language (F-012 CA-1, CA-6), with breadcrumbs and
 * visible subcategories. Its products come from `getCategoryListing` (F-021). Cached until the catalog
 * changes (category, product, variant and photo hooks expire the `catalog` tag).
 */
export async function getCategoryByPath(
  locale: Locale,
  segments: string[],
): Promise<StoreCategory | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("max");

  const payload = await getPayload({ config });
  const tree = await categoryTree(payload);
  const node = resolveCategoryPath(tree, locale, segments);
  if (!node || !isCategoryVisible(tree, node.id, locale)) return null;

  const doc = await payload.findByID({ collection: "categories", id: node.id, locale, depth: 1 });

  return {
    ...texts(doc as unknown as Doc),
    id: node.id,
    breadcrumbs: buildBreadcrumbs(tree, node.id, locale),
    paths: Object.fromEntries(
      locales.map((l) => [l, buildBreadcrumbs(tree, node.id, l).at(-1)?.path ?? []]),
    ) as Record<Locale, string[]>,
    children: childrenOf(tree, node.id)
      .filter((child) => isCategoryVisible(tree, child.id, locale))
      .map((child) => ({
        name: child.names[locale] as string,
        path: buildBreadcrumbs(tree, child.id, locale).at(-1)?.path ?? [],
      })),
  };
}

/** Slug paths of every visible category in one language, for `generateStaticParams`. */
export async function getCategoryPaths(locale: Locale): Promise<string[][]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("max");

  const tree = await categoryTree(await getPayload({ config }));
  return [...tree.keys()]
    .filter((id) => isCategoryVisible(tree, id, locale))
    .map((id) => buildBreadcrumbs(tree, id, locale).at(-1)?.path ?? [])
    .filter((path) => path.length > 0);
}

/**
 * A collection visible right now in one language (F-012 CA-4, CA-6). Its products come from
 * `getCollectionListing` (F-021). A tag expiry does not fire when a visibility date arrives, so the cache
 * entry lives only until the next date that changes what the shop shows.
 */
export async function getVisibleCollection(
  locale: Locale,
  slug: string,
): Promise<StoreCollection | null> {
  "use cache";
  cacheTag(CATALOG_TAG);

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "product-collections",
    locale,
    where: { slug: { equals: slug } },
    depth: 1,
    limit: 1,
    pagination: false,
  });
  const doc = docs[0];
  const now = new Date();
  const seconds = doc ? nextVisibilityChange(doc, now) : null;
  if (seconds === null) cacheLife("max");
  else cacheLife({ stale: seconds, revalidate: seconds, expire: seconds + 1 });

  if (!doc || !isCollectionVisible(doc, now)) {
    return null;
  }
  const all = await payload.findByID({
    collection: "product-collections",
    id: doc.id,
    locale: "all",
    depth: 0,
    select: { slug: true },
  });
  const slugs = (all.slug ?? {}) as unknown as Partial<Record<Locale, string>>;
  if (locales.some((l) => !slugs[l])) return null;

  return {
    ...texts(doc as unknown as Doc),
    slugs: slugs as Record<Locale, string>,
  };
}

export interface CollectionHead {
  name: string;
  seoTitle: string | null;
  seoDescription: string | null;
  slugs: Record<Locale, string>;
}

/**
 * A published collection's title, description and slugs, ignoring its dates: for metadata and
 * the language switcher, which must not depend on the clock (the body checks the dates).
 */
export async function getCollectionHead(
  locale: Locale,
  slug: string,
): Promise<CollectionHead | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("max");

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "product-collections",
    locale,
    where: { and: [{ slug: { equals: slug } }, { status: { equals: "published" } }] },
    depth: 0,
    limit: 1,
    pagination: false,
  });
  const doc = docs[0];
  if (!doc) return null;
  const all = await payload.findByID({
    collection: "product-collections",
    id: doc.id,
    locale: "all",
    depth: 0,
    select: { slug: true },
  });
  const slugs = (all.slug ?? {}) as unknown as Partial<Record<Locale, string>>;
  if (locales.some((l) => !slugs[l])) return null;
  const { name, seoTitle, seoDescription } = texts(doc as unknown as Doc);
  return { name, seoTitle, seoDescription, slugs: slugs as Record<Locale, string> };
}

/** Slugs of collections visible now in one language, for `generateStaticParams`. */
export async function getCollectionSlugs(locale: Locale): Promise<string[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("hours");

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "product-collections",
    locale,
    where: { status: { equals: "published" } },
    select: { name: true, slug: true, status: true, visibleFrom: true, visibleUntil: true },
    depth: 0,
    pagination: false,
  });
  const now = new Date();
  return docs.flatMap((doc) => (doc.slug && isCollectionVisible(doc, now) ? [doc.slug] : []));
}

/**
 * The shop menu in one language (F-020 CA-3): fixed links, visible category tree and the visible
 * collections marked «Mostrar en el menú». Like a collection page, the entry lives only until the
 * next visibility date of those collections.
 */
export async function getMenu(locale: Locale): Promise<Menu> {
  "use cache";
  cacheTag(CATALOG_TAG);

  const payload = await getPayload({ config });
  const [pages, blog, tree, { docs }] = await Promise.all([
    readPageLinks(payload, locale),
    readBlogIndex(payload, locale),
    categoryTree(payload),
    payload.find({
      collection: "product-collections",
      locale,
      where: { and: [{ showInMenu: { equals: true } }, { status: { equals: "published" } }] },
      select: {
        name: true,
        slug: true,
        status: true,
        visibleFrom: true,
        visibleUntil: true,
        showInMenu: true,
      },
      depth: 0,
      pagination: false,
    }),
  ]);
  const now = new Date();
  const changes = docs
    .map((doc) => nextVisibilityChange(doc, now))
    .filter((seconds): seconds is number => seconds !== null);
  if (changes.length === 0) cacheLife("max");
  else {
    const seconds = Math.min(...changes);
    cacheLife({ stale: seconds, revalidate: seconds, expire: seconds + 1 });
  }
  const menu = buildMenu(tree, docs, locale, now);
  return {
    ...menu,
    fixed: blog.posts.length > 0 ? [...menu.fixed, "blog"] : menu.fixed,
    pages: pages.filter((p) => p.showInMenu),
  };
}
