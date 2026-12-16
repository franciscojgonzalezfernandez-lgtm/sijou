import { contentLocales, type ContentLocale, isRichTextEmpty } from "@/domain/products/readiness";

import { type LegalInput, legalMissing } from "./legal";

/** What a page or an ingredient still lacks to be published (F-050 CA-1, CA-2, CA-5). */

export const PAGE_KINDS = ["text", "faq", "glossary", "legal"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const PAGE_KIND_LABELS: Record<PageKind, string> = {
  text: "Texto",
  faq: "Preguntas frecuentes",
  glossary: "Glosario de ingredientes",
  legal: "Legal",
};

type Localized<T> = Partial<Record<ContentLocale, T | null | undefined>> | null | undefined;

export interface PageInput extends LegalInput {
  kind: PageKind;
  name?: Localized<string>;
  slug?: Localized<string>;
  content?: Localized<unknown>;
  questions?: readonly { question?: Localized<string>; answer?: Localized<unknown> }[] | null;
  /** Alternative text of the featured image and of every image inside the texts. */
  imageAlts: readonly Localized<string>[];
}

export interface IngredientInput {
  name?: Localized<string>;
  properties?: Localized<string>;
}

const LOCALE_NAMES: Record<ContentLocale, string> = {
  es: "español",
  en: "inglés",
  de: "alemán",
};

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** «Falta en alemán: título, slug.» for each language with something missing. */
function lines(missingIn: (locale: ContentLocale) => string[]): string[] {
  return contentLocales.flatMap((locale) => {
    const fields = missingIn(locale);
    return fields.length > 0 ? [`Falta en ${LOCALE_NAMES[locale]}: ${fields.join(", ")}.`] : [];
  });
}

/** Spanish sentences with everything missing; an empty list means it can be published. */
export function pageMissing(page: PageInput): string[] {
  const questions = page.questions ?? [];
  const byLocale = lines((locale) => [
    ...(hasText(page.name?.[locale]) ? [] : ["título"]),
    ...(hasText(page.slug?.[locale]) ? [] : ["slug"]),
    // Questions and ingredients are content enough: the introduction is optional there.
    ...((page.kind === "text" || page.kind === "legal") && isRichTextEmpty(page.content?.[locale])
      ? ["contenido"]
      : []),
    ...(page.kind === "faq" &&
    questions.some((q) => !hasText(q.question?.[locale]) || isRichTextEmpty(q.answer?.[locale]))
      ? ["alguna pregunta o respuesta"]
      : []),
    ...(page.imageAlts.some((alt) => !hasText(alt?.[locale]))
      ? ["texto alternativo de alguna foto"]
      : []),
  ]);
  if (page.kind === "legal") return [...byLocale, ...legalMissing(page)];
  return page.kind === "faq" && questions.length === 0
    ? [...byLocale, "Falta al menos una pregunta."]
    : byLocale;
}

export function ingredientMissing(ingredient: IngredientInput): string[] {
  return lines((locale) => [
    ...(hasText(ingredient.name?.[locale]) ? [] : ["nombre"]),
    ...(hasText(ingredient.properties?.[locale]) ? [] : ["propiedades"]),
  ]);
}
