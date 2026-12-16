import "server-only";

import config from "@payload-config";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { cacheLife, cacheTag } from "next/cache";
import { draftMode } from "next/headers";
import { getPayload, type Payload } from "payload";

import { CATALOG_TAG, shopProductWhere } from "@/collections/shared";
import { firstParagraph } from "@/domain/catalog/rich-text";
import { timedCacheLife } from "@/domain/home/announcement";
import type { LinkInput } from "@/domain/home/link";
import { imageIds, internalLinks, linkKey } from "@/domain/pages/content";
import { groupByLetter, type LetterGroup } from "@/domain/pages/glossary";
import { byLegalOrder, isLegalKind, type LegalKind, versionLabel } from "@/domain/pages/legal";
import type { PageKind } from "@/domain/pages/readiness";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

import { visiblePostSlugs } from "./blog-links";
import { type HomeImage, linkTargets, photosById } from "./home";

type RichText = SerializedEditorState;

export interface GlossaryEntry {
  id: number;
  name: string;
  inci: string | null;
  properties: string;
  products: { name: string; slug: string }[];
}

/** A content page ready to render in one language (F-050). */
export interface StorePage {
  /** Draft mode (CA-6): the page may not be published yet, and says so. */
  preview: boolean;
  kind: PageKind;
  name: string;
  slugs: Partial<Record<Locale, string>>;
  image: HomeImage | null;
  content: RichText | null;
  questions: { id: string; question: string; answer: RichText }[];
  glossary: LetterGroup<GlossaryEntry>[];
  seoTitle: string | null;
  seoDescription: string | null;
  /** Shop path of each internal link in the texts, by `linkKey`; missing = not in the shop. */
  hrefs: Record<string, string>;
  /** Photos placed inside the texts, by id. */
  photos: Record<number, HomeImage>;
  /** F-053 CA-4: a legal page's kind, version and the day it applies from. */
  legal: { kind: LegalKind; version: string; date: string } | null;
}

/** A page as the menu and the footer link it (CA-7). */
export interface PageLink {
  id: number;
  name: string;
  slug: string;
  showInMenu: boolean;
  showInFooter: boolean;
  /** F-053: set on legal pages, which go to their own footer group. */
  legal: LegalKind | null;
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

const pagePath = (locale: Locale, slug: string) =>
  getPathname({ locale, href: { pathname: "/pages/[slug]", params: { slug } } });

/** Where every internal link of these texts goes, and for how long that holds. */
export async function resolveHrefs(
  payload: Payload,
  locale: Locale,
  texts: unknown[],
): Promise<{ hrefs: Record<string, string>; seconds: number | null }> {
  const links = internalLinks(...texts);
  const pageIds = links.flatMap((link) => (link.collection === "pages" ? [link.id] : []));
  const postIds = links.flatMap((link) => (link.collection === "posts" ? [link.id] : []));
  const [{ targets, collectionSeconds }, pages, posts] = await Promise.all([
    linkTargets(
      payload,
      locale,
      links.flatMap(({ collection, id }): LinkInput[] => {
        switch (collection) {
          case "products":
            return [{ type: "product", product: id }];
          case "categories":
            return [{ type: "category", category: id }];
          case "product-collections":
            return [{ type: "collection", collection: id }];
          case "pages":
          case "posts":
            return [];
        }
      }),
    ),
    pageIds.length
      ? payload.find({
          collection: "pages",
          locale,
          where: { and: [{ id: { in: pageIds } }, { status: { equals: "published" } }] },
          select: { slug: true },
          depth: 0,
          pagination: false,
        })
      : null,
    postIds.length ? visiblePostSlugs(payload, locale, postIds) : new Map<number, string>(),
  ]);
  const pageSlugs = new Map((pages?.docs ?? []).map((doc) => [doc.id, doc.slug]));
  const hrefs = links.flatMap((link): [string, string][] => {
    const { collection, id } = link;
    const href = (() => {
      switch (collection) {
        case "pages": {
          const slug = pageSlugs.get(id);
          return slug ? pagePath(locale, slug) : null;
        }
        case "posts": {
          const slug = posts.get(id);
          return slug
            ? getPathname({ locale, href: { pathname: "/blog/[slug]", params: { slug } } })
            : null;
        }
        case "products": {
          const slug = targets.products.get(id);
          return slug
            ? getPathname({ locale, href: { pathname: "/products/[slug]", params: { slug } } })
            : null;
        }
        case "categories": {
          const path = targets.categories.get(id);
          return path
            ? getPathname({ locale, href: { pathname: "/[...path]", params: { path: [...path] } } })
            : null;
        }
        case "product-collections": {
          const slug = targets.collections.get(id);
          return slug
            ? getPathname({ locale, href: { pathname: "/collections/[slug]", params: { slug } } })
            : null;
        }
      }
    })();
    return href ? [[linkKey(link), href]] : [];
  });
  return { hrefs: Object.fromEntries(hrefs), seconds: collectionSeconds };
}

/** CA-5: the published ingredients, each with the products the shop shows. */
async function glossary(payload: Payload, locale: Locale): Promise<LetterGroup<GlossaryEntry>[]> {
  const { docs } = await payload.find({
    collection: "ingredients",
    locale,
    where: { status: { equals: "published" } },
    depth: 0,
    pagination: false,
  });
  const productIds = [...new Set(docs.flatMap((doc) => (doc.products ?? []).map(idOf)))].filter(
    (id): id is number => id !== null,
  );
  const products = productIds.length
    ? await payload.find({
        collection: "products",
        locale,
        where: { and: [{ id: { in: productIds } }, shopProductWhere] },
        select: { name: true, slug: true },
        depth: 0,
        pagination: false,
      })
    : null;
  const byId = new Map((products?.docs ?? []).map((doc) => [doc.id, doc]));
  return groupByLetter(
    docs.map((doc): GlossaryEntry => ({
      id: doc.id,
      name: doc.name,
      inci: doc.inci?.trim() || null,
      properties: doc.properties ?? "",
      products: (doc.products ?? []).flatMap((value) => {
        const product = byId.get(idOf(value) ?? -1);
        return product?.slug ? [{ name: product.name, slug: product.slug }] : [];
      }),
    })),
    locale,
  );
}

/**
 * A published page by its slug in one language or, in draft mode (CA-6), whatever its status.
 * Cached until the catalogue or a page changes, or a linked collection reaches one of its dates.
 */
export async function getPage(locale: Locale, slug: string): Promise<StorePage | null> {
  "use cache";
  cacheTag(CATALOG_TAG);
  const { isEnabled: preview } = await draftMode();

  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "pages",
    locale,
    where: {
      and: [{ slug: { equals: slug } }, ...(preview ? [] : [{ status: { equals: "published" } }])],
    },
    depth: 0,
    limit: 1,
    pagination: false,
  });
  const doc = docs[0];
  if (!doc) {
    cacheLife("max");
    return null;
  }

  const kind = doc.kind;
  const content = (doc.content as RichText | null | undefined) ?? null;
  const questions = (kind === "faq" ? (doc.questions ?? []) : []).flatMap((row, index) =>
    row.question && row.answer
      ? [
          {
            id: row.id ?? `question-${index}`,
            question: row.question,
            answer: row.answer,
          },
        ]
      : [],
  );
  const texts = [content, ...questions.map((row) => row.answer)];
  const headerId = idOf(doc.headerImage);
  const [all, links, photos, entries] = await Promise.all([
    payload.findByID({
      collection: "pages",
      id: doc.id,
      locale: "all",
      depth: 0,
      select: { slug: true },
    }),
    resolveHrefs(payload, locale, texts),
    photosById(payload, locale, [...(headerId === null ? [] : [headerId]), ...imageIds(...texts)]),
    kind === "glossary" ? glossary(payload, locale) : [],
  ]);
  if (links.seconds === null) cacheLife("max");
  else cacheLife(timedCacheLife(links.seconds));

  return {
    preview,
    kind,
    name: doc.name,
    slugs: (all.slug ?? {}) as unknown as StorePage["slugs"],
    image: headerId === null ? null : (photos.get(headerId) ?? null),
    content,
    questions,
    glossary: entries,
    seoTitle: doc.seo?.title?.trim() || null,
    // Then the first answer: a page of questions often has no text of its own.
    seoDescription:
      doc.seo?.description?.trim() ||
      firstParagraph(content) ||
      firstParagraph(questions[0]?.answer),
    hrefs: links.hrefs,
    photos: Object.fromEntries(photos),
    legal:
      kind === "legal" && isLegalKind(doc.legal) && doc.legalVersion && doc.legalDate
        ? { kind: doc.legal, version: doc.legalVersion, date: doc.legalDate.slice(0, 10) }
        : null,
  };
}

/** Every published page of one language, for the menu, the footer and `generateStaticParams`. */
export async function getPageLinks(locale: Locale): Promise<PageLink[]> {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("max");
  return readPageLinks(await getPayload({ config }), locale);
}

/**
 * The same, uncached, for other cached functions (the menu): a cached function called inside
 * another and also on its own makes Next miss its cache when it renders the page again.
 */
export async function readPageLinks(payload: Payload, locale: Locale): Promise<PageLink[]> {
  const { docs } = await payload.find({
    collection: "pages",
    locale,
    where: { status: { equals: "published" } },
    select: {
      name: true,
      slug: true,
      showInMenu: true,
      showInFooter: true,
      position: true,
      kind: true,
      legal: true,
    },
    sort: ["position", "id"],
    depth: 0,
    pagination: false,
  });
  return docs.flatMap((doc) =>
    doc.slug
      ? [
          {
            id: doc.id,
            name: doc.name,
            slug: doc.slug,
            showInMenu: doc.showInMenu === true,
            showInFooter: doc.showInFooter === true,
            legal: doc.kind === "legal" && isLegalKind(doc.legal) ? doc.legal : null,
          },
        ]
      : [],
  );
}

/** F-053 CA-2, CA-3: the published legal pages of one language, in the law's order. */
export async function getLegalLinks(locale: Locale): Promise<(PageLink & { legal: LegalKind })[]> {
  const pages = await getPageLinks(locale);
  return byLegalOrder(
    pages.flatMap((page) => (page.legal === null ? [] : [{ ...page, legal: page.legal }])),
  );
}

/**
 * F-053 D-4: «version · date» of the published terms, read without cache when an order is
 * created; null while there are none.
 */
export async function currentTermsVersion(payload: Payload): Promise<string | null> {
  const { docs } = await payload.find({
    collection: "pages",
    where: {
      and: [
        { kind: { equals: "legal" } },
        { legal: { equals: "terms" } },
        { status: { equals: "published" } },
      ],
    },
    select: { legalVersion: true, legalDate: true },
    depth: 0,
    limit: 1,
    pagination: false,
  });
  const terms = docs[0];
  return terms?.legalVersion && terms.legalDate
    ? versionLabel(terms.legalVersion, terms.legalDate)
    : null;
}
