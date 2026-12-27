import type { APIRequestContext, Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  expectInStore,
  PROPAGATION,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";
import { richResultProblems } from "./rich-results";

// F-025: technical SEO. The data-backed checks need the seeded test admin (previews and local).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const word = () => `seo${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

type Thing = Record<string, unknown> & { "@type": string };

/** Every JSON-LD object of the page, flattened. */
async function jsonLd(page: Page): Promise<Thing[]> {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  return blocks.flatMap((text) => {
    const data = JSON.parse(text) as Thing | Thing[];
    return Array.isArray(data) ? data : [data];
  });
}

const meta = (page: Page, selector: string) =>
  page.locator(selector).first().getAttribute("content");

async function expectMovedTo(
  request: APIRequestContext,
  from: string,
  to: string,
  timeout = PROPAGATION.timeout,
) {
  await expect(async () => {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    const location = new URL(response.headers().location ?? "", "http://x");
    expect(decodeURIComponent(location.pathname) + location.search).toBe(to);
  }).toPass({ ...PROPAGATION, timeout });
}

test.describe("F-025 technical SEO", () => {
  test("CA-5, CA-9: robots.txt and noindex keep every environment out until launch", async ({
    request,
  }) => {
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toMatch(/User-Agent: \*\s+Disallow: \/\s/);
    const home = await request.get("/es");
    expect(home.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  });

  test("CA-6: the home page describes the shop and its search box", async ({ page }) => {
    await visit(page, "/es");
    const things = await jsonLd(page);
    expect(things.find((t) => t["@type"] === "Organization")).toMatchObject({ name: "Sijôu" });
    const site = things.find((t) => t["@type"] === "WebSite");
    expect(JSON.stringify(site)).toContain("/es/buscar?q={search_term_string}");
    expect(await meta(page, 'meta[property="og:image"]')).toContain("/opengraph-image");
  });

  // F-071: the seeded product, article and questions (scripts/seed-data.ts), in every language.
  test("F-071 CA-7: the structured data has everything Google requires", async ({ page }) => {
    test.skip(process.env.DEPLOY_ENV === "Production", "needs the sample content");
    for (const [type, urls] of Object.entries({
      Product: [
        "/es/productos/crema-facial-de-lavanda",
        "/en/products/lavender-face-cream",
        "/de/produkte/lavendel-gesichtscreme",
      ],
      Article: [
        "/es/blog/muestra-aplicar-crema",
        "/en/blog/sample-apply-cream",
        "/de/blog/muster-creme-auftragen",
      ],
      FAQPage: [
        "/es/paginas/muestra-preguntas",
        "/en/pages/sample-questions",
        "/de/seiten/muster-fragen",
      ],
    })) {
      for (const url of urls) {
        await visit(page, url);
        const things = await jsonLd(page);
        expect(
          things.map((thing) => thing["@type"]),
          url,
        ).toContain(type);
        expect(things.flatMap(richResultProblems), url).toEqual([]);
      }
    }
  });

  test.describe("with catalogue data", () => {
    test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

    test("CA-1…CA-4, CA-6…CA-8: product and category pages, sitemaps and old slugs", async ({
      page,
    }) => {
      test.setTimeout(240_000);
      useToken(await adminSession(page));
      const request = page.request;
      const w = word();

      const category = texts({ es: "Rostro", en: "Face", de: "Gesicht" }, w);
      const product = texts(
        {
          es: "Crema facial nutritiva de lavanda y rosa mosqueta para la noche",
          en: "Nourishing lavender and rosehip night face cream",
          de: "Nährende Nachtcreme mit Lavendel und Hagebutte",
        },
        w,
      );
      const categoryId = await createTaxonomy(request, "categories", category);
      const media = await uploadPhoto(request, `Foto ${w}`);
      const { id } = await createProduct(request, product, [categoryId], media, [{ price: 24 }]);
      const productUrl = `/es/productos/${product.slug.es}`;

      await test.step("CA-1: «name · Sijôu» in 60 characters, the short description", async () => {
        await expectInStore(page, productUrl, async () => {
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(product.name.es);
        });
        const title = await page.title();
        expect(title.length).toBeLessThanOrEqual(60);
        expect(title).toMatch(/^Crema facial nutritiva .*… · Sijôu$/);
        expect(await meta(page, 'meta[name="description"]')).toBe(`${product.name.es}.`);
      });

      await test.step("CA-2, CA-3: canonical without parameters and hreflang", async () => {
        await visit(page, `${productUrl}?v=x`);
        expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(
          new RegExp(`${productUrl}$`),
        );
        for (const lang of ["es", "en", "de", "x-default"]) {
          await expect(page.locator(`link[rel="alternate"][hreflang="${lang}"]`)).toHaveCount(1);
        }
      });

      await test.step("CA-6: Product with its Offer in CHF, and the breadcrumbs", async () => {
        const things = await jsonLd(page);
        const item = things.find((t) => t["@type"] === "Product");
        expect(item).toMatchObject({ name: product.name.es, brand: { name: "Sijôu" } });
        expect((item?.offers as Thing[])[0]).toMatchObject({
          price: "24.00",
          priceCurrency: "CHF",
          availability: "https://schema.org/OutOfStock",
        });
        const crumbs = things.find((t) => t["@type"] === "BreadcrumbList");
        expect((crumbs?.itemListElement as Thing[]).map((i) => i.name)).toEqual([
          "Inicio",
          category.name.es,
          product.name.es,
        ]);
      });

      await test.step("CA-7: the photo cropped to 1200×630 for sharing", async () => {
        expect(await meta(page, 'meta[property="og:image:width"]')).toBe("1200");
        expect(await meta(page, 'meta[property="og:image:height"]')).toBe("630");
        expect(await meta(page, 'meta[name="twitter:card"]')).toBe("summary_large_image");
      });

      await test.step("CA-1: the title written in the admin wins", async () => {
        await api(request, "patch", `/api/products/${id}?locale=es`, {
          seo: { title: `Crema de noche ${w}` },
        });
        await expectInStore(page, productUrl, async () => {
          await expect(page).toHaveTitle(`Crema de noche ${w}`);
        });
      });

      await test.step("CA-4: the language sitemaps list the pages with their alternates", async () => {
        await expect(async () => {
          const xml = await (await request.get("/sitemaps/es.xml")).text();
          expect(xml).toContain(`/es/productos/${product.slug.es}</loc>`);
          expect(xml).toContain(`hreflang="de" href="`);
          expect(xml).toContain(`/de/produkte/${product.slug.de}"`);
          expect(xml).toContain(`/es/${category.slug.es}</loc>`);
        }).toPass(PROPAGATION);
        const index = await (await request.get("/sitemap.xml")).text();
        for (const locale of ["es", "en", "de"]) {
          expect(index).toContain(`/sitemaps/${locale}.xml</loc>`);
        }
      });

      await test.step("CA-8: a changed slug moves the old URLs in one hop", async () => {
        await api(request, "patch", `/api/products/${id}?locale=es`, {
          slug: `${product.slug.es}-nueva`,
        });
        await api(request, "patch", `/api/categories/${categoryId}?locale=es`, {
          slug: `${category.slug.es}-nuevo`,
        });
        await api(request, "patch", `/api/products/${id}?locale=es`, {
          slug: `${product.slug.es}-otra`,
        });
        await expectMovedTo(
          request,
          `${productUrl}?v=1`,
          `/es/productos/${product.slug.es}-otra?v=1`,
        );
        await expectMovedTo(
          request,
          `/es/productos/${product.slug.es}-nueva`,
          `/es/productos/${product.slug.es}-otra`,
        );
        await expectMovedTo(
          request,
          `/es/${category.slug.es}`,
          `/es/${category.slug.es}-nuevo`,
          // The proxy keeps the category tree for a minute (F-020 D-5).
          90_000,
        );
      });
    });
  });
});
