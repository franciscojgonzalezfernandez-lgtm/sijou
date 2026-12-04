import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { draftMode } from "next/headers";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG, shopProductWhere } from "@/collections/shared";
import { serverEnv } from "@/env";
import { firstParagraph } from "@/domain/catalog/rich-text";
import { isCollectionVisible, nextVisibilityChange } from "@/domain/catalog/taxonomy";
import { buildBreadcrumbs, isCategoryVisible } from "@/domain/catalog/tree";
import {
  announcementCacheSeconds,
  type AnnouncementInput,
  announcementVisible,
} from "@/domain/home/announcement";
import { COLLECTION_LIMITS } from "@/domain/home/blocks";
import { type LinkInput, type LinkTarget, type LinkTargets, resolveLink } from "@/domain/home/link";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import { ANNOUNCEMENT_TAG } from "@/globals/Announcement";
import { HOME_TAG } from "@/globals/Home";
import type { Locale } from "@/i18n/locales";

import { listingPage, orderedEntries, type ProductCard } from "./listing";
import { categoryTree } from "./navigation";

type Data = Record<string, unknown>;

export type HomeImage = ResponsiveImage & { alt: string };

export interface HomeLink {
  label: string;
  target: LinkTarget;
}

export interface HomeSlide {
  id: string;
  image: HomeImage | null;
  title: string;
  text: string | null;
  button: HomeLink | null;
}

/** One block of the home page, ready to render in one language (F-024 CA-1). */
export type HomeSection =
  | { type: "hero"; id: string; slides: HomeSlide[] }
  | { type: "featuredProducts"; id: string; title: string; products: ProductCard[] }
  | {
      type: "featuredCollection";
      id: string;
      name: string;
      description: string | null;
      slug: string;
      products: ProductCard[];
    }
  | {
      type: "textImage";
      id: string;
      title: string;
      text: string | null;
      image: HomeImage | null;
      imageSide: "left" | "right";
      link: HomeLink | null;
    };

export interface HomePage {
  /** Draft mode (CA-4): the page shows the latest draft and says so. */
  preview: boolean;
  sections: HomeSection[];
}

export interface AnnouncementBar {
  text: string;
  link: LinkTarget | null;
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? idOf((value as Data).id)
      : null;

const rows = (value: unknown): Data[] => (Array.isArray(value) ? (value as Data[]) : []);
const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

function linkInput(value: unknown): LinkInput | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Data;
  return {
    type: (raw.type as LinkInput["type"]) ?? null,
    product: idOf(raw.product),
    category: idOf(raw.category),
    collection: idOf(raw.collection),
    page: str(raw.page),
    url: str(raw.url),
  };
}

/** Everything the links point to, visible in this language (D-4). */
async function linkTargets(
  payload: Payload,
  locale: Locale,
  links: readonly (LinkInput | null)[],
): Promise<{ targets: LinkTargets; collectionSeconds: number | null }> {
  const pick = (key: "product" | "category" | "collection") => [
    ...new Set(links.flatMap((l) => (l?.type === key && l[key] !== null ? [l[key]!] : []))),
  ];
  const [productIds, categoryIds, collectionIds] = [
    pick("product"),
    pick("category"),
    pick("collection"),
  ];
  const [products, tree, collections] = await Promise.all([
    productIds.length
      ? payload.find({
          collection: "products",
          locale,
          where: { and: [{ id: { in: productIds } }, shopProductWhere] },
          select: { slug: true },
          depth: 0,
          pagination: false,
        })
      : null,
    categoryIds.length ? categoryTree(payload) : null,
    collectionIds.length ? visibleCollections(payload, locale, collectionIds) : null,
  ]);
  const categories = new Map<number, string[]>();
  for (const id of categoryIds) {
    if (tree && isCategoryVisible(tree, id, locale)) {
      const path = buildBreadcrumbs(tree, id, locale).at(-1)?.path;
      if (path) categories.set(id, path);
    }
  }
  return {
    targets: {
      products: new Map(
        (products?.docs ?? []).flatMap((doc) => (doc.slug ? [[doc.id, doc.slug]] : [])),
      ),
      categories,
      collections: new Map(
        [...(collections?.docs.values() ?? [])].map((doc) => [doc.id, doc.slug]),
      ),
    },
    collectionSeconds: collections?.seconds ?? null,
  };
}

interface VisibleCollection {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  products: number[];
}

/**
 * Collections published and inside their dates now, with the seconds until the next date that
 * changes that (the cache entry must not outlive it, as on a collection page).
 */
async function visibleCollections(
  payload: Payload,
  locale: Locale,
  ids: readonly number[],
): Promise<{ docs: Map<number, VisibleCollection>; seconds: number | null }> {
  const { docs } = await payload.find({
    collection: "product-collections",
    locale,
    where: { and: [{ id: { in: [...ids] } }, { status: { equals: "published" } }] },
    depth: 0,
    pagination: false,
  });
  const now = new Date();
  const found = new Map<number, VisibleCollection>();
  let seconds: number | null = null;
  for (const doc of docs) {
    const next = nextVisibilityChange(doc, now);
    if (next !== null) seconds = seconds === null ? next : Math.min(seconds, next);
    if (!doc.name || !doc.slug || !isCollectionVisible(doc, now)) continue;
    found.set(doc.id, {
      id: doc.id,
      name: doc.name,
      slug: doc.slug,
      description: firstParagraph(doc.description),
      products: (doc.products ?? []).map(idOf).filter((id): id is number => id !== null),
    });
  }
  return { docs: found, seconds };
}

/** The photos the blocks use, in this language, keyed by id. */
async function images(
  payload: Payload,
  locale: Locale,
  ids: readonly number[],
): Promise<Map<number, HomeImage>> {
  if (ids.length === 0) return new Map();
  const { docs } = await payload.find({
    collection: "media",
    locale,
    where: { id: { in: [...new Set(ids)] } },
    depth: 0,
    pagination: false,
  });
  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;
  return new Map(
    docs.flatMap((doc) => {
      const image = responsiveImage(doc, origin);
      return image ? [[doc.id, { ...image, alt: doc.alt ?? "" }] as const] : [];
    }),
  );
}

/** The cards of these products, in this order, sellable ones only (F-021 rules). */
async function cards(
  payload: Payload,
  locale: Locale,
  ids: readonly number[],
  limit: number,
): Promise<ProductCard[]> {
  const entries = await orderedEntries(payload, locale, ids);
  if (entries.length === 0) return [];
  return (await listingPage(payload, locale, entries, 1)).products.slice(0, limit);
}

/**
 * The home page in one language (F-024 CA-1): its published blocks or, in draft mode (CA-4), its
 * latest draft. Products archived or sold out of the shop drop out, and a block left with
 * nothing to show is left out (edge case). Cached until the home page, the catalogue or a shown
 * product's stock changes; draft mode skips the cache.
 */
export async function getHome(locale: Locale): Promise<HomePage> {
  "use cache";
  cacheTag(HOME_TAG, CATALOG_TAG);
  const { isEnabled: preview } = await draftMode();

  const payload = await getPayload({ config });
  const doc = (await payload.findGlobal({
    slug: "home",
    locale,
    draft: preview,
    depth: 0,
  })) as unknown as Data;
  // Never published yet: the shop keeps the «Brisa» hero (plan, «Resumen técnico»).
  const blocks = preview || doc._status === "published" ? rows(doc.blocks) : [];
  if (blocks.length === 0) return { preview, sections: [] };

  const slides = blocks.flatMap((block) => (block.blockType === "hero" ? rows(block.slides) : []));
  const links = [
    ...slides.map((slide) => linkInput(slide.link)),
    ...blocks.flatMap((block) => (block.blockType === "textImage" ? [linkInput(block.link)] : [])),
  ];
  const collectionIds = blocks.flatMap((block) =>
    block.blockType === "featuredCollection" && idOf(block.collection) !== null
      ? [idOf(block.collection)!]
      : [],
  );
  const imageIds = [
    ...slides.map((slide) => idOf(slide.image)),
    ...blocks.map((block) => (block.blockType === "textImage" ? idOf(block.image) : null)),
  ].filter((id): id is number => id !== null);

  const [{ targets, collectionSeconds }, photos, collections] = await Promise.all([
    linkTargets(payload, locale, links),
    images(payload, locale, imageIds),
    collectionIds.length ? visibleCollections(payload, locale, collectionIds) : null,
  ]);
  const seconds = [collectionSeconds, collections?.seconds ?? null].filter(
    (s): s is number => s !== null,
  );
  if (seconds.length) {
    const s = Math.min(...seconds);
    cacheLife({ stale: s, revalidate: s, expire: s + 1 });
  }

  const link = (value: unknown, label: unknown): HomeLink | null => {
    const target = resolveLink(linkInput(value), targets);
    const text = str(label);
    return target && text ? { label: text, target } : null;
  };
  const photo = (value: unknown) => {
    const id = idOf(value);
    return id === null ? null : (photos.get(id) ?? null);
  };

  const sections = await Promise.all(
    blocks.map(async (block, index): Promise<HomeSection | null> => {
      const id = str(block.id) ?? `block-${index}`;
      switch (block.blockType) {
        case "hero": {
          const shown = rows(block.slides).flatMap((slide, s): HomeSlide[] => {
            const title = str(slide.title);
            return title
              ? [
                  {
                    id: str(slide.id) ?? `${id}-${s}`,
                    image: photo(slide.image),
                    title,
                    text: str(slide.text),
                    button: link(slide.link, slide.buttonLabel),
                  },
                ]
              : [];
          });
          return shown.length ? { type: "hero", id, slides: shown } : null;
        }
        case "featuredProducts": {
          const ids = rows(block.products)
            .map(idOf)
            .filter((v): v is number => v !== null);
          const title = str(block.title);
          const products = await cards(payload, locale, ids, ids.length);
          return title && products.length
            ? { type: "featuredProducts", id, title, products }
            : null;
        }
        case "featuredCollection": {
          const found = collections?.docs.get(idOf(block.collection) ?? -1);
          if (!found) return null;
          const limit = typeof block.limit === "number" ? block.limit : COLLECTION_LIMITS.default;
          const products = await cards(payload, locale, found.products, limit);
          return products.length
            ? {
                type: "featuredCollection",
                id,
                name: found.name,
                description: found.description,
                slug: found.slug,
                products,
              }
            : null;
        }
        case "textImage": {
          const title = str(block.title);
          return title
            ? {
                type: "textImage",
                id,
                title,
                text: str(block.text),
                image: photo(block.image),
                imageSide: block.imageSide === "right" ? "right" : "left",
                link: link(block.link, block.linkLabel),
              }
            : null;
        }
        default:
          return null;
      }
    }),
  );
  return { preview, sections: sections.filter((s): s is HomeSection => s !== null) };
}

/**
 * The announcement bar in one language, or `null` (F-024 CA-3). The cache entry lives until the
 * bar's next start or end, so it shows and expires on time without anyone saving.
 */
export async function getAnnouncement(locale: Locale): Promise<AnnouncementBar | null> {
  "use cache";
  cacheTag(ANNOUNCEMENT_TAG, CATALOG_TAG);

  const payload = await getPayload({ config });
  const doc = (await payload.findGlobal({
    slug: "announcement",
    locale,
    depth: 0,
  })) as unknown as Data;
  const bar: AnnouncementInput = {
    active: Boolean(doc.active),
    startsAt: str(doc.startsAt),
    endsAt: str(doc.endsAt),
  };
  const now = new Date();
  const seconds = announcementCacheSeconds(bar, now);
  // Expires (not just goes stale) at the next start or end, so the bar changes on time without a
  // save (CA-3). Within 5 minutes of one, Next leaves it out of the prerendered shell.
  cacheLife({ stale: seconds, revalidate: seconds, expire: seconds + 1 });

  const text = str(doc.text);
  if (!text || !announcementVisible(bar, now)) return null;
  const input = linkInput(doc.link);
  if (!input?.type) return { text, link: null };
  const { targets } = await linkTargets(payload, locale, [input]);
  return { text, link: resolveLink(input, targets) };
}
