import type { CollectionConfig, PayloadRequest } from "payload";

import { isReservedPostSlug, postMissing, type PostInput } from "@/domain/blog/readiness";
import { imageIds } from "@/domain/pages/content";

import { auditHooks } from "./audit";
import { brokenLinks, pageEditor } from "./Pages";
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

const everyLanguage = (value: unknown): unknown[] => Object.values((value as Texts) ?? {});

async function checkPost(doc: Data, req: PayloadRequest): Promise<Check> {
  const texts = everyLanguage(doc.content);
  const image = idOf(doc.image);
  const photos = await readAllLocales(req, "media", [
    ...new Set([...(image === undefined ? [] : [image]), ...imageIds(...texts)]),
  ]);
  return {
    missing: postMissing({
      name: doc.name as PostInput["name"],
      slug: doc.slug as PostInput["slug"],
      excerpt: doc.excerpt as PostInput["excerpt"],
      content: doc.content as PostInput["content"],
      hasImage: image !== undefined,
      imageAlts: photos.map((photo) => photo.alt as PostInput["imageAlts"][number]),
    }),
    notices: await brokenLinks(texts, req),
  };
}

// Plan risk: "/blog/tema" and "/blog/pagina" are routes of the blog, not articles.
const slugOfPost = slugField("posts", (slug) =>
  isReservedPostSlug(slug)
    ? "Esta palabra está reservada para las páginas del blog. Elige otra."
    : null,
);

const audit = auditHooks({
  entity: "posts",
  localized: true,
  label: (doc) => (typeof doc.name === "string" ? doc.name : `#${String(doc.id)}`),
});

/** Blog articles (F-051). */
export const Posts: CollectionConfig = {
  slug: "posts",
  labels: { singular: "Artículo", plural: "Artículos" },
  defaultSort: "-publishedAt",
  admin: {
    group: "Contenido",
    useAsTitle: "name",
    defaultColumns: ["name", "status", "publishedAt", "topics"],
    description:
      "Escribe primero en español. Para programar un artículo, publícalo con una fecha futura: saldrá solo a esa hora.",
    preview: (doc, { locale }) =>
      typeof doc.id === "number"
        ? `/api/post-preview?id=${doc.id}&locale=${encodeURIComponent(locale)}`
        : null,
  },
  endpoints: [readinessEndpoint("posts", checkPost)],
  fields: [
    {
      name: "auditHistory",
      type: "ui",
      admin: {
        position: "sidebar",
        custom: { entity: "posts" },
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
    draftStatusField("Publicado"),
    {
      name: "publishedAt",
      type: "date",
      label: "Fecha de publicación",
      index: true,
      admin: {
        position: "sidebar",
        date: { pickerAppearance: "dayAndTime", timeIntervals: 15 },
        description:
          "Hora de Zúrich. Vacía: se rellena al publicar. Futura: se publica a esa hora.",
      },
    },
    {
      name: "author",
      type: "text",
      label: "Autor",
      defaultValue: "Sijôu",
      admin: { position: "sidebar" },
    },
    {
      name: "topics",
      type: "relationship",
      relationTo: "post-topics",
      hasMany: true,
      label: "Temas",
      admin: { position: "sidebar" },
    },
    { name: "name", type: "text", label: "Título", localized: true, required: true },
    slugOfPost,
    {
      name: "excerpt",
      type: "textarea",
      label: "Extracto",
      localized: true,
      maxLength: 300,
      admin: { description: "Una o dos frases. Salen en la lista del blog." },
    },
    {
      name: "image",
      type: "upload",
      relationTo: "media",
      label: "Imagen destacada",
      admin: { description: "Su texto alternativo es el de la foto, en cada idioma." },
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
      name: "products",
      type: "relationship",
      relationTo: "products",
      hasMany: true,
      label: "Productos relacionados",
      filterOptions: { kind: { not_equals: "packaging" } },
      admin: {
        custom: { where: { "where[kind][not_equals]": "packaging" } },
        description: "Salen al final del artículo con su precio. Solo los que están en la tienda.",
        components: { Field: "/components/admin/OrderedRelationship#OrderedRelationship" },
      },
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
          admin: { description: "Si la dejas vacía, se usa el extracto." },
        },
      ],
    },
  ],
  hooks: {
    beforeChange: [
      // D-2: a published article without a date is published now.
      ({ data }) => {
        const post = data as Data;
        if (post.status === "published" && !post.publishedAt) {
          post.publishedAt = new Date().toISOString();
        }
        return post;
      },
    ],
    afterChange: [
      enforceComplete("posts", checkPost),
      rememberOldSlug("post"),
      audit.afterChange,
      () => expireCatalog(),
    ],
    afterDelete: [forgetSlugs("post"), audit.afterDelete, () => expireCatalog()],
  },
};
