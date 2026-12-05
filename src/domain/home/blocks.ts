import { type ContentLocale, contentLocales } from "@/domain/products/readiness";

import { hasLink, isLinkComplete, type LinkInput } from "./link";

/** F-024 CA-1: the kinds of block of the home page. The blog's arrives with F-051 (D-2). */
export const BLOCK_TYPES = ["hero", "featuredProducts", "featuredCollection", "textImage"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const BLOCK_LABELS: Record<BlockType, string> = {
  hero: "Banner principal",
  featuredProducts: "Productos destacados",
  featuredCollection: "Colección destacada",
  textImage: "Texto con imagen",
};

export const MAX_SLIDES = 5;
export const MAX_FEATURED_PRODUCTS = 12;
export const COLLECTION_LIMITS = { min: 4, max: 12, default: 8 } as const;

export type Localized =
  Partial<Record<ContentLocale, string | null | undefined>> | null | undefined;

export interface ReadinessSlide {
  image?: number | null;
  title?: Localized;
  text?: Localized;
  buttonLabel?: Localized;
  link?: LinkInput | null;
}

/** One block with its localized fields in every language (`locale: "all"`). */
export type ReadinessBlock =
  | { blockType: "hero"; slides?: readonly ReadinessSlide[] | null }
  | { blockType: "featuredProducts"; title?: Localized; products?: readonly number[] | null }
  | { blockType: "featuredCollection"; collection?: number | null }
  | {
      blockType: "textImage";
      title?: Localized;
      text?: Localized;
      image?: number | null;
      link?: LinkInput | null;
      linkLabel?: Localized;
    };

export type TextField = "title" | "text" | "buttonLabel" | "linkLabel" | "alt";

/** Where a problem is: the block (0-based) and, in a banner, the slide (0-based). */
interface Place {
  block: number;
  slide?: number;
}

export type HomeMissing =
  | { kind: "heroNotFirst"; block: number }
  | { kind: "heroTwice"; block: number }
  | ({ kind: "empty" } & Place)
  | ({ kind: "image" } & Place)
  | ({ kind: "link" } & Place)
  | ({ kind: "text"; field: TextField; locales: ContentLocale[] } & Place);

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** Languages that lack this text. */
export function missingLocales(value: Localized): ContentLocale[] {
  return contentLocales.filter((locale) => !hasText(value?.[locale]));
}

/** CA-2: a required text needs every language. */
function required(value: Localized, field: TextField, place: Place, out: HomeMissing[]): void {
  const locales = missingLocales(value);
  if (locales.length > 0) out.push({ kind: "text", field, locales, ...place });
}

/** CA-2: an optional text is empty in every language or filled in every language. */
function optional(value: Localized, field: TextField, place: Place, out: HomeMissing[]): void {
  const locales = missingLocales(value);
  if (locales.length > 0 && locales.length < contentLocales.length) {
    out.push({ kind: "text", field, locales, ...place });
  }
}

/** A photo, and its alternative text in every language (CA-2). */
function image(
  id: number | null | undefined,
  alts: ReadonlyMap<number, Localized>,
  place: Place,
  out: HomeMissing[],
): void {
  if (typeof id !== "number") {
    out.push({ kind: "image", ...place });
    return;
  }
  required(alts.get(id), "alt", place, out);
}

/** A link that is set names its target and has a label in every language. */
function link(
  value: LinkInput | null | undefined,
  label: Localized,
  field: TextField,
  place: Place,
  out: HomeMissing[],
): void {
  if (!hasLink(value)) return;
  if (!isLinkComplete(value as LinkInput)) out.push({ kind: "link", ...place });
  required(label, field, place, out);
}

function checkBlock(
  block: ReadinessBlock,
  index: number,
  alts: ReadonlyMap<number, Localized>,
  out: HomeMissing[],
): void {
  const place = { block: index };
  switch (block.blockType) {
    case "hero": {
      const slides = block.slides ?? [];
      if (slides.length === 0) out.push({ kind: "empty", ...place });
      slides.forEach((slide, s) => {
        const at = { block: index, slide: s };
        image(slide.image, alts, at, out);
        required(slide.title, "title", at, out);
        optional(slide.text, "text", at, out);
        link(slide.link, slide.buttonLabel, "buttonLabel", at, out);
      });
      return;
    }
    case "featuredProducts":
      required(block.title, "title", place, out);
      if (!block.products?.length) out.push({ kind: "empty", ...place });
      return;
    case "featuredCollection":
      if (typeof block.collection !== "number") out.push({ kind: "empty", ...place });
      return;
    case "textImage":
      image(block.image, alts, place, out);
      required(block.title, "title", place, out);
      optional(block.text, "text", place, out);
      link(block.link, block.linkLabel, "linkLabel", place, out);
      return;
  }
}

/**
 * What the home page lacks before it can be published (F-024 CA-1, CA-2, D-3): every text and
 * alternative text in es, en and de, one main banner at most and always first, and no empty
 * block. `alts` holds the alternative texts of the photos the blocks use. Drafts skip this.
 */
export function homeReadiness(
  blocks: readonly ReadinessBlock[],
  alts: ReadonlyMap<number, Localized>,
): HomeMissing[] {
  const out: HomeMissing[] = [];
  let heroSeen = false;
  blocks.forEach((block, index) => {
    if (block.blockType === "hero") {
      if (heroSeen) out.push({ kind: "heroTwice", block: index });
      else if (index > 0) out.push({ kind: "heroNotFirst", block: index });
      heroSeen = true;
    }
    checkBlock(block, index, alts, out);
  });
  return out;
}

const LOCALE_NAMES: Record<ContentLocale, string> = {
  es: "español",
  en: "inglés",
  de: "alemán",
};

const FIELD_NAMES: Record<TextField, string> = {
  title: "el título",
  text: "el texto",
  buttonLabel: "el texto del botón",
  linkLabel: "el texto del enlace",
  alt: "el texto alternativo de la foto (se edita en Fotos)",
};

const EMPTY: Record<BlockType, string> = {
  hero: "añade al menos una diapositiva",
  featuredProducts: "elige al menos un producto",
  featuredCollection: "elige una colección",
  textImage: "",
};

const join = (names: string[]) =>
  names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;

/** The missing items as Spanish sentences for the admin (CA-2), one per problem. */
export function formatHomeMissing(
  missing: readonly HomeMissing[],
  blocks: readonly ReadinessBlock[],
): string[] {
  return missing.map((item) => {
    const type = blocks[item.block]?.blockType ?? "hero";
    const where =
      `${BLOCK_LABELS[type]} (bloque ${item.block + 1})` +
      ("slide" in item && item.slide !== undefined ? ` · diapositiva ${item.slide + 1}` : "");
    switch (item.kind) {
      case "heroNotFirst":
        return `${where}: el banner principal tiene que ser el primer bloque.`;
      case "heroTwice":
        return `${where}: solo puede haber un banner principal.`;
      case "empty":
        return `${where}: ${EMPTY[type]}.`;
      case "image":
        return `${where}: falta la foto.`;
      case "link":
        return `${where}: el enlace no tiene destino (o la URL no empieza por https://).`;
      case "text":
        return `${where}: falta ${FIELD_NAMES[item.field]} en ${join(item.locales.map((l) => LOCALE_NAMES[l]))}.`;
    }
  });
}
