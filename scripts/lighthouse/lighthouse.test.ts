import { describe, expect, it } from "vitest";

import { contentPaths } from "./sitemap-paths";
import { summaryTable, type Report } from "./summary";

const sitemap = (...paths: string[]) =>
  `<urlset>${paths.map((path) => `<url><loc>https://shop.test${path}</loc></url>`).join("")}</urlset>`;

describe("F-071 CA-1: content pages from the sitemap", () => {
  it("takes the blog, one article and one content page, not the topics", () => {
    expect(
      contentPaths(
        sitemap(
          "/de",
          "/de/produkte/creme",
          "/de/seiten/ueber-uns",
          "/de/seiten/fragen",
          "/de/blog",
          "/de/blog/thema/anwendung",
          "/de/blog/creme-auftragen",
          "/de/blog/zweiter",
        ),
      ),
    ).toEqual(["/de/blog", "/de/blog/creme-auftragen", "/de/seiten/ueber-uns"]);
  });

  it("finds nothing in a shop without content", () => {
    expect(contentPaths(sitemap("/es", "/es/productos"))).toEqual([]);
  });
});

function report(url: string, performance: number | null, lcp = 1500, script = 224_864): Report {
  return {
    requestedUrl: url,
    categories: {
      performance: { score: performance },
      accessibility: { score: 1 },
      "best-practices": { score: 1 },
      seo: { score: 0.92 },
    },
    audits: {
      "largest-contentful-paint": { numericValue: lcp },
      "resource-summary": {
        details: {
          items: [
            { resourceType: "total", transferSize: 900_000 },
            { resourceType: "script", transferSize: script },
          ],
        },
      },
    },
  };
}

describe("F-071 CA-1: the table of scores", () => {
  it("shows the median of each page's runs and links its report", () => {
    const home = "https://shop.test/es";
    const search = "https://shop.test/es/buscar?q=lavanda";
    expect(
      summaryTable(
        [
          report(search, 0.99),
          report(home, 0.8, 3000),
          report(home, 0.91),
          report(home, 0.95, 900),
        ],
        { [home]: "https://reports.test/1" },
      ),
    ).toBe(
      [
        "| Page | Perf | A11y | BP | SEO | LCP | JS |",
        "|---|---:|---:|---:|---:|---:|---:|",
        "| [`/es`](https://reports.test/1) | 91 | 100 | 100 | 92 | 1.5 s | 225 kB |",
        "| `/es/buscar?q=lavanda` | 99 | 100 | 100 | 92 | 1.5 s | 225 kB |",
        "",
      ].join("\n"),
    );
  });

  it("counts a category Lighthouse could not score as 0, and is empty without results", () => {
    expect(summaryTable([report("https://shop.test/en", null)], {})).toContain(
      "| `/en` | 0 | 100 |",
    );
    expect(summaryTable([], {})).toBe("");
  });
});
