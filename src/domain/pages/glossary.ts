/** The glossary's order and letter index (F-050 CA-5). */

/** Where names that do not start with a letter go («5-HTP»). */
export const OTHER = "#";

export interface LetterGroup<T> {
  letter: string;
  entries: T[];
}

/** The index letter of a name: accents and umlauts go with their base letter. */
export function letterOf(name: string): string {
  const first = name.trim().normalize("NFD").replace(/\p{M}/gu, "").charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : OTHER;
}

/** Entries by letter, in the language's alphabetical order; «#» last. */
export function groupByLetter<T extends { name: string }>(
  entries: readonly T[],
  locale: string,
): LetterGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name, locale))) {
    const letter = letterOf(entry.name);
    groups.set(letter, [...(groups.get(letter) ?? []), entry]);
  }
  const other = groups.get(OTHER);
  return [
    ...[...groups]
      .filter(([letter]) => letter !== OTHER)
      .sort(([a], [b]) => a.localeCompare(b, locale))
      .map(([letter, list]) => ({ letter, entries: list })),
    ...(other ? [{ letter: OTHER, entries: other }] : []),
  ];
}
