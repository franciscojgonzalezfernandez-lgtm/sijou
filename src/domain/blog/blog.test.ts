import { describe, expect, it } from "vitest";

import { isReservedPostSlug, postMissing, type PostInput, topicMissing } from "./readiness";
import { readingMinutes, WORDS_PER_MINUTE } from "./reading-time";
import { isPostVisible, nextPublication } from "./schedule";

const all = <T>(value: T) => ({ es: value, en: value, de: value });
const text = (words: number) => ({
  root: {
    type: "root",
    children: [
      {
        type: "paragraph",
        children: [
          { type: "text", text: Array.from({ length: words }, () => "palabra").join(" ") },
        ],
      },
    ],
  },
});

describe("scheduled articles (F-051 CA-3)", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  it("shows a published article once its date has come", () => {
    expect(isPostVisible({ status: "published", publishedAt: "2026-12-15T09:59:59Z" }, now)).toBe(
      true,
    );
    expect(isPostVisible({ status: "published", publishedAt: now }, now)).toBe(true);
    expect(isPostVisible({ status: "published", publishedAt: null }, now)).toBe(true);
    expect(isPostVisible({ status: "published", publishedAt: "not a date" }, now)).toBe(true);
    expect(isPostVisible({ status: "published", publishedAt: "2026-12-15T10:00:01Z" }, now)).toBe(
      false,
    );
    expect(isPostVisible({ status: "draft", publishedAt: "2026-12-01T00:00:00Z" }, now)).toBe(
      false,
    );
  });

  it("knows when the next one appears", () => {
    expect(
      nextPublication(
        [
          { status: "published", publishedAt: "2026-12-15T10:00:30.200Z" },
          { status: "published", publishedAt: "2026-12-16T10:00:00Z" },
          { status: "draft", publishedAt: "2026-12-15T10:00:05Z" },
          { status: "published", publishedAt: "2026-12-14T10:00:00Z" },
          { status: "published", publishedAt: "" },
        ],
        now,
      ),
    ).toBe(31);
    expect(nextPublication([{ status: "published", publishedAt: null }], now)).toBeNull();
  });
});

describe("reading time (F-051 CA-6, D-3)", () => {
  it("rounds up, with a minute at least", () => {
    expect(readingMinutes(null)).toBe(1);
    expect(readingMinutes(text(WORDS_PER_MINUTE))).toBe(1);
    expect(readingMinutes(text(WORDS_PER_MINUTE + 1))).toBe(2);
  });
});

describe("publishing an article (F-051 CA-1, CA-2)", () => {
  const complete: PostInput = {
    name: all("Lavanda"),
    slug: all("lavanda"),
    excerpt: all("Por qué calma."),
    content: all(text(3)),
    hasImage: true,
    imageAlts: [all("Flores de lavanda")],
  };
  it("needs every language, the excerpt, the content and the image", () => {
    expect(postMissing(complete)).toEqual([]);
    expect(
      postMissing({
        ...complete,
        name: { es: "Lavanda", en: " " },
        excerpt: { ...all("x"), de: null },
        content: { ...all(text(1)), en: null },
        hasImage: false,
        imageAlts: [{ es: "Flores" }],
      }),
    ).toEqual([
      "Falta en inglés: título, contenido, texto alternativo de alguna foto.",
      "Falta en alemán: título, extracto, texto alternativo de alguna foto.",
      "Falta la imagen destacada.",
    ]);
    expect(postMissing({ hasImage: true, imageAlts: [] })).toHaveLength(3);
  });

  it("topics need a name and a slug in every language", () => {
    expect(topicMissing({ name: all("Rituales"), slug: all("rituales") })).toEqual([]);
    expect(topicMissing({ name: { es: "Rituales" }, slug: null })).toEqual([
      "Falta en español: slug.",
      "Falta en inglés: nombre, slug.",
      "Falta en alemán: nombre, slug.",
    ]);
  });

  it("keeps the blog's own route segments out of article slugs", () => {
    expect(isReservedPostSlug("tema")).toBe(true);
    expect(isReservedPostSlug(" page ")).toBe(true);
    expect(isReservedPostSlug("lavanda")).toBe(false);
    expect(isReservedPostSlug(null)).toBe(false);
  });
});
