import "server-only";

import type { Payload, Where } from "payload";

import type { Locale } from "@/i18n/locales";

/** F-051 CA-3: articles the shop shows at `now`: published, their date come or none set. */
export function visiblePostWhere(now: Date): Where {
  return {
    and: [
      { status: { equals: "published" } },
      {
        or: [
          { publishedAt: { less_than_equal: now.toISOString() } },
          { publishedAt: { exists: false } },
        ],
      },
    ],
  };
}

/** Slugs, in one language, of the articles among `ids` that the shop shows now. */
export async function visiblePostSlugs(
  payload: Payload,
  locale: Locale,
  ids: readonly number[],
): Promise<Map<number, string>> {
  const { docs } = await payload.find({
    collection: "posts",
    locale,
    where: { and: [{ id: { in: [...ids] } }, visiblePostWhere(new Date())] },
    select: { slug: true },
    depth: 0,
    pagination: false,
  });
  return new Map(docs.flatMap((doc) => (doc.slug ? [[doc.id, doc.slug]] : [])));
}
