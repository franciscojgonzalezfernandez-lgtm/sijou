import { type GlobalBeforeChangeHook, type GlobalConfig, ValidationError } from "payload";

import { auditGlobalHooks } from "@/collections/audit";
import { announcementProblems, MAX_ANNOUNCEMENT_LENGTH } from "@/domain/home/announcement";
import type { LinkInput } from "@/domain/home/link";

import { linkField } from "./fields";
import { idOf, keepingLocale, overlay, revalidate } from "./localized";

/** Cache tag of the announcement bar (F-024 CA-3). */
export const ANNOUNCEMENT_TAG = "announcement";

type Data = Record<string, unknown>;

const zurichDate = (name: string, label: string, description: string) => ({
  name,
  type: "date" as const,
  label,
  admin: {
    description,
    components: { Field: "/components/admin/ZurichDateTime#ZurichDateTime" },
  },
});

/** CA-2, CA-3: switching the bar on needs its text in es, en and de and a sound date range. */
const enforceRules: GlobalBeforeChangeHook = async ({ data, originalDoc, req }) => {
  const pending = data as Data;
  const before = (originalDoc ?? {}) as Data;
  const pick = (field: string) => (field in pending ? pending[field] : before[field]);
  const stored = await keepingLocale(
    req,
    () =>
      req.payload.findGlobal({
        slug: "announcement",
        locale: "all",
        depth: 0,
        req,
      }) as unknown as Promise<Data>,
  );
  const raw = (pick("link") ?? {}) as Data;
  const problems = announcementProblems({
    active: Boolean(pick("active")),
    text: overlay(stored.text, pending.text, req.locale),
    link: {
      type: (raw.type as LinkInput["type"]) ?? null,
      product: idOf(raw.product),
      category: idOf(raw.category),
      collection: idOf(raw.collection),
      page: (raw.page as string | null) ?? null,
      url: (raw.url as string | null) ?? null,
    },
    startsAt: pick("startsAt") as string | null,
    endsAt: pick("endsAt") as string | null,
  });
  if (problems.length > 0) {
    throw new ValidationError({
      global: "announcement",
      // The reason also goes in the label, so it is in the message: Payload can drop `data` (see Home.ts).
      errors: problems.map((message) => ({ path: "active", message, label: message })),
      req,
    });
  }
  return data as Data;
};

/**
 * The announcement bar above the shop header (F-024 CA-3), on every page. «Activa» is its publish
 * switch; it shows only between its optional dates and expires on time by itself.
 */
export const Announcement: GlobalConfig = {
  slug: "announcement",
  label: "Barra de avisos",
  admin: {
    group: "Tienda",
    description: "Un aviso corto encima de la cabecera de todas las páginas.",
  },
  lockDocuments: false,
  access: { read: ({ req }) => Boolean(req.user), update: ({ req }) => Boolean(req.user) },
  fields: [
    {
      name: "active",
      type: "checkbox",
      label: "Activa",
      defaultValue: false,
      admin: {
        description: "Para activarla, el texto tiene que estar en los 3 idiomas.",
      },
    },
    {
      name: "text",
      type: "text",
      label: "Texto",
      localized: true,
      maxLength: MAX_ANNOUNCEMENT_LENGTH,
      admin: { description: `Hasta ${MAX_ANNOUNCEMENT_LENGTH} caracteres.` },
    },
    linkField("link", "Enlace (opcional)"),
    zurichDate("startsAt", "Desde", "Opcional. Hora de Zúrich."),
    zurichDate("endsAt", "Hasta", "Opcional. Hora de Zúrich. Desaparece sola a esa hora."),
  ],
  hooks: {
    beforeChange: [enforceRules],
    afterChange: [
      auditGlobalHooks({ entity: "announcement", label: "Barra de avisos" }),
      () => revalidate(ANNOUNCEMENT_TAG),
    ],
  },
};
