import { describe, expect, it } from "vitest";

import { imageIds, internalLinks, linkedDoc, linkKey, safeUrl } from "./content";
import { groupByLetter, letterOf, OTHER } from "./glossary";
import { ingredientMissing, pageMissing, type PageInput } from "./readiness";

const text = (value: string) => ({ type: "text", text: value });
const doc = (...children: unknown[]) => ({ root: { type: "root", children } });
const paragraph = (...children: unknown[]) => ({ type: "paragraph", children });
const link = (relationTo: string, value: unknown) => ({
  type: "link",
  fields: { linkType: "internal", doc: { relationTo, value } },
  children: [text("aquí")],
});
const all = <T>(value: T) => ({ es: value, en: value, de: value });

describe("rich text contents (F-050)", () => {
  it("finds internal links at any depth, once each, populated or not", () => {
    const content = doc(paragraph(link("pages", 3), link("products", { id: 7, name: "Jabón" })), {
      type: "list",
      children: [{ type: "listitem", children: [link("pages", 3)] }],
    });
    expect(internalLinks(content, null, undefined).map(linkKey)).toEqual(["pages:3", "products:7"]);
  });

  it("ignores external, incomplete and unknown links", () => {
    expect(linkedDoc({ linkType: "custom", url: "https://example.com" })).toBeNull();
    expect(linkedDoc({ linkType: "internal", doc: null })).toBeNull();
    expect(
      linkedDoc({ linkType: "internal", doc: { relationTo: "pages", value: "x" } }),
    ).toBeNull();
    expect(linkedDoc({ linkType: "internal", doc: { relationTo: "users", value: 1 } })).toBeNull();
    expect(linkedDoc(undefined)).toBeNull();
    expect(internalLinks(doc({ type: "link", children: [] }))).toEqual([]);
    expect(internalLinks(doc({ type: "text", text: "sin hijos" }, null))).toEqual([]);
  });

  it("CA-2: only follows addresses a browser can open safely", () => {
    for (const url of ["https://a.ch", "mailto:a@b.ch", "tel:+41", "/es/ofertas", "#letter-a"]) {
      expect(safeUrl(` ${url} `)).toBe(url);
    }
    for (const url of ["javascript:alert(1)", "data:text/html,x", "//evil.test", "", null]) {
      expect(safeUrl(url)).toBeNull();
    }
  });

  it("finds the photos inside the texts, once each", () => {
    const photo = (value: unknown) => ({ type: "upload", relationTo: "media", value });
    expect(imageIds(doc(photo(4), photo({ id: 5 }), photo(4), photo(null)), "x")).toEqual([4, 5]);
  });
});

describe("glossary (F-050 CA-5)", () => {
  it("CA-5: puts accents and umlauts with their letter, and the rest under #", () => {
    expect([" árnica", "Öl", "karité", "5-HTP", ""].map(letterOf)).toEqual([
      "A",
      "O",
      "K",
      "#",
      "#",
    ]);
  });

  it("CA-5: sorts by the language's alphabet and groups by letter, # last", () => {
    const entries = ["Zeder", "Öl", "5-HTP", "Arnika", "Orange", "Aloe"].map((name) => ({ name }));
    expect(
      groupByLetter(entries, "de").map((g) => [g.letter, g.entries.map((e) => e.name)]),
    ).toEqual([
      ["A", ["Aloe", "Arnika"]],
      ["O", ["Öl", "Orange"]],
      ["Z", ["Zeder"]],
      ["#", ["5-HTP"]],
    ]);
    expect(groupByLetter([], "es")).toEqual([]);
    expect(
      groupByLetter(
        [{ name: "C" }, { name: "1" }, { name: "A" }, { name: "2" }, { name: "B" }],
        "es",
      ).map((g) => g.letter),
    ).toEqual(["A", "B", "C", OTHER]);
    expect(groupByLetter([{ name: "1" }, { name: "B" }], "es").map((g) => g.letter)).toEqual([
      "B",
      "#",
    ]);
  });
});

describe("page readiness (F-050 CA-1)", () => {
  const content = doc(paragraph(text("Hola")));
  const page: PageInput = {
    kind: "text",
    name: all("Sobre nosotros"),
    slug: all("sobre-nosotros"),
    content: all(content),
    imageAlts: [all("Taller")],
  };

  it("CA-1: a complete page in the 3 languages can be published", () => {
    expect(pageMissing(page)).toEqual([]);
  });

  it("CA-1, CA-2: lists what is missing in each language, photos' texts included", () => {
    expect(
      pageMissing({
        ...page,
        name: { es: "Sobre nosotros", en: " " },
        content: { es: content, en: content },
        imageAlts: [all("Taller"), { es: "Manos", de: "Hände" }],
      }),
    ).toEqual([
      "Falta en inglés: título, texto alternativo de alguna foto.",
      "Falta en alemán: título, contenido.",
    ]);
    expect(pageMissing({ kind: "text", imageAlts: [] })).toHaveLength(3);
    // F-053: a legal page needs its text in every language, a version and a date.
    expect(pageMissing({ kind: "legal", imageAlts: [] })).toEqual([
      "Falta en español: título, slug, contenido.",
      "Falta en inglés: título, slug, contenido.",
      "Falta en alemán: título, slug, contenido.",
      "Falta el tipo de página legal.",
      "Falta la versión.",
      "Falta la fecha de entrada en vigor.",
    ]);
  });

  it("CA-4: questions need both texts in every language, and there must be one", () => {
    const faq: PageInput = { ...page, kind: "faq", content: null };
    expect(pageMissing({ ...faq, questions: null })).toEqual(["Falta al menos una pregunta."]);
    const complete = { question: all("¿Enviáis?"), answer: all(content) };
    expect(pageMissing({ ...faq, questions: [complete] })).toEqual([]);
    expect(
      pageMissing({ ...faq, questions: [complete, { question: all("¿Y?"), answer: null }] }),
    ).toHaveLength(3);
    expect(
      pageMissing({ ...faq, questions: [{ ...complete, question: { es: "¿Y?", en: "And?" } }] }),
    ).toEqual(["Falta en alemán: alguna pregunta o respuesta."]);
  });

  it("CA-5: a glossary page needs no text of its own", () => {
    expect(pageMissing({ ...page, kind: "glossary", content: null })).toEqual([]);
  });

  it("CA-5: an ingredient needs its name and properties in the 3 languages", () => {
    expect(ingredientMissing({ name: all("Karité"), properties: all("Nutre.") })).toEqual([]);
    expect(ingredientMissing({ name: { es: "Karité" } })).toEqual([
      "Falta en español: propiedades.",
      "Falta en inglés: nombre, propiedades.",
      "Falta en alemán: nombre, propiedades.",
    ]);
  });
});
