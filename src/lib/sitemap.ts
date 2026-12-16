import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload } from "payload";

import { CATALOG_TAG, shopProductWhere } from "@/collections/shared";
import { isCollectionVisible } from "@/domain/catalog/taxonomy";
import { buildBreadcrumbs, isCategoryVisible } from "@/domain/catalog/tree";
import { latest } from "@/domain/seo/sitemap";
import { locales, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { visiblePostWhere } from "@/lib/blog-links";

import { getCategoryListing, getCollectionListing, getFeaturedListing } from "./listing";
import { categoryTree } from "./navigation";

/** One indexable page: its path in each language where it exists, and its last real change. */
export interface SitemapPage {
  paths: Partial<Record<Locale, string>>;
  lastmod: string | null;
}

type Slugs = Partial<Record<Locale, string | null>>;

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

const inEvery = (make: (locale: Locale) => string | null): SitemapPage["paths"] =>
  Object.fromEntries(
    locales.flatMap((locale) => {
      const path = make(locale);
      return path ? [[locale, path]] : [];
    }),
  );

/**
 * F-025 CA-4 (plan D-3): every published, indexable page of the shop: home, the fixed listings
 * with products, visible categories and collections with products (page 1), and the products
 * with an active variant, and the content pages (F-050). Cached until the catalog changes; at most an hour, since a collection
 * appears and disappears with its dates.
 */
export async function sitemapPages(): Promise<SitemapPage[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("hours");

  const payload = await getPayload({ config });
  const [products, variants, categories, collections, pages, posts, topics, tree] =
    await Promise.all([
      payload.find({
        collection: "products",
        locale: "all",
        where: shopProductWhere,
        select: { slug: true, updatedAt: true },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "variants",
        where: { active: { equals: true } },
        select: { product: true },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "categories",
        select: { updatedAt: true },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "product-collections",
        locale: "all",
        where: { status: { equals: "published" } },
        select: {
          name: true,
          slug: true,
          status: true,
          updatedAt: true,
          visibleFrom: true,
          visibleUntil: true,
        },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "pages",
        locale: "all",
        where: { status: { equals: "published" } },
        select: { slug: true, updatedAt: true },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "posts",
        locale: "all",
        where: visiblePostWhere(new Date()),
        select: { slug: true, updatedAt: true },
        depth: 0,
        pagination: false,
      }),
      payload.find({
        collection: "post-topics",
        locale: "all",
        where: { status: { equals: "published" } },
        select: { slug: true, updatedAt: true },
        depth: 0,
        pagination: false,
      }),
      categoryTree(payload),
    ]);

  const sellable = new Set(variants.docs.map((doc) => idOf(doc.product)));
  const productPages = products.docs.flatMap((doc): SitemapPage[] => {
    const slugs = (doc.slug ?? {}) as unknown as Slugs;
    // The product page needs its slug in every language (F-022).
    if (!sellable.has(doc.id) || locales.some((l) => !slugs[l])) return [];
    return [
      {
        paths: inEvery((locale) =>
          getPathname({
            locale,
            href: { pathname: "/products/[slug]", params: { slug: slugs[locale] as string } },
          }),
        ),
        lastmod: doc.updatedAt,
      },
    ];
  });
  const newest = latest(productPages.map((page) => page.lastmod));

  const categoryPages = await Promise.all(
    categories.docs.map(async (doc): Promise<SitemapPage> => {
      const shown = await Promise.all(
        locales.map(async (locale) => {
          if (!isCategoryVisible(tree, doc.id, locale)) return null;
          const { total } = await getCategoryListing(locale, doc.id, 1);
          const path = buildBreadcrumbs(tree, doc.id, locale).at(-1)?.path ?? [];
          return total > 0 && path.length > 0
            ? getPathname({ locale, href: { pathname: "/[...path]", params: { path } } })
            : null;
        }),
      );
      return {
        paths: inEvery((locale) => shown[locales.indexOf(locale)] ?? null),
        lastmod: doc.updatedAt,
      };
    }),
  );

  const now = new Date();
  const collectionPages = await Promise.all(
    collections.docs.map(async (doc): Promise<SitemapPage> => {
      const slugs = (doc.slug ?? {}) as unknown as Slugs;
      const names = (doc.name ?? {}) as unknown as Slugs;
      const shown = await Promise.all(
        locales.map(async (locale) => {
          const slug = slugs[locale];
          const visible = isCollectionVisible({ ...doc, name: names[locale], slug }, now);
          if (!slug || !visible) return null;
          const { total } = await getCollectionListing(locale, slug, 1);
          return total > 0
            ? getPathname({ locale, href: { pathname: "/collections/[slug]", params: { slug } } })
            : null;
        }),
      );
      return {
        paths: inEvery((locale) => shown[locales.indexOf(locale)] ?? null),
        lastmod: doc.updatedAt,
      };
    }),
  );

  // F-050: content pages; a published one has its slug in every language.
  const contentPages = pages.docs.map((doc): SitemapPage => {
    const slugs = (doc.slug ?? {}) as unknown as Slugs;
    return {
      paths: inEvery((locale) => {
        const slug = slugs[locale];
        return slug
          ? getPathname({ locale, href: { pathname: "/pages/[slug]", params: { slug } } })
          : null;
      }),
      lastmod: doc.updatedAt,
    };
  });

  // F-051: the blog, its topics and its articles, once there is something to read.
  const blogPages =
    posts.docs.length === 0
      ? []
      : [
          { paths: inEvery((locale) => getPathname({ locale, href: "/blog" })), lastmod: null },
          ...topics.docs.map((doc): SitemapPage => {
            const slugs = (doc.slug ?? {}) as unknown as Slugs;
            return {
              paths: inEvery((locale) => {
                const slug = slugs[locale];
                return slug
                  ? getPathname({
                      locale,
                      href: { pathname: "/blog/topic/[slug]", params: { slug } },
                    })
                  : null;
              }),
              lastmod: doc.updatedAt,
            };
          }),
          ...posts.docs.map((doc): SitemapPage => {
            const slugs = (doc.slug ?? {}) as unknown as Slugs;
            return {
              paths: inEvery((locale) => {
                const slug = slugs[locale];
                return slug
                  ? getPathname({ locale, href: { pathname: "/blog/[slug]", params: { slug } } })
                  : null;
              }),
              lastmod: doc.updatedAt,
            };
          }),
        ];

  const featured = await Promise.all(
    locales.map(async (locale) => (await getFeaturedListing(locale, 1)).total > 0),
  );

  return [
    { paths: inEvery((locale) => getPathname({ locale, href: "/" })), lastmod: null },
    ...(productPages.length > 0
      ? [
          {
            paths: inEvery((locale) => getPathname({ locale, href: "/products" })),
            lastmod: newest,
          },
        ]
      : []),
    {
      paths: inEvery((locale) =>
        featured[locales.indexOf(locale)] ? getPathname({ locale, href: "/featured" }) : null,
      ),
      lastmod: null,
    },
    { paths: inEvery((locale) => getPathname({ locale, href: "/contact" })), lastmod: null },
    ...categoryPages,
    ...collectionPages,
    ...productPages,
    ...contentPages,
    ...blogPages,
  ].filter((page) => Object.keys(page.paths).length > 0);
}
