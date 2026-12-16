import {
  ValidationError,
  type CollectionAfterChangeHook,
  type CollectionSlug,
  type Endpoint,
  type PayloadRequest,
  type SelectField,
} from "payload";

import { idOf } from "./taxonomy";

/** Draft/published documents that need es, en and de to be published (F-050). */

type Data = Record<string, unknown>;

/** What a stored document lacks (Spanish sentences) and what is worth knowing about it. */
export interface Check {
  missing: string[];
  notices: string[];
}
export type Checker = (doc: Data, req: PayloadRequest) => Check | Promise<Check>;

/**
 * Documents with every language in each localized field. Through the database adapter: the Local
 * API with `locale: "all"` would leave `req.locale` at "all" for the rest of the save.
 */
export async function readAllLocales(
  req: PayloadRequest,
  collection: CollectionSlug,
  ids: readonly number[],
): Promise<Data[]> {
  if (ids.length === 0) return [];
  const { docs } = await req.payload.db.find<Data>({
    collection,
    where: { id: { in: [...ids] } },
    locale: "all",
    pagination: false,
    limit: 0,
    req,
  });
  return docs;
}

export const draftStatusField = (published: "Publicada" | "Publicado"): SelectField => ({
  name: "status",
  type: "select",
  label: "Estado",
  required: true,
  defaultValue: "draft",
  index: true,
  options: [
    { value: "draft", label: "Borrador" },
    { value: "published", label: published },
  ],
  admin: {
    position: "sidebar",
    description:
      "Solo se ve en la tienda si está publicado. Para publicar, completa los 3 idiomas.",
    components: { Field: "/components/admin/NativeSelect#NativeSelect" },
  },
});

/**
 * Refuses to leave an incomplete document published. It looks at the document as it was just
 * written, in the save's own transaction, so there is nothing to merge by hand; the error rolls
 * the save back.
 */
export function enforceComplete(
  collection: CollectionSlug,
  check: Checker,
): CollectionAfterChangeHook {
  return async ({ doc: saved, req }): Promise<unknown> => {
    const doc = saved as Data;
    if (doc.status !== "published") return doc;
    const [stored] = await readAllLocales(req, collection, [Number(doc.id)]);
    const { missing } = await check(stored ?? {}, req);
    if (missing.length === 0) return doc;
    throw new ValidationError({
      collection,
      errors: [{ path: "status", message: `No se puede publicar. ${missing.join(" ")}` }],
      req,
    });
  };
}

/** What the «Para publicar» box of the sidebar shows (admins only). */
export function readinessEndpoint(collection: CollectionSlug, check: Checker): Endpoint {
  return {
    path: "/:id/readiness",
    method: "get",
    handler: async (req) => {
      if (!req.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const id = idOf(req.routeParams?.id);
      const [doc] = id === undefined ? [] : await readAllLocales(req, collection, [id]);
      if (!doc) return Response.json({ error: "Not found" }, { status: 404 });
      const { missing, notices } = await check(doc, req);
      return Response.json({ ready: missing.length === 0, lines: missing, notices });
    },
  };
}
