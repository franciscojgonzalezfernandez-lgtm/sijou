import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionConfig,
  PayloadRequest,
  Where,
} from "payload";

import { isLocale } from "@/i18n/locales";

export const SLUG_HISTORY = "slug-history";

/** The kinds of document whose public URL carries a slug. */
export const SLUG_KINDS = ["product", "category", "collection", "page", "post", "topic"] as const;
export type SlugKind = (typeof SLUG_KINDS)[number];

/**
 * F-025 CA-8 (plan D-7): every slug a document had in a language. A request for an old slug is
 * answered with a 301 to the document's current URL, so there is never a chain of redirects.
 * Written only by the hooks below; hidden in the admin.
 */
export const SlugHistory: CollectionConfig = {
  slug: SLUG_HISTORY,
  labels: { singular: "Slug antiguo", plural: "Slugs antiguos" },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  admin: { hidden: true },
  lockDocuments: false,
  indexes: [{ fields: ["kind", "locale", "slug"], unique: true }],
  fields: [
    {
      name: "kind",
      type: "select",
      required: true,
      options: SLUG_KINDS.map((value) => ({ value, label: value })),
    },
    { name: "locale", type: "text", required: true },
    { name: "slug", type: "text", required: true },
    { name: "doc", type: "number", required: true },
  ],
};

async function remember(
  req: PayloadRequest,
  kind: SlugKind,
  locale: string,
  slug: string,
  doc: number,
): Promise<void> {
  const where: Where = {
    and: [{ kind: { equals: kind } }, { locale: { equals: locale } }, { slug: { equals: slug } }],
  };
  const { docs } = await req.payload.find({
    collection: SLUG_HISTORY,
    where,
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  });
  const existing = docs[0];
  if (existing) {
    if (existing.doc !== doc) {
      await req.payload.update({
        collection: SLUG_HISTORY,
        id: existing.id,
        data: { doc },
        overrideAccess: true,
        req,
      });
    }
    return;
  }
  await req.payload.create({
    collection: SLUG_HISTORY,
    data: { kind, locale, slug, doc },
    overrideAccess: true,
    req,
  });
}

/** After a save in one language: the slug it had before is remembered for that document. */
export function rememberOldSlug(kind: SlugKind): CollectionAfterChangeHook {
  return async ({ doc, previousDoc, req, operation }): Promise<unknown> => {
    if (operation !== "update" || !isLocale(req.locale)) return doc as unknown;
    const before = (previousDoc as { slug?: unknown } | undefined)?.slug;
    const after = (doc as { slug?: unknown }).slug;
    if (typeof before === "string" && before && before !== after) {
      await remember(req, kind, req.locale, before, Number((doc as { id: unknown }).id));
    }
    return doc as unknown;
  };
}

/** A deleted document's old slugs lead nowhere any more: they are forgotten. */
export function forgetSlugs(kind: SlugKind): CollectionAfterDeleteHook {
  return async ({ id, req }) => {
    await req.payload.delete({
      collection: SLUG_HISTORY,
      where: { and: [{ kind: { equals: kind } }, { doc: { equals: Number(id) } }] },
      overrideAccess: true,
      req,
    });
  };
}
