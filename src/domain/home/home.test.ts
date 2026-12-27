import { describe, expect, it } from "vitest";

import {
  announcementCacheSeconds,
  announcementProblems,
  announcementVisible,
  MAX_ANNOUNCEMENT_CACHE_SECONDS,
  timedCacheLife,
} from "./announcement";
import { formatHomeMissing, homeReadiness, missingLocales, type ReadinessBlock } from "./blocks";
import {
  nextSlide,
  previousSlide,
  shouldAutoplay,
  SLIDE_INTERVAL_MS,
  SWIPE_THRESHOLD_PX,
  swipeTarget,
} from "./carousel";
import { hasLink, isExternalUrl, isLinkComplete, type LinkTargets, resolveLink } from "./link";

const all = (text: string) => ({ es: `${text} es`, en: `${text} en`, de: `${text} de` });
const alts = new Map([
  [1, all("Foto")],
  [2, { es: "Foto", en: "Photo", de: "" }],
]);
const slide = { image: 1, title: all("Título") };
const hero: ReadinessBlock = { blockType: "hero", slides: [slide] };

describe("homeReadiness (CA-1, CA-2, D-3)", () => {
  it("CA-1: a complete page and an empty one can be published", () => {
    const blocks: ReadinessBlock[] = [
      hero,
      { blockType: "featuredProducts", title: all("Destacados"), products: [4] },
      { blockType: "featuredCollection", collection: 3 },
      { blockType: "textImage", image: 1, title: all("Historia"), text: all("Texto") },
    ];
    expect(homeReadiness(blocks, alts)).toEqual([]);
    expect(homeReadiness([], alts)).toEqual([]);
  });

  it("CA-2: a required text needs es, en and de", () => {
    const blocks: ReadinessBlock[] = [
      { blockType: "hero", slides: [{ image: 1, title: { es: "Hola", en: " " } }] },
    ];
    expect(homeReadiness(blocks, alts)).toEqual([
      { kind: "text", field: "title", locales: ["en", "de"], block: 0, slide: 0 },
    ]);
  });

  it("CA-2: an optional text is all or nothing", () => {
    const text = { es: "Solo en español" };
    expect(homeReadiness([{ blockType: "hero", slides: [{ ...slide, text }] }], alts)).toEqual([
      { kind: "text", field: "text", locales: ["en", "de"], block: 0, slide: 0 },
    ]);
    expect(
      homeReadiness([{ blockType: "hero", slides: [{ ...slide, text: null }] }], alts),
    ).toEqual([]);
  });

  it("CA-2: every photo needs its alternative text in the 3 languages", () => {
    expect(homeReadiness([{ blockType: "hero", slides: [{ ...slide, image: 2 }] }], alts)).toEqual([
      { kind: "text", field: "alt", locales: ["de"], block: 0, slide: 0 },
    ]);
    expect(homeReadiness([{ blockType: "hero", slides: [{ ...slide, image: 9 }] }], alts)).toEqual([
      { kind: "text", field: "alt", locales: ["es", "en", "de"], block: 0, slide: 0 },
    ]);
  });

  it("CA-1: a slide or a text block needs a photo", () => {
    expect(
      homeReadiness(
        [
          { blockType: "hero", slides: [{ title: all("T") }] },
          { blockType: "textImage", title: all("T"), image: null },
        ],
        alts,
      ),
    ).toEqual([
      { kind: "image", block: 0, slide: 0 },
      { kind: "image", block: 1 },
    ]);
  });

  it("D-4: a button needs a target and a label in every language", () => {
    const blocks: ReadinessBlock[] = [
      { blockType: "hero", slides: [{ ...slide, link: { type: "product" } }] },
      {
        blockType: "textImage",
        image: 1,
        title: all("T"),
        link: { type: "page", page: "offers" },
        linkLabel: all("Ver"),
      },
      {
        blockType: "hero",
        slides: [
          { ...slide, link: { type: "url", url: "https://example.com" }, buttonLabel: all("B") },
        ],
      },
    ];
    expect(homeReadiness(blocks, alts)).toEqual([
      { kind: "link", block: 0, slide: 0 },
      { kind: "text", field: "buttonLabel", locales: ["es", "en", "de"], block: 0, slide: 0 },
      { kind: "heroTwice", block: 2 },
    ]);
  });

  it("D-3: one main banner at most, and always first", () => {
    const featured: ReadinessBlock = { blockType: "featuredCollection", collection: 1 };
    expect(homeReadiness([featured, hero], alts)).toEqual([{ kind: "heroNotFirst", block: 1 }]);
    expect(homeReadiness([hero, featured, hero], alts)).toEqual([{ kind: "heroTwice", block: 2 }]);
  });

  it("CA-1: no empty block", () => {
    const blocks: ReadinessBlock[] = [
      { blockType: "hero", slides: [] },
      { blockType: "hero" },
      { blockType: "featuredProducts", title: all("T"), products: [] },
      { blockType: "featuredProducts", title: all("T") },
      { blockType: "featuredCollection", collection: null },
    ];
    expect(homeReadiness(blocks, alts).filter((m) => m.kind === "empty")).toEqual([
      { kind: "empty", block: 0 },
      { kind: "empty", block: 1 },
      { kind: "empty", block: 2 },
      { kind: "empty", block: 3 },
      { kind: "empty", block: 4 },
    ]);
  });

  it("names each problem for the admin, in Spanish", () => {
    const blocks: ReadinessBlock[] = [
      { blockType: "featuredCollection" },
      {
        blockType: "hero",
        slides: [
          {
            image: 2,
            title: { es: "Hola" },
            link: { type: "url", url: "http://x" },
            buttonLabel: all("B"),
          },
        ],
      },
      { blockType: "hero", slides: [] },
      { blockType: "featuredProducts", title: all("T") },
      { blockType: "textImage", title: all("T") },
    ];
    expect(formatHomeMissing(homeReadiness(blocks, alts), blocks)).toEqual([
      "Colección destacada (bloque 1): elige una colección.",
      "Banner principal (bloque 2): el banner principal tiene que ser el primer bloque.",
      "Banner principal (bloque 2) · diapositiva 1: falta el texto alternativo de la foto (se edita en Fotos) en alemán.",
      "Banner principal (bloque 2) · diapositiva 1: falta el título en inglés y alemán.",
      "Banner principal (bloque 2) · diapositiva 1: el enlace no tiene destino (o la URL no empieza por https://).",
      "Banner principal (bloque 3): solo puede haber un banner principal.",
      "Banner principal (bloque 3): añade al menos una diapositiva.",
      "Productos destacados (bloque 4): elige al menos un producto.",
      "Texto con imagen (bloque 5): falta la foto.",
    ]);
    expect(
      formatHomeMissing(
        [{ kind: "text", field: "title", locales: ["es", "en", "de"], block: 7 }],
        [],
      ),
    ).toEqual(["Banner principal (bloque 8): falta el título en español, inglés y alemán."]);
  });

  it("missingLocales treats null and blank as missing", () => {
    expect(missingLocales(null)).toEqual(["es", "en", "de"]);
    expect(missingLocales({ es: "a", en: "  ", de: "c" })).toEqual(["en"]);
  });
});

const targets: LinkTargets = {
  products: new Map([[1, "crema"]]),
  categories: new Map([
    [2, ["rostro", "cremas"]],
    [3, []],
  ]),
  collections: new Map([[4, "favoritos"]]),
};

describe("links (D-4)", () => {
  it("resolves each type in the page's language", () => {
    expect(resolveLink({ type: "product", product: 1 }, targets)).toEqual({
      kind: "product",
      slug: "crema",
    });
    expect(resolveLink({ type: "category", category: 2 }, targets)).toEqual({
      kind: "category",
      path: ["rostro", "cremas"],
    });
    expect(resolveLink({ type: "collection", collection: 4 }, targets)).toEqual({
      kind: "collection",
      slug: "favoritos",
    });
    expect(resolveLink({ type: "page", page: "offers" }, targets)).toEqual({
      kind: "page",
      page: "offers",
    });
    expect(resolveLink({ type: "url", url: "https://sijou.ch/x" }, targets)).toEqual({
      kind: "url",
      url: "https://sijou.ch/x",
    });
  });

  it("edge case: a target no longer visible drops the button", () => {
    expect(resolveLink(null, targets)).toBeNull();
    expect(resolveLink({}, targets)).toBeNull();
    expect(resolveLink({ type: "product", product: 9 }, targets)).toBeNull();
    expect(resolveLink({ type: "product" }, targets)).toBeNull();
    expect(resolveLink({ type: "category", category: 3 }, targets)).toBeNull();
    expect(resolveLink({ type: "category", category: 9 }, targets)).toBeNull();
    expect(resolveLink({ type: "category" }, targets)).toBeNull();
    expect(resolveLink({ type: "collection", collection: 9 }, targets)).toBeNull();
    expect(resolveLink({ type: "collection" }, targets)).toBeNull();
    expect(resolveLink({ type: "page", page: "blog" }, targets)).toBeNull();
    expect(resolveLink({ type: "url", url: "javascript:alert(1)" }, targets)).toBeNull();
  });

  it("only https addresses leave the shop", () => {
    expect(isExternalUrl("https://example.com")).toBe(true);
    expect(isExternalUrl("http://example.com")).toBe(false);
    expect(isExternalUrl("https://")).toBe(false);
    expect(isExternalUrl(null)).toBe(false);
  });

  it("knows a set link and a complete one", () => {
    expect(hasLink(null)).toBe(false);
    expect(hasLink({ type: "page" })).toBe(true);
    expect(isLinkComplete({ type: "product", product: 1 })).toBe(true);
    expect(isLinkComplete({ type: "category", category: 1 })).toBe(true);
    expect(isLinkComplete({ type: "category" })).toBe(false);
    expect(isLinkComplete({ type: "collection", collection: 1 })).toBe(true);
    expect(isLinkComplete({ type: "collection" })).toBe(false);
    expect(isLinkComplete({ type: "page", page: "featured" })).toBe(true);
    expect(isLinkComplete({ type: "url", url: "ftp://x" })).toBe(false);
    expect(isLinkComplete({})).toBe(false);
  });
});

const at = (iso: string) => new Date(iso);

describe("announcement bar (CA-3)", () => {
  const bar = {
    active: true,
    text: all("Envío gratis"),
    startsAt: "2026-12-10T08:00:00.000Z",
    endsAt: "2026-12-10T20:00:00.000Z",
  };

  it("shows while active and inside its dates", () => {
    expect(announcementVisible(bar, at("2026-12-10T07:59:59.999Z"))).toBe(false);
    expect(announcementVisible(bar, at("2026-12-10T08:00:00.000Z"))).toBe(true);
    expect(announcementVisible(bar, at("2026-12-10T19:59:59.999Z"))).toBe(true);
    expect(announcementVisible(bar, at("2026-12-10T20:00:00.000Z"))).toBe(false);
    expect(announcementVisible({ ...bar, active: false }, at("2026-12-10T12:00:00Z"))).toBe(false);
    expect(
      announcementVisible({ active: true, startsAt: null, endsAt: "nonsense" }, new Date()),
    ).toBe(true);
  });

  it("expires on time: the cache lives until the next start or end, an hour at most", () => {
    expect(announcementCacheSeconds(bar, at("2026-12-10T07:59:30.000Z"))).toBe(30);
    expect(announcementCacheSeconds(bar, at("2026-12-10T19:59:59.500Z"))).toBe(1);
    expect(announcementCacheSeconds(bar, at("2026-12-10T12:00:00.000Z"))).toBe(
      MAX_ANNOUNCEMENT_CACHE_SECONDS,
    );
    expect(announcementCacheSeconds(bar, at("2026-12-11T00:00:00.000Z"))).toBe(
      MAX_ANNOUNCEMENT_CACHE_SECONDS,
    );
    expect(announcementCacheSeconds({ ...bar, active: false }, at("2026-12-10T07:59:30Z"))).toBe(
      MAX_ANNOUNCEMENT_CACHE_SECONDS,
    );
  });

  it("CA-3: the cache expires at the change, never within 5 minutes of being made", () => {
    expect(timedCacheLife(3_600)).toEqual({ stale: 3_600, revalidate: 3_600, expire: 3_601 });
    expect(timedCacheLife(299)).toEqual({ stale: 299, revalidate: 299, expire: 300 });
    expect(timedCacheLife(30)).toEqual({ stale: 30, revalidate: 30, expire: 300 });
  });

  it("the cache never goes stale within 30 seconds: Next would answer 500", () => {
    expect(timedCacheLife(29)).toEqual({ stale: 30, revalidate: 29, expire: 300 });
    expect(timedCacheLife(1)).toEqual({ stale: 30, revalidate: 1, expire: 300 });
  });

  it("CA-2: to switch it on, its text in the 3 languages and a complete link", () => {
    expect(announcementProblems(bar)).toEqual([]);
    expect(announcementProblems({ active: false })).toEqual([]);
    expect(
      announcementProblems({
        active: true,
        text: { es: "Hola", en: "x".repeat(121) },
        link: { type: "url", url: "http://x" },
      }),
    ).toEqual([
      "Para activarla, falta el texto en alemán.",
      "El texto en inglés pasa de 120 caracteres.",
      "El enlace no tiene destino (o la URL no empieza por https://).",
    ]);
  });

  it("the end comes after the start", () => {
    expect(announcementProblems({ ...bar, active: false, endsAt: bar.startsAt })).toEqual([
      "La fecha de fin tiene que ser posterior a la de inicio.",
    ]);
  });
});

describe("carousel (CA-6)", () => {
  it("turns round in both directions", () => {
    expect(nextSlide(0, 3)).toBe(1);
    expect(nextSlide(2, 3)).toBe(0);
    expect(previousSlide(0, 3)).toBe(2);
    expect(previousSlide(2, 3)).toBe(1);
    expect(nextSlide(0, 0)).toBe(0);
    expect(previousSlide(0, 0)).toBe(0);
  });

  it("a slide stays 5 s", () => {
    expect(SLIDE_INTERVAL_MS).toBe(5_000);
  });

  it("a swipe to the left shows the next slide, to the right the previous one", () => {
    expect(swipeTarget(0, 3, -120)).toBe(1);
    expect(swipeTarget(2, 3, -SWIPE_THRESHOLD_PX)).toBe(0);
    expect(swipeTarget(0, 3, 120)).toBe(2);
    expect(swipeTarget(1, 3, SWIPE_THRESHOLD_PX - 1)).toBe(1);
    expect(swipeTarget(1, 3, 0)).toBe(1);
  });

  it("WCAG 2.2.2: stops when paused, pointed at, focused or with reduced motion", () => {
    const base = { count: 3, reducedMotion: false, paused: false, hovered: false, focused: false };
    expect(shouldAutoplay(base)).toBe(true);
    expect(shouldAutoplay({ ...base, count: 1 })).toBe(false);
    expect(shouldAutoplay({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldAutoplay({ ...base, paused: true })).toBe(false);
    expect(shouldAutoplay({ ...base, hovered: true })).toBe(false);
    expect(shouldAutoplay({ ...base, focused: true })).toBe(false);
  });
});
