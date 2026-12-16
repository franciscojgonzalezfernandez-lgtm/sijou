import { contentLocales, type ContentLocale, isRichTextEmpty } from "@/domain/products/readiness";

/** What an article or a blog topic still lacks to be published (F-051 CA-1, CA-2). */

type Localized<T> = Partial<Record<ContentLocale, T | null | undefined>> | null | undefined;

export interface PostInput {
  name?: Localized<string>;
  slug?: Localized<string>;
  excerpt?: Localized<string>;
  content?: Localized<unknown>;
  hasImage: boolean;
  /** Alternative text of the featured image and of every image inside the content. */
  imageAlts: readonly Localized<string>[];
}

export interface TopicInput {
  name?: Localized<string>;
  slug?: Localized<string>;
}

const LOCALE_NAMES: Record<ContentLocale, string> = { es: "español", en: "inglés", de: "alemán" };

/** Plan risk: these segments are routes of the blog, not articles. */
export const RESERVED_POST_SLUGS = ["page", "pagina", "seite", "topic", "tema", "thema"] as const;

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

function lines(missingIn: (locale: ContentLocale) => string[]): string[] {
  return contentLocales.flatMap((locale) => {
    const fields = missingIn(locale);
    return fields.length > 0 ? [`Falta en ${LOCALE_NAMES[locale]}: ${fields.join(", ")}.`] : [];
  });
}

/** Spanish sentences with everything missing; an empty list means it can be published. */
export function postMissing(post: PostInput): string[] {
  return [
    ...lines((locale) => [
      ...(hasText(post.name?.[locale]) ? [] : ["título"]),
      ...(hasText(post.slug?.[locale]) ? [] : ["slug"]),
      ...(hasText(post.excerpt?.[locale]) ? [] : ["extracto"]),
      ...(isRichTextEmpty(post.content?.[locale]) ? ["contenido"] : []),
      ...(post.imageAlts.some((alt) => !hasText(alt?.[locale]))
        ? ["texto alternativo de alguna foto"]
        : []),
    ]),
    ...(post.hasImage ? [] : ["Falta la imagen destacada."]),
  ];
}

export function topicMissing(topic: TopicInput): string[] {
  return lines((locale) => [
    ...(hasText(topic.name?.[locale]) ? [] : ["nombre"]),
    ...(hasText(topic.slug?.[locale]) ? [] : ["slug"]),
  ]);
}

/** True when a slug would hide one of the blog's own routes. */
export function isReservedPostSlug(slug: unknown): boolean {
  return (
    typeof slug === "string" && (RESERVED_POST_SLUGS as readonly string[]).includes(slug.trim())
  );
}
