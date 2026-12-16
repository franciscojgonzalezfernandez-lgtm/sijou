import "server-only";

import config from "@payload-config";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { cacheLife, cacheTag } from "next/cache";
import { draftMode } from "next/headers";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG } from "@/collections/shared";
import { readingMinutes } from "@/domain/blog/reading-time";
import { nextPublication } from "@/domain/blog/schedule";
import { timedCacheLife } from "@/domain/home/announcement";
import { imageIds } from "@/domain/pages/content";
import type { Locale } from "@/i18n/locales";

import { visiblePostWhere } from "./blog-links";
import { cards, type HomeImage, photosById } from "./home";
import type { ProductCard } from "./listing";
import { resolveHrefs } from "./pages";

/** D-7: articles per page of the blog and of each topic. */
export const POSTS_PER_PAGE = 12;

type Slugs = Partial<Record<Locale, string>>;

export interface PostCard {
  id: number;
  name: string;
  slug: string;
  excerpt: string;
  image: HomeImage | null;
  publishedAt: string;
}

export interface TopicLink {
  id: number;
  name: string;
  slug: string;
}

export interface BlogList {
  /** The topic shown, or null for the whole blog. */
  topic: (TopicLink & { slugs: Slugs; description: string | null }) | null;
  topics: TopicLink[];
  posts: PostCard[];
  page: number;
  pages: number;
  total: number;
}

export interface StorePost {
  preview: boolean;
  id: number;
  name: string;
  slugs: Slugs;
  excerpt: string;
  content: SerializedEditorState | null;
  image: HomeImage | null;
  publishedAt: string;
  updatedAt: string;
  author: string;
  minutes: number;
  topics: TopicLink[];
  products: ProductCard[];
  seoTitle: string | null;
  seoDescription: string | null;
  hrefs: Record<string, string>;
  photos: Record<number, HomeImage>;
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

const ids = (values: unknown): number[] =>
  (Array.isArray(values) ? values : []).map(idOf).filter((id): id is number => id !== null);

/** CA-3 (D-2): the cache lasts until the next scheduled article appears. */
async function untilNextPublication(payload: Payload, now: Date): Promise<void> {
  const { docs } = await payload.find({
    collection: "posts",
    where: {
      and: [
        { status: { equals: "published" } },
        { publishedAt: { greater_than: now.toISOString() } },
      ],
    },
    select: { status: true, publishedAt: true },
    depth: 0,
    pagination: false,
  });
  const seconds = nextPublication(docs, now);
  if (seconds === null) cacheLife("max");
  else cacheLife(timedCacheLife(seconds));
}

async function publishedTopics(payload: Payload, locale: Locale): Promise<TopicLink[]> {
  const { docs } = await payload.find({
    collection: "post-topics",
    locale,
    where: { status: { equals: "published" } },
    select: { name: true, slug: true },
    sort: ["position", "id"],
    depth: 0,
    pagination: false,
  });
  return docs.flatMap((doc) => (doc.slug ? [{ id: doc.id, name: doc.name, slug: doc.slug }] : []));
}

/**
 * A page of the blog (CA-4), or of one topic. Null when the topic does not exist. Cached until
 * the catalogue changes or the next scheduled article is due.
 */
export async function getBlogList(
  locale: Locale,
  topicSlug: string | null,
  page: number,
): Promise<BlogList | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  const now = new Date();
  const payload = await getPayload({ config });
  await untilNextPublication(payload, now);

  const topics = await publishedTopics(payload, locale);
  let topic: BlogList["topic"] = null;
  if (topicSlug !== null) {
    const found = topics.find((t) => t.slug === topicSlug);
    if (!found) return null;
    const all = await payload.findByID({
      collection: "post-topics",
      id: found.id,
      locale: "all",
      depth: 0,
      select: { slug: true, description: true },
    });
    const description = (all.description as unknown as Slugs | null)?.[locale]?.trim() || null;
    topic = { ...found, slugs: (all.slug ?? {}) as unknown as Slugs, description };
  }

  const { docs } = await payload.find({
    collection: "posts",
    locale,
    where: {
      and: [visiblePostWhere(now), ...(topic ? [{ topics: { contains: topic.id } }] : [])],
    },
    select: { name: true, slug: true, excerpt: true, image: true, publishedAt: true },
    sort: ["-publishedAt", "-id"],
    depth: 0,
    pagination: false,
  });
  const listed = docs.filter((doc) => doc.slug);
  const shown = listed.slice((page - 1) * POSTS_PER_PAGE, page * POSTS_PER_PAGE);
  const photos = await photosById(
    payload,
    locale,
    shown.map((doc) => idOf(doc.image)).filter((id): id is number => id !== null),
  );
  return {
    topic,
    topics,
    page,
    pages: Math.max(1, Math.ceil(listed.length / POSTS_PER_PAGE)),
    total: listed.length,
    posts: shown.map((doc) => ({
      id: doc.id,
      name: doc.name,
      slug: doc.slug as string,
      excerpt: doc.excerpt ?? "",
      image: photos.get(idOf(doc.image) ?? -1) ?? null,
      publishedAt: doc.publishedAt ?? "",
    })),
  };
}

/** An article the shop shows now or, in draft mode, whatever its status and date. */
export async function getPost(locale: Locale, slug: string): Promise<StorePost | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  const { isEnabled: preview } = await draftMode();
  const now = new Date();
  const payload = await getPayload({ config });

  const { docs } = await payload.find({
    collection: "posts",
    locale,
    where: {
      and: [{ slug: { equals: slug } }, ...(preview ? [] : [visiblePostWhere(now)])],
    },
    depth: 0,
    limit: 1,
    pagination: false,
  });
  const doc = docs[0];
  if (!doc) {
    // A scheduled article becomes visible on its own: its 404 must not outlive that moment.
    await untilNextPublication(payload, now);
    return null;
  }

  const content = (doc.content as SerializedEditorState | null | undefined) ?? null;
  const imageId = idOf(doc.image);
  const topicIds = ids(doc.topics);
  const [all, links, photos, topics, products] = await Promise.all([
    payload.findByID({
      collection: "posts",
      id: doc.id,
      locale: "all",
      depth: 0,
      select: { slug: true },
    }),
    resolveHrefs(payload, locale, [content]),
    photosById(payload, locale, [...(imageId === null ? [] : [imageId]), ...imageIds(content)]),
    publishedTopics(payload, locale),
    cards(payload, locale, ids(doc.products), 12),
  ]);
  if (links.seconds === null) cacheLife("max");
  else cacheLife(timedCacheLife(links.seconds));

  return {
    preview,
    id: doc.id,
    name: doc.name,
    slugs: (all.slug ?? {}) as unknown as Slugs,
    excerpt: doc.excerpt ?? "",
    content,
    image: imageId === null ? null : (photos.get(imageId) ?? null),
    publishedAt: doc.publishedAt ?? doc.createdAt,
    updatedAt: doc.updatedAt,
    author: doc.author?.trim() || "Sijôu",
    minutes: readingMinutes(content),
    topics: topics.filter((topic) => topicIds.includes(topic.id)),
    products,
    seoTitle: doc.seo?.title?.trim() || null,
    seoDescription: doc.seo?.description?.trim() || doc.excerpt?.trim() || null,
    hrefs: links.hrefs,
    photos: Object.fromEntries(photos),
  };
}

/** Every article and topic the shop shows, for `generateStaticParams`, the menu and the sitemap. */
export async function getBlogIndex(locale: Locale): Promise<BlogIndex> {
  "use cache";
  cacheTag(CATALOG_TAG);
  return readBlogIndex(await getPayload({ config }), locale);
}

type BlogIndex = { posts: { slug: string }[]; topics: TopicLink[] };

/**
 * The same, uncached, for other cached functions (the menu): a cached function called inside
 * another and also on its own makes Next miss its cache when it renders the page again. Its
 * lifetime still ends at the next scheduled article, in whichever cache calls it.
 */
export async function readBlogIndex(payload: Payload, locale: Locale): Promise<BlogIndex> {
  const now = new Date();
  await untilNextPublication(payload, now);
  const [{ docs }, topics] = await Promise.all([
    payload.find({
      collection: "posts",
      locale,
      where: visiblePostWhere(now),
      select: { slug: true },
      depth: 0,
      pagination: false,
    }),
    publishedTopics(payload, locale),
  ]);
  return { posts: docs.flatMap((doc) => (doc.slug ? [{ slug: doc.slug }] : [])), topics };
}
