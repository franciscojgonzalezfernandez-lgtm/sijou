import {
  BlockquoteFeature,
  BoldFeature,
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  lexicalEditor,
  LinkFeature,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
  UploadFeature,
} from "@payloadcms/richtext-lexical";
import type { CollectionConfig, PayloadRequest } from "payload";

import { AccessibleNameFeature } from "@/components/admin/lexical-accessible-name/server";
import { imageIds, internalLinks, LINKABLE } from "@/domain/pages/content";
import { LEGAL_KINDS, LEGAL_LABELS, legalConflict, type LegalKind } from "@/domain/pages/legal";
import {
  PAGE_KIND_LABELS,
  PAGE_KINDS,
  pageMissing,
  type PageInput,
  type PageKind,
} from "@/domain/pages/readiness";

import { auditHooks } from "./audit";
import {
  draftStatusField,
  enforceComplete,
  readAllLocales,
  readinessEndpoint,
} from "./publishable";
import type { Check } from "./publishable";
import { expireCatalog, slugField } from "./shared";
import { forgetSlugs, rememberOldSlug } from "./SlugHistory";
import { idOf } from "./taxonomy";

type Data = Record<string, unknown>;
type Texts = Partial<Record<string, unknown>> | null | undefined;

/** CA-2: semantic content only. The title is the H1, so headings start at H2; no loose styles. */
export const pageEditor = lexicalEditor({
  features: () => [
    ParagraphFeature(),
    HeadingFeature({ enabledHeadingSizes: ["h2", "h3", "h4"] }),
    BoldFeature(),
    ItalicFeature(),
    UnorderedListFeature(),
    OrderedListFeature(),
    BlockquoteFeature(),
    LinkFeature({ enabledCollections: [...LINKABLE] }),
    UploadFeature({ enabledCollections: ["media"] }),
    InlineToolbarFeature(),
    AccessibleNameFeature(),
  ],
});

/** Answers are short: no headings or photos inside a fold-out. */
const answerEditor = lexicalEditor({
  features: () => [
    ParagraphFeature(),
    BoldFeature(),
    ItalicFeature(),
    UnorderedListFeature(),
    OrderedListFeature(),
    LinkFeature({ enabledCollections: [...LINKABLE] }),
    InlineToolbarFeature(),
    AccessibleNameFeature(),
  ],
});

const rows = (value: unknown): Data[] => (Array.isArray(value) ? (value as Data[]) : []);
const everyLanguage = (value: unknown): unknown[] => Object.values((value as Texts) ?? {});

/** Edge case: internal links to something the shop does not show. */
export async function brokenLinks(texts: unknown[], req: PayloadRequest): Promise<string[]> {
  const links = internalLinks(...texts);
  const notices = await Promise.all(
    LINKABLE.map(async (collection) => {
      const ids = links.filter((link) => link.collection === collection).map((link) => link.id);
      const docs = new Map(
        (await readAllLocales(req, collection, ids)).map((doc) => [Number(doc.id), doc]),
      );
      return ids.flatMap((id) => {
        const doc = docs.get(id);
        if (doc?.status === "published") return [];
        const name = (doc?.name as Texts)?.es;
        return [
          typeof name === "string"
            ? `Enlaza a «${name}», que no está en la tienda: allí se ve como texto normal.`
            : "Enlaza a algo que ya no existe: en la tienda se ve como texto normal.",
        ];
      });
    }),
  );
  return notices.flat();
}

/** D-2: another published page of the same legal kind. */
async function legalConflicts(doc: Data, req: PayloadRequest): Promise<string[]> {
  if (doc.kind !== "legal" || typeof doc.legal !== "string") return [];
  const { docs } = await req.payload.db.find<Data>({
    collection: "pages",
    where: {
      and: [
        { kind: { equals: "legal" } },
        { legal: { equals: doc.legal } },
        { status: { equals: "published" } },
        { id: { not_equals: doc.id } },
      ],
    },
    locale: "es",
    limit: 1,
    req,
  });
  return docs.map((other) =>
    legalConflict(doc.legal as LegalKind, typeof other.name === "string" ? other.name : "otra"),
  );
}

async function checkPage(doc: Data, req: PayloadRequest): Promise<Check> {
  const questions = doc.kind === "faq" ? rows(doc.questions) : [];
  const texts = [
    ...everyLanguage(doc.content),
    ...questions.flatMap((question) => everyLanguage(question.answer)),
  ];
  const headerImage = idOf(doc.headerImage);
  const photos = await readAllLocales(req, "media", [
    ...new Set([...(headerImage === undefined ? [] : [headerImage]), ...imageIds(...texts)]),
  ]);
  return {
    missing: pageMissing({
      kind: doc.kind as PageKind,
      name: doc.name as PageInput["name"],
      slug: doc.slug as PageInput["slug"],
      content: doc.content as PageInput["content"],
      questions,
      imageAlts: photos.map((photo) => photo.alt as PageInput["imageAlts"][number]),
      legal: doc.legal,
      legalVersion: doc.legalVersion,
      legalDate: doc.legalDate,
    }).concat(await legalConflicts(doc, req)),
    notices: await brokenLinks(texts, req),
  };
}

const audit = auditHooks({
  entity: "pages",
  localized: true,
  label: (doc) => (typeof doc.name === "string" ? doc.name : `#${String(doc.id)}`),
});

/** Content pages (F-050): text, frequently asked questions and the ingredient glossary. */
export const Pages: CollectionConfig = {
  slug: "pages",
  labels: { singular: "Página", plural: "Páginas" },
  defaultSort: "position",
  admin: {
    group: "Tienda",
    useAsTitle: "name",
    defaultColumns: ["name", "kind", "status", "showInMenu", "showInFooter"],
    description:
      "Escribe primero en español. Guarda el borrador, míralo con «Vista previa» y publícalo cuando esté en los 3 idiomas.",
    // CA-6: the shop page with the saved draft (only for signed-in admins).
    preview: (doc, { locale }) =>
      typeof doc.id === "number"
        ? `/api/page-preview?id=${doc.id}&locale=${encodeURIComponent(locale)}`
        : null,
  },
  endpoints: [readinessEndpoint("pages", checkPage)],
  fields: [
    {
      name: "auditHistory",
      type: "ui",
      admin: {
        position: "sidebar",
        custom: { entity: "pages" },
        components: { Field: "/components/admin/AuditHistoryLink#AuditHistoryLink" },
      },
    },
    {
      name: "publishChecklist",
      type: "ui",
      admin: {
        position: "sidebar",
        components: { Field: "/components/admin/PublishChecklist#PublishChecklist" },
      },
    },
    draftStatusField("Publicada"),
    {
      name: "kind",
      type: "select",
      label: "Tipo",
      required: true,
      defaultValue: "text",
      options: PAGE_KINDS.map((value) => ({ value, label: PAGE_KIND_LABELS[value] })),
      admin: {
        position: "sidebar",
        description: "El glosario muestra los «Ingredientes» publicados.",
        components: { Field: "/components/admin/NativeSelect#NativeSelect" },
      },
    },
    // F-053: which legal page this is, and the version customers accept.
    {
      name: "legal",
      type: "select",
      label: "Página legal",
      options: LEGAL_KINDS.map((value) => ({ value, label: LEGAL_LABELS[value] })),
      admin: {
        position: "sidebar",
        condition: (data) => (data as Data).kind === "legal",
        description: "Solo puede haber una publicada de cada tipo. Va siempre en el pie.",
        components: { Field: "/components/admin/NativeSelect#NativeSelect" },
      },
    },
    {
      name: "legalVersion",
      type: "text",
      label: "Versión",
      admin: {
        position: "sidebar",
        condition: (data) => (data as Data).kind === "legal",
        description:
          "Por ejemplo «2027-1». Cámbiala con cada texto nuevo: los pedidos guardan la de las condiciones.",
      },
    },
    {
      name: "legalDate",
      type: "date",
      label: "En vigor desde",
      admin: {
        position: "sidebar",
        condition: (data) => (data as Data).kind === "legal",
        date: { pickerAppearance: "dayOnly", displayFormat: "dd/MM/yyyy" },
      },
    },
    {
      name: "showInMenu",
      type: "checkbox",
      label: "Mostrar en el menú",
      defaultValue: false,
      admin: { position: "sidebar" },
    },
    {
      name: "showInFooter",
      type: "checkbox",
      label: "Mostrar en el pie",
      defaultValue: true,
      admin: { position: "sidebar" },
    },
    {
      name: "position",
      type: "number",
      label: "Orden",
      required: true,
      defaultValue: 0,
      min: 0,
      admin: { position: "sidebar", step: 1, description: "En el menú y el pie, menor primero." },
    },
    { name: "name", type: "text", label: "Título", localized: true, required: true },
    slugField("pages"),
    {
      name: "headerImage",
      type: "upload",
      relationTo: "media",
      label: "Imagen destacada",
      admin: { description: "Opcional. Su texto alternativo es el de la foto, en cada idioma." },
    },
    {
      name: "content",
      type: "richText",
      label: "Contenido",
      localized: true,
      editor: pageEditor,
      admin: { description: "Escribe «/» para añadir títulos, listas, citas o fotos." },
    },
    {
      name: "questions",
      type: "array",
      label: "Preguntas",
      labels: { singular: "Pregunta", plural: "Preguntas" },
      admin: {
        condition: (data) => (data as Data).kind === "faq",
        description: "Arrástralas para ordenarlas. Se muestran como desplegables.",
      },
      fields: [
        { name: "question", type: "text", label: "Pregunta", localized: true },
        {
          name: "answer",
          type: "richText",
          label: "Respuesta",
          localized: true,
          editor: answerEditor,
        },
      ],
    },
    {
      name: "seo",
      type: "group",
      label: "SEO",
      fields: [
        {
          name: "title",
          type: "text",
          label: "Título SEO",
          localized: true,
          admin: { description: "Si lo dejas vacío, se usa el título." },
        },
        {
          name: "description",
          type: "textarea",
          label: "Descripción SEO",
          localized: true,
          admin: { description: "Si la dejas vacía, se usa el primer párrafo del texto." },
        },
      ],
    },
  ],
  hooks: {
    // The check goes first: nothing else runs for a save that is about to be rolled back.
    afterChange: [
      enforceComplete("pages", checkPage),
      rememberOldSlug("page"),
      audit.afterChange,
      () => expireCatalog(),
    ],
    afterDelete: [forgetSlugs("page"), audit.afterDelete, () => expireCatalog()],
  },
};
