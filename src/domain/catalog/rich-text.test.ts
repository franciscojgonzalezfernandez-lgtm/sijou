import { describe, expect, it } from "vitest";

import { firstParagraph, plainText } from "./rich-text";

const doc = (...children: unknown[]) => ({ root: { type: "root", children } });
const p = (...texts: string[]) => ({
  type: "paragraph",
  children: texts.map((text) => ({ type: "text", text })),
});

describe("firstParagraph (F-012 SEO description fallback)", () => {
  it("first paragraph with text, spaces collapsed", () => {
    expect(firstParagraph(doc(p(" "), p("Cremas  y ", "aceites."), p("Otro")))).toBe(
      "Cremas y aceites.",
    );
    expect(firstParagraph(doc({ type: "list", children: [{ children: [{ text: "Uno" }] }] }))).toBe(
      "Uno",
    );
  });

  it("nothing to use", () => {
    expect(firstParagraph(null)).toBeNull();
    expect(firstParagraph({})).toBeNull();
    expect(firstParagraph(doc(p(""), 7, { type: "hr" }))).toBeNull();
  });
});

describe("plainText (F-023 search index)", () => {
  const block = (text: string) => ({ type: "paragraph", children: [{ text }] });

  it("joins every block's text", () => {
    const doc = { root: { children: [block("Con aceite"), block("  "), block("de  lavanda.")] } };
    expect(plainText(doc)).toBe("Con aceite de lavanda.");
  });

  it("is empty without a document", () => {
    expect(plainText(null)).toBe("");
    expect(plainText({ root: {} })).toBe("");
  });
});
