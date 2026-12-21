import { describe, expect, it } from "vitest";

import {
  cleanQuery,
  searchKey,
  editDistance,
  entryWords,
  isSearchable,
  MAX_QUERY_LENGTH,
  normalize,
  rank,
  score,
  type SearchEntry,
  tokens,
  tolerance,
  wordMatch,
} from "./search";

const empty = { name: [], categories: [], shortDescription: [], inci: [], description: [] };

function entry(
  id: number,
  texts: Partial<Record<keyof typeof empty, string[]>>,
  publishedAt: string | null = null,
  name = `Product ${id}`,
): SearchEntry {
  return { id, name, publishedAt, words: entryWords({ ...empty, ...texts }) };
}

describe("normalize", () => {
  it("CA-2: ignores accents and case", () => {
    expect(normalize("Créma")).toBe("crema");
    expect(normalize("CRÈME Fraîche")).toBe("creme fraiche");
    expect(normalize("Rosenöl")).toBe("rosenol");
    expect(normalize("Fußbad")).toBe("fussbad");
  });

  it("edge cases: special characters and injections are plain text", () => {
    expect(normalize("  aloe-vera, 100% ")).toBe("aloe vera 100");
    expect(normalize("'; DROP TABLE products; --")).toBe("drop table products");
    expect(normalize("<script>alert(1)</script>")).toBe("script alert 1 script");
  });
});

describe("tokens", () => {
  it("splits into distinct words", () => {
    expect(tokens("Crema crema de Rosa")).toEqual(["crema", "de", "rosa"]);
  });

  it("is empty without text", () => {
    expect(tokens(null)).toEqual([]);
    expect(tokens(undefined)).toEqual([]);
    expect(tokens("")).toEqual([]);
    expect(tokens(" !! ")).toEqual([]);
  });
});

describe("searchKey (F-070)", () => {
  it("one cache entry per set of words, however it is written", () => {
    expect(searchKey("  Crème  de ALOE! crème ")).toBe("creme de aloe");
    expect(searchKey("creme de aloe")).toBe("creme de aloe");
    expect(searchKey(null)).toBe("");
    expect(searchKey("a".repeat(150))).toBe("a".repeat(MAX_QUERY_LENGTH));
  });
});

describe("cleanQuery and isSearchable", () => {
  it("trims and cuts long queries", () => {
    expect(cleanQuery("  aloe ")).toBe("aloe");
    expect(cleanQuery(null)).toBe("");
    expect(cleanQuery("a".repeat(150))).toHaveLength(MAX_QUERY_LENGTH);
  });

  it("edge cases: an empty or one-character query is not run", () => {
    expect(isSearchable(undefined)).toBe(false);
    expect(isSearchable("")).toBe(false);
    expect(isSearchable(" a ")).toBe(false);
    expect(isSearchable("?!")).toBe(false);
    expect(isSearchable("é!")).toBe(false);
    expect(isSearchable("la")).toBe(true);
    expect(isSearchable("a b")).toBe(true);
  });
});

describe("tolerance", () => {
  it("CA-2: none for short words, 1 up to 7 letters, 2 from 8", () => {
    expect(tolerance(3)).toBe(0);
    expect(tolerance(4)).toBe(1);
    expect(tolerance(7)).toBe(1);
    expect(tolerance(8)).toBe(2);
  });
});

describe("editDistance", () => {
  it("counts insertions, deletions, substitutions and transpositions", () => {
    expect(editDistance("crma", "crema", 2)).toBe(1);
    expect(editDistance("crema", "creme", 2)).toBe(1);
    expect(editDistance("lvaanda", "lavanda", 2)).toBe(1);
    expect(editDistance("lavanda", "lavanda", 2)).toBe(0);
    expect(editDistance("", "ab", 2)).toBe(2);
  });

  it("stops past the limit", () => {
    expect(editDistance("aloe", "rosmarin", 1)).toBe(2);
    expect(editDistance("abcd", "wxyz", 1)).toBe(2);
    expect(editDistance("abcdefgh", "abcdefzz", 1)).toBe(2);
  });
});

describe("wordMatch", () => {
  it("CA-2: exact, prefix, one and two typos", () => {
    expect(wordMatch("lavanda", "lavanda")).toBe(1);
    expect(wordMatch("lav", "lavanda")).toBe(0.9);
    expect(wordMatch("lavnda", "lavanda")).toBe(0.7);
    expect(wordMatch("lavnd", "lavanda")).toBe(0.7);
    expect(wordMatch("calendla", "calendula")).toBe(0.7);
    expect(wordMatch("kalendla", "calendula")).toBe(0.5);
    expect(wordMatch("calndla", "calendula")).toBe(0);
    expect(wordMatch("klendula", "calendula")).toBe(0.5);
  });

  it("short words match only exactly or as a prefix", () => {
    expect(wordMatch("sal", "sol")).toBe(0);
    expect(wordMatch("sa", "sal")).toBe(0.9);
    expect(wordMatch("s", "sal")).toBe(0);
  });

  it("unrelated words do not match", () => {
    expect(wordMatch("aloe", "rosmarin")).toBe(0);
    expect(wordMatch("lavanda", "rosa")).toBe(0);
    expect(wordMatch("calendula", "rosmarinus")).toBe(0);
  });
});

describe("score", () => {
  it("CA-3: a name match weighs more than a description match", () => {
    const named = entry(1, { name: ["Crema de lavanda"] });
    const described = entry(2, { description: ["Con aceite de lavanda"] });
    expect(score(named, ["lavanda"])).toBeGreaterThan(score(described, ["lavanda"]));
    // Even with a typo in the name, against an exact match in the long description.
    expect(score(named, ["lavnda"])).toBeGreaterThan(score(described, ["lavanda"]));
  });

  it("CA-1: every field counts, by weight", () => {
    const fields = ["name", "categories", "shortDescription", "inci", "description"] as const;
    const scores = fields.map((field) => score(entry(1, { [field]: ["aloe"] }), ["aloe"]));
    expect(scores).toEqual([8, 4, 3, 2, 1]);
  });

  it("every query word must match somewhere", () => {
    const product = entry(1, { name: ["Crema de rosa"], inci: ["Aloe Barbadensis"] });
    expect(score(product, ["crema", "aloe"])).toBe(8 + 2);
    expect(score(product, ["crema", "lavanda"])).toBe(0);
  });

  it("takes the best match of each word", () => {
    const product = entry(1, { name: ["Lavanda"], description: ["lavanda lavanda"] });
    expect(score(product, ["lavanda"])).toBe(8);
  });
});

describe("rank", () => {
  const entries = [
    entry(1, { name: ["Crema de manos"] }, "2026-11-01"),
    entry(2, { description: ["Una crema ligera"] }, "2026-11-20"),
    entry(3, { name: ["Jabón de lavanda"], categories: ["Baño"] }, "2026-11-10"),
    entry(4, { name: ["Sérum"], inci: ["Aloe Barbadensis Leaf Juice"] }, null),
    entry(5, { name: ["Crema facial"] }, "2026-11-15"),
  ];

  it("CA-3: name matches first, newest first on a tie", () => {
    expect(rank(entries, "crema")).toEqual([5, 1, 2]);
  });

  it("CA-2: accents, case and typos find the same products", () => {
    const expected = rank(entries, "crema");
    expect(rank(entries, "créma")).toEqual(expected);
    expect(rank(entries, "CRMA")).toEqual(expected);
  });

  it("HU-1, HU-2: misspelled names and ingredients", () => {
    expect(rank(entries, "lavnda")).toEqual([3]);
    expect(rank(entries, "aloe")).toEqual([4]);
    expect(rank(entries, "bano")).toEqual([3]);
  });

  it("CA-2: typos only count when nothing matches without them", () => {
    // «mano» is one letter away from «bano», but «Baño» matches exactly.
    expect(rank(entries, "bano")).toEqual([3]);
    expect(rank(entries, "mnos")).toEqual([1]);
    expect(score(entries[0]!, ["bano"])).toBeGreaterThan(0);
    expect(score(entries[0]!, ["bano"], undefined, true)).toBe(0);
  });

  it("ties on score and date go by name", () => {
    const tied = [
      entry(1, { name: ["Rosa"] }, null, "Rosa b"),
      entry(2, { name: ["Rosa"] }, null, "Rosa a"),
    ];
    expect(rank(tied, "rosa")).toEqual([2, 1]);
    expect(rank(tied, "rosa", "de")).toEqual([2, 1]);
  });

  it("edge cases: nothing for short, empty or unmatched queries", () => {
    expect(rank(entries, "c")).toEqual([]);
    expect(rank(entries, "")).toEqual([]);
    expect(rank(entries, "zzzz")).toEqual([]);
    expect(rank(entries, "'; drop table products; --")).toEqual([]);
  });

  it("CA-7: 1 000 products in well under the 300 ms budget", () => {
    const words = ["rosa", "lavanda", "aloe", "calendula", "karite", "romero", "arcilla", "miel"];
    const many = Array.from({ length: 1000 }, (_, i) =>
      entry(
        i,
        {
          name: [`Crema ${words[i % 8]} ${i}`],
          categories: ["Rostro", "Cuerpo"],
          shortDescription: [`Hidratante con ${words[(i + 3) % 8]}`],
          inci: ["Aqua, Glycerin, Butyrospermum Parkii Butter, Tocopherol"],
          description: [
            `Una fórmula suave con ${words[(i + 5) % 8]} para todo tipo de piel, ${"texto ".repeat(40)}${i}`,
          ],
        },
        null,
      ),
    );
    const start = performance.now();
    for (const query of ["lavnda", "crema rosa", "karitee", "piel suave"]) rank(many, query);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
