import { describe, expect, it } from "vitest";

import { byLegalOrder, isLegalKind, legalConflict, legalMissing, versionLabel } from "./legal";

describe("legal pages (F-053)", () => {
  it("CA-4: needs a kind, a version and a valid date", () => {
    expect(
      legalMissing({ legal: "terms", legalVersion: "2027-1", legalDate: "2027-01-15" }),
    ).toEqual([]);
    expect(legalMissing({})).toEqual([
      "Falta el tipo de página legal.",
      "Falta la versión.",
      "Falta la fecha de entrada en vigor.",
    ]);
    expect(legalMissing({ legal: "nope", legalVersion: "  ", legalDate: "mañana" })).toHaveLength(
      3,
    );
  });

  it("knows its kinds", () => {
    expect(isLegalKind("privacy")).toBe(true);
    expect(isLegalKind("blog")).toBe(false);
  });

  it("D-2: explains a second page of the same kind", () => {
    expect(legalConflict("terms", "Condiciones 2026")).toBe(
      "Ya está publicada «Condiciones 2026» como Condiciones generales: despublícala antes.",
    );
  });

  it("D-4: labels a version with its day", () => {
    expect(versionLabel(" 2027-1 ", "2027-01-15T00:00:00.000Z")).toBe("2027-1 · 2027-01-15");
  });

  it("CA-2: orders the footer like the law reads", () => {
    const pages = [{ legal: "shipping" }, { legal: "impressum" }, { legal: "terms" }] as const;
    expect(byLegalOrder(pages).map((page) => page.legal)).toEqual([
      "impressum",
      "terms",
      "shipping",
    ]);
  });
});
