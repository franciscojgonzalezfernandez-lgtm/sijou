import { describe, expect, it } from "vitest";

import { isIndexable, latest, robotsRules, sitemapIndexXml, urlsetXml } from "./sitemap";

describe("urlsetXml", () => {
  it("CA-4: urls with lastmod and hreflang alternates, escaped", () => {
    const xml = urlsetXml([
      {
        loc: "https://x.test/es/productos/a&b",
        lastmod: "2026-12-01T10:00:00.000Z",
        alternates: { en: "https://x.test/en/products/a", "x-default": "https://x.test/en/x" },
      },
      { loc: "https://x.test/es" },
    ]);
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain(
      "<url><loc>https://x.test/es/productos/a&amp;b</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod>",
    );
    expect(xml).toContain(
      '<xhtml:link rel="alternate" hreflang="en" href="https://x.test/en/products/a"/>',
    );
    expect(xml).toContain('hreflang="x-default"');
    expect(xml).toContain("<url><loc>https://x.test/es</loc></url>");
  });

  it("escapes every XML special character", () => {
    expect(urlsetXml([{ loc: `https://x.test/<"'>` }])).toContain(
      "https://x.test/&lt;&quot;&apos;&gt;",
    );
  });
});

describe("sitemapIndexXml", () => {
  it("CA-4: one entry per language sitemap", () => {
    const xml = sitemapIndexXml([
      { loc: "https://x.test/sitemaps/es.xml", lastmod: "2026-12-01T10:00:00Z" },
      { loc: "https://x.test/sitemaps/de.xml", lastmod: null },
    ]);
    expect(xml).toContain("<sitemapindex");
    expect(xml).toContain(
      "<sitemap><loc>https://x.test/sitemaps/es.xml</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod></sitemap>",
    );
    expect(xml).toContain("<sitemap><loc>https://x.test/sitemaps/de.xml</loc></sitemap>");
  });
});

describe("latest", () => {
  it("is the most recent date, or null", () => {
    expect(latest([null, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z", undefined])).toBe(
      "2026-12-01T00:00:00Z",
    );
    expect(latest(["2026-12-01T00:00:00Z", "2026-11-01T00:00:00Z"])).toBe("2026-12-01T00:00:00Z");
    expect(latest([])).toBeNull();
  });
});

describe("isIndexable", () => {
  it("CA-9, D-4: only production with SITE_INDEXABLE=on", () => {
    expect(isIndexable({ VERCEL_ENV: "production", SITE_INDEXABLE: "on" })).toBe(true);
    expect(isIndexable({ VERCEL_ENV: "production" })).toBe(false);
    expect(isIndexable({ VERCEL_ENV: "preview", SITE_INDEXABLE: "on" })).toBe(false);
    expect(isIndexable({})).toBe(false);
  });
});

describe("robotsRules", () => {
  it("CA-5: blocks the private paths and links the sitemap index", () => {
    expect(robotsRules(true, "https://x.test", ["/admin", "/es/carrito"])).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/es/carrito"] },
      sitemap: "https://x.test/sitemap.xml",
    });
  });

  it("CA-9: a closed site blocks everything", () => {
    expect(robotsRules(false, "https://x.test", ["/admin"])).toEqual({
      rules: { userAgent: "*", disallow: ["/"] },
    });
  });
});
