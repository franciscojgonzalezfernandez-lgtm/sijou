/** F-025 CA-1: limits of the automatic title and description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;
const ELLIPSIS = "…";

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * `text` in at most `max` characters, cut after a whole word with «…». A single word longer than
 * that is cut where it must.
 */
export function truncateAtWord(text: string, max: number): string {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const room = clean.slice(0, max - ELLIPSIS.length + 1);
  const space = room.lastIndexOf(" ");
  const cut = space > 0 ? room.slice(0, space) : room.slice(0, max - ELLIPSIS.length);
  return `${cut.replace(/[\s,;:.·–—-]+$/u, "")}${ELLIPSIS}`;
}

/**
 * CA-1 (plan D-2): «{name} · {brand}» in at most 60 characters, the name cut at a word when it
 * does not fit. A title written in the admin is used as it is. `frame` wraps the name in text that
 * must survive the cut, like the page number of a listing (CA-2).
 */
export function metaTitle(
  name: string,
  brand: string,
  override?: string | null,
  frame: (name: string) => string = (text) => text,
): string {
  const manual = override?.trim();
  if (manual) return collapse(frame(manual));
  const suffix = ` · ${brand}`;
  const room = TITLE_MAX - suffix.length - frame("").length;
  return `${frame(truncateAtWord(name, room))}${suffix}`;
}

/**
 * CA-1: the first text given (the one written in the admin, then the automatic ones), in at most
 * 155 characters cut at a word. Null when there is none.
 */
export function metaDescription(...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    const text = candidate ? collapse(candidate) : "";
    if (text) return truncateAtWord(text, DESCRIPTION_MAX);
  }
  return null;
}
