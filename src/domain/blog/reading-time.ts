import { plainText } from "@/domain/catalog/rich-text";

/** F-051 CA-6 (plan D-3): words per minute of reading on a screen. */
export const WORDS_PER_MINUTE = 200;

/** Minutes to read a rich text, rounded up, never less than one. */
export function readingMinutes(content: unknown): number {
  const words = plainText(content).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}
