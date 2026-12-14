import { describe, expect, it } from "vitest";

import { buildAlternates } from "./alternates";

const paths = { en: "/en/face-cream", de: "/de/gesichtscreme", es: "/es/crema-facial" };

describe("buildAlternates", () => {
  it("CA-5: lists every language plus x-default pointing to English", () => {
    expect(buildAlternates("de", paths)?.languages).toEqual({
      en: "/en/face-cream",
      de: "/de/gesichtscreme",
      es: "/es/crema-facial",
      "x-default": "/en/face-cream",
    });
  });

  it("CA-5: the canonical URL is the page's own language", () => {
    expect(buildAlternates("es", paths)?.canonical).toBe("/es/crema-facial");
  });
});

describe("buildAlternates for a page missing in some languages (F-025 CA-3)", () => {
  it("links only the languages where it exists, x-default to English", () => {
    const exists = (l: string) => l !== "de";
    expect(buildAlternates("es", paths, exists)?.languages).toEqual({
      en: "/en/face-cream",
      es: "/es/crema-facial",
      "x-default": "/en/face-cream",
    });
  });

  it("without English, x-default is the first language that exists", () => {
    const exists = (l: string) => l === "es";
    expect(buildAlternates("es", paths, exists)?.languages).toEqual({
      es: "/es/crema-facial",
      "x-default": "/es/crema-facial",
    });
  });
});
