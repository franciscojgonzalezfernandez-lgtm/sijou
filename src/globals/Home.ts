import {
  type Block,
  type GlobalBeforeChangeHook,
  type GlobalConfig,
  type PayloadRequest,
  ValidationError,
} from "payload";

import { auditGlobalHooks } from "@/collections/audit";
import { demoKeyField } from "@/collections/shared";
import {
  BLOCK_LABELS,
  COLLECTION_LIMITS,
  formatHomeMissing,
  homeReadiness,
  type Localized,
  MAX_FEATURED_PRODUCTS,
  MAX_SLIDES,
  type ReadinessBlock,
} from "@/domain/home/blocks";
import type { LinkInput } from "@/domain/home/link";

import { imageField, linkField, NOT_PACKAGING, validateForAdmins } from "./fields";
import { byId, idOf, keepingLocale, overlay, revalidate } from "./localized";

/** Cache tag of the published home page (F-024). */
export const HOME_TAG = "home";

type Data = Record<string, unknown>;

const text = (name: string, label: string, description?: string) => ({
  name,
  type: "text" as const,
  label,
  localized: true,
  ...(description && { admin: { description } }),
});

const textarea = (name: string, label: string, description?: string) => ({
  name,
  type: "textarea" as const,
  label,
  localized: true,
  ...(description && { admin: { description } }),
});

const label = (type: keyof typeof BLOCK_LABELS) => ({
  singular: BLOCK_LABELS[type],
  plural: BLOCK_LABELS[type],
});

const hero: Block = {
  slug: "hero",
  labels: label("hero"),
  fields: [
    {
      name: "slides",
      type: "array",
      label: "Diapositivas",
      labels: { singular: "Diapositiva", plural: "Diapositivas" },
      minRows: 1,
      maxRows: MAX_SLIDES,
      admin: {
        description: `De 1 a ${MAX_SLIDES}. Con más de una, rotan solas y se pueden pausar. Siempre es el primer bloque, y su primera foto es la que antes carga.`,
      },
      fields: [
        imageField(),
        text("title", "Título"),
        textarea("text", "Texto", "Opcional. Si lo pones, en los 3 idiomas."),
        text("buttonLabel", "Texto del botón", "Obligatorio si hay enlace."),
        linkField("link", "Enlace del botón"),
      ],
    },
  ],
};

const featuredProducts: Block = {
  slug: "featuredProducts",
  labels: label("featuredProducts"),
  fields: [
    text("title", "Título"),
    {
      name: "products",
      type: "relationship",
      relationTo: "products",
      hasMany: true,
      maxRows: MAX_FEATURED_PRODUCTS,
      label: "Productos",
      filterOptions: NOT_PACKAGING,
      validate: validateForAdmins,
      admin: {
        custom: { where: { "where[kind][not_equals]": "packaging" } },
        description: `Hasta ${MAX_FEATURED_PRODUCTS}, en este orden. Los que no estén publicados no se muestran.`,
        components: { Field: "/components/admin/OrderedRelationship#OrderedRelationship" },
      },
    },
  ],
};

const featuredCollection: Block = {
  slug: "featuredCollection",
  labels: label("featuredCollection"),
  fields: [
    {
      name: "collection",
      type: "relationship",
      relationTo: "product-collections",
      label: "Colección",
      admin: {
        description: "Muestra su nombre, su descripción y sus primeros productos, en su orden.",
        components: { Field: "/components/admin/NativeRelationship#NativeRelationship" },
      },
    },
    {
      name: "limit",
      type: "number",
      label: "Productos que se muestran",
      min: COLLECTION_LIMITS.min,
      max: COLLECTION_LIMITS.max,
      defaultValue: COLLECTION_LIMITS.default,
      admin: { step: 1 },
    },
  ],
};

const textImage: Block = {
  slug: "textImage",
  labels: label("textImage"),
  fields: [
    imageField(),
    {
      name: "imageSide",
      type: "select",
      label: "Foto a la",
      defaultValue: "left",
      options: [
        { value: "left", label: "Izquierda" },
        { value: "right", label: "Derecha" },
      ],
      admin: { components: { Field: "/components/admin/NativeSelect#NativeSelect" } },
    },
    text("title", "Título"),
    textarea("text", "Texto", "Opcional. Si lo pones, en los 3 idiomas."),
    text("linkLabel", "Texto del enlace", "Obligatorio si hay enlace."),
    linkField(),
  ],
};

function link(value: unknown): LinkInput | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Data;
  return {
    type: (raw.type as LinkInput["type"]) ?? null,
    product: idOf(raw.product),
    category: idOf(raw.category),
    collection: idOf(raw.collection),
    page: (raw.page as string | null) ?? null,
    url: (raw.url as string | null) ?? null,
  };
}

/**
 * The blocks being saved with their texts in every language: the stored draft's, with the ones
 * being saved in `locale` on top (CA-2).
 */
export function blocksInAllLocales(
  pending: unknown,
  stored: unknown,
  locale: unknown,
): ReadinessBlock[] {
  const storedBlocks = byId(stored);
  const rows = Array.isArray(pending) ? (pending as Data[]) : [];
  return rows.map((row): ReadinessBlock => {
    const before = (typeof row.id === "string" && storedBlocks.get(row.id)) || {};
    const loc = (field: string, from: Data = row, old: Data = before): Localized =>
      overlay(old[field], from[field], locale);
    switch (row.blockType) {
      case "hero": {
        const storedSlides = byId(before.slides);
        const slides = Array.isArray(row.slides) ? (row.slides as Data[]) : [];
        return {
          blockType: "hero",
          slides: slides.map((slide) => {
            const old = (typeof slide.id === "string" && storedSlides.get(slide.id)) || {};
            return {
              image: idOf(slide.image),
              title: loc("title", slide, old),
              text: loc("text", slide, old),
              buttonLabel: loc("buttonLabel", slide, old),
              link: link(slide.link),
            };
          }),
        };
      }
      case "featuredProducts":
        return {
          blockType: "featuredProducts",
          title: loc("title"),
          products: (Array.isArray(row.products) ? row.products : [])
            .map(idOf)
            .filter((id): id is number => id !== null),
        };
      case "featuredCollection":
        return { blockType: "featuredCollection", collection: idOf(row.collection) };
      default:
        return {
          blockType: "textImage",
          image: idOf(row.image),
          title: loc("title"),
          text: loc("text"),
          link: link(row.link),
          linkLabel: loc("linkLabel"),
        };
    }
  });
}

/** Photo ids the blocks use. */
export function imageIds(blocks: readonly ReadinessBlock[]): number[] {
  return blocks.flatMap((block) => {
    if (block.blockType === "hero") return (block.slides ?? []).flatMap((s) => s.image ?? []);
    if (block.blockType === "textImage") return block.image ?? [];
    return [];
  });
}

async function readiness(req: PayloadRequest, pending: Data): Promise<string[]> {
  const stored = await keepingLocale(
    req,
    () =>
      req.payload.findGlobal({
        slug: "home",
        locale: "all",
        draft: true,
        depth: 0,
        req,
      }) as unknown as Promise<Data>,
  );
  const blocks = blocksInAllLocales(pending.blocks, stored.blocks, req.locale);
  const ids = [...new Set(imageIds(blocks))];
  const media = ids.length
    ? await keepingLocale(req, () =>
        req.payload.find({
          collection: "media",
          where: { id: { in: ids } },
          locale: "all",
          depth: 0,
          limit: ids.length,
          pagination: false,
          req,
        }),
      )
    : { docs: [] };
  const alts = new Map(media.docs.map((doc) => [doc.id, doc.alt as unknown as Localized]));
  return formatHomeMissing(homeReadiness(blocks, alts), blocks);
}

/** CA-2: publishing needs everything in es, en and de. A draft may be half done (CA-4). */
const enforceReadiness: GlobalBeforeChangeHook = async ({ data, req }) => {
  if ((data as Data)._status !== "published") return data as Data;
  const problems = await readiness(req, data as Data);
  if (problems.length > 0) {
    throw new ValidationError({
      global: "home",
      // The reason also goes in the label, so it is in the message itself: Payload's REST response can
      // drop `data` when the error class comes from another bundle copy (seen in production builds).
      errors: problems.map((message) => ({ path: "blocks", message, label: message })),
      req,
    });
  }
  return data as Data;
};

/**
 * The shop's home page (F-024 CA-1, CA-2, CA-4): reorderable blocks, saved as drafts, previewed
 * in the shop and then published. With no published block the shop shows the «Brisa» hero.
 */
export const Home: GlobalConfig = {
  slug: "home",
  label: "Portada",
  admin: {
    group: "Tienda",
    description:
      "Guarda un borrador, míralo con «Vista previa» y publícalo cuando esté en los 3 idiomas.",
    // CA-4: the shop page with the latest draft (only for signed-in admins).
    preview: (_doc, { locale }) => `/api/home-preview?locale=${encodeURIComponent(locale)}`,
  },
  versions: { drafts: true, max: 20 },
  lockDocuments: false,
  access: {
    read: ({ req }) => Boolean(req.user),
    readVersions: ({ req }) => Boolean(req.user),
    update: ({ req }) => Boolean(req.user),
  },
  fields: [
    demoKeyField,
    {
      name: "blocks",
      type: "blocks",
      label: "Bloques",
      labels: { singular: "Bloque", plural: "Bloques" },
      admin: {
        description:
          "Se muestran en este orden; arrastra para reordenarlos. Si no hay ninguno, la portada muestra la presentación de la marca.",
      },
      blocks: [hero, featuredProducts, featuredCollection, textImage],
    },
  ],
  hooks: {
    beforeChange: [enforceReadiness],
    afterChange: [
      auditGlobalHooks({ entity: "home", label: "Portada" }),
      () => revalidate(HOME_TAG),
    ],
  },
};
