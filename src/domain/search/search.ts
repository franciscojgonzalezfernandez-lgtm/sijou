/**
 * F-023: typo-tolerant product search over an in-memory index (plan D-1). Pure functions: the
 * server builds the entries once per language and catalogue change, and ranks them per query.
 */

/** Longest query that is searched; the rest is ignored. */
export const MAX_QUERY_LENGTH = 100;
/** CA-5: suggestions shown while typing. */
export const SUGGESTION_COUNT = 5;

/** The searchable fields of a product, by weight (CA-1, CA-3). */
export const FIELD_WEIGHTS = {
  name: 8,
  categories: 4,
  shortDescription: 3,
  inci: 2,
  description: 1,
} as const;
export type SearchField = keyof typeof FIELD_WEIGHTS;
const FIELDS = Object.keys(FIELD_WEIGHTS) as SearchField[];

/** One product of the index: its fields already normalized into words. */
export interface SearchEntry {
  id: number;
  name: string;
  publishedAt: string | null;
  words: Record<SearchField, string[]>;
}

/** CA-2: lower case, no accents, every other character a word break («Crème-Öl» → «creme ol»). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The distinct normalized words of a text. */
export function tokens(text: string | null | undefined): string[] {
  if (!text) return [];
  const words = normalize(text).split(" ").filter(Boolean);
  return [...new Set(words)];
}

/** The query as searched: trimmed to `MAX_QUERY_LENGTH`. */
export function cleanQuery(query: string | null | undefined): string {
  return (query ?? "").trim().slice(0, MAX_QUERY_LENGTH);
}

/**
 * F-070: the query as the caches see it, its distinct normalized words. «Crème», «creme» and
 * «CREME!» share one entry, so a stream of variants of a query cannot fill the cache.
 */
export function searchKey(query: string | null | undefined): string {
  return tokens(cleanQuery(query)).join(" ");
}

/** Edge case: an empty or one-character query is not run. */
export function isSearchable(query: string | null | undefined): boolean {
  return normalize(cleanQuery(query)).replace(/ /g, "").length >= 2;
}

/** CA-2: typos allowed in a word of this length. Short words must match exactly («sal» ≠ «sol»). */
export function tolerance(length: number): number {
  if (length <= 3) return 0;
  return length <= 7 ? 1 : 2;
}

/** Optimal string alignment distance (Levenshtein plus adjacent transpositions), capped at `max + 1`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, before[j - 2]! + 1);
      }
      current.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    before = previous;
    previous = current;
  }
  return Math.min(previous[b.length]!, max + 1);
}

/** Smallest distance between `query` and `word` or one of its beginnings («lavnd» → «lavanda»). */
function fuzzyDistance(query: string, word: string, max: number): number {
  let best = editDistance(query, word, max);
  const longest = Math.min(word.length - 1, query.length + max);
  for (let length = Math.max(1, query.length - max); length <= longest && best > 0; length++) {
    best = Math.min(best, editDistance(query, word.slice(0, length), max));
  }
  return best;
}

/**
 * How well one query word matches one word of a field: 1 when equal, 0.9 when the field word
 * starts with it (typing «lav» suggests «lavanda»), 0.7 or 0.5 with one or two typos, else 0.
 */
export function wordMatch(query: string, word: string): number {
  if (query === word) return 1;
  if (query.length >= 2 && word.startsWith(query)) return 0.9;
  const max = tolerance(query.length);
  if (max === 0) return 0;
  const distance = fuzzyDistance(query, word, max);
  if (distance > max) return 0;
  return distance === 1 ? 0.7 : 0.5;
}

/** Matches of 0.9 and up are exact or a prefix: no typo. */
const EXACT = 0.9;

/**
 * CA-1, CA-3: every query word must be found in some field; each counts its best match times the
 * field's weight. 0 when some word is not found. `exactOnly` ignores matches with typos.
 */
export function score(
  entry: SearchEntry,
  queryWords: readonly string[],
  match: (query: string, word: string) => number = wordMatch,
  exactOnly = false,
): number {
  let total = 0;
  for (const query of queryWords) {
    let best = 0;
    for (const field of FIELDS) {
      const weight = FIELD_WEIGHTS[field];
      if (weight <= best) continue;
      for (const word of entry.words[field]) {
        const value = match(query, word);
        if (exactOnly && value < EXACT) continue;
        best = Math.max(best, value * weight);
        if (best === weight) break;
      }
    }
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

/** A `wordMatch` that remembers its results: catalogue words repeat across products. */
function memoizedMatch(): (query: string, word: string) => number {
  const cache = new Map<string, number>();
  return (query, word) => {
    const key = `${query} ${word}`;
    let value = cache.get(key);
    if (value === undefined) {
      value = wordMatch(query, word);
      cache.set(key, value);
    }
    return value;
  };
}

/**
 * CA-3: the ids of the matching products, most relevant first; on a tie the newest, then by name.
 * Typos are only tolerated when nothing matches without them (CA-2): «bano» finds «Baño», not
 * «manos» too, while «crma» still finds «crema». Nothing for a query that is not searchable.
 */
export function rank(entries: readonly SearchEntry[], query: string, locale = "es"): number[] {
  if (!isSearchable(query)) return [];
  const words = tokens(cleanQuery(query));
  const match = memoizedMatch();
  const hits = (exactOnly: boolean) =>
    entries
      .map((entry) => ({ entry, score: score(entry, words, match, exactOnly) }))
      .filter((hit) => hit.score > 0);
  const exact = hits(true);
  return (exact.length > 0 ? exact : hits(false))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.entry.publishedAt ?? "").localeCompare(a.entry.publishedAt ?? "") ||
        a.entry.name.localeCompare(b.entry.name, locale),
    )
    .map((hit) => hit.entry.id);
}

/** The words of an entry from its raw texts in one language. */
export function entryWords(texts: Record<SearchField, readonly string[]>): SearchEntry["words"] {
  return Object.fromEntries(
    FIELDS.map((field) => [field, [...new Set(texts[field].flatMap((text) => tokens(text)))]]),
  ) as SearchEntry["words"];
}
