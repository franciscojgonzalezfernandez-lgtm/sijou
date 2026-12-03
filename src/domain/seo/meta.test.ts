import { describe, expect, it } from "vitest";

import { DESCRIPTION_MAX, metaDescription, metaTitle, TITLE_MAX, truncateAtWord } from "./meta";

describe("truncateAtWord", () => {
  it("keeps short text, collapsing spaces", () => {
    expect(truncateAtWord("  Crema   de rosa ", 20)).toBe("Crema de rosa");
  });

  it("cuts after a whole word with an ellipsis, within the limit", () => {
    const cut = truncateAtWord("Crema de manos de lavanda y karité", 20);
    expect(cut).toBe("Crema de manos de…");
    expect(cut.length).toBeLessThanOrEqual(20);
  });

  it("keeps a word that ends exactly at the limit", () => {
    expect(truncateAtWord("abcd efgh ijkl", 10)).toBe("abcd efgh…");
  });

  it("drops punctuation before the ellipsis", () => {
    expect(truncateAtWord("Suave, nutritiva, para pieles secas", 20)).toBe("Suave, nutritiva…");
  });

  it("cuts a single long word where it must", () => {
    expect(truncateAtWord("Lavendelgesichtscreme", 10)).toBe("Lavendelg…");
  });
});

describe("metaTitle", () => {
  it("CA-1: name + brand", () => {
    expect(metaTitle("Crema de lavanda", "Sijôu")).toBe("Crema de lavanda · Sijôu");
  });

  it("CA-1: at most 60 characters, the name cut at a word", () => {
    const title = metaTitle(
      "Crema facial nutritiva de lavanda y aceite de rosa mosqueta para la noche",
      "Sijôu",
    );
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(title).toBe("Crema facial nutritiva de lavanda y aceite de rosa… · Sijôu");
  });

  it("CA-1: the admin's title wins, as written", () => {
    expect(metaTitle("Crema", "Sijôu", "  Crema de noche natural  ")).toBe(
      "Crema de noche natural",
    );
    expect(metaTitle("Crema", "Sijôu", "  ")).toBe("Crema · Sijôu");
    expect(metaTitle("Crema", "Sijôu", null)).toBe("Crema · Sijôu");
  });

  it("CA-2: the page number survives the cut", () => {
    const page = (title: string) => `${title} – Página 12`;
    const title = metaTitle(
      "Cuidado facial natural para pieles sensibles y secas",
      "Sijôu",
      null,
      page,
    );
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(title).toBe("Cuidado facial natural para pieles… – Página 12 · Sijôu");
    expect(metaTitle("Rostro", "Sijôu", " Cremas ", page)).toBe("Cremas – Página 12");
  });
});

describe("metaDescription", () => {
  it("CA-1: the first text given, collapsed", () => {
    expect(metaDescription(null, "", " Hidratante   diaria ", "otra")).toBe("Hidratante diaria");
    expect(metaDescription("Escrita a mano", "Automática")).toBe("Escrita a mano");
  });

  it("CA-1: at most 155 characters, cut at a word", () => {
    const long = "palabra ".repeat(40);
    const description = metaDescription(long) as string;
    expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(description.endsWith("palabra…")).toBe(true);
  });

  it("is null without any text", () => {
    expect(metaDescription()).toBeNull();
    expect(metaDescription(undefined, " ")).toBeNull();
  });
});
