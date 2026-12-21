import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  expectInStore,
  grid,
  richText,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";

// F-023: search. Needs the seeded test admin (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

/** A made-up word only this run's products carry, so other data stays out of the results. */
function uniqueWord(): string {
  const letters = "bcdfghjklmnpqrstvwxz";
  return Array.from({ length: 12 }, () => letters[Math.floor(Math.random() * letters.length)]).join(
    "",
  );
}

const results = (page: Page, query: string) => grid(page, `Resultados para «${query}»`);
const names = (page: Page, query: string) =>
  results(page, query).getByRole("heading", { level: 3 });
const searchUrl = (query: string) => `/es/buscar?q=${encodeURIComponent(query)}`;

test.describe("F-023 search", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1…CA-8: fields, typos, relevance, results page, suggestions and published only", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    useToken(await adminSession(page));
    const request = page.request;
    const w = uniqueWord();

    const category = texts({ es: "Rituales", en: "Rituals", de: "Rituale" }, w);
    const lavender = texts(
      { es: "Crema de lavanda", en: "Lavender cream", de: "Lavendelcreme" },
      w,
    );
    const gel = texts({ es: "Gel fresco", en: "Fresh gel", de: "Frisches Gel" }, w);
    const balm = texts({ es: "Bálsamo", en: "Balm", de: "Balsam" }, w);
    const hidden = texts(
      { es: "Crema de lavanda oculta", en: "Hidden lavender cream", de: "Versteckte Creme" },
      w,
    );

    const categoryId = await createTaxonomy(request, "categories", category);
    // Publishing needs a category; this one's name matches none of the queries below.
    const other = await createTaxonomy(
      request,
      "categories",
      texts({ es: "Varios", en: "Misc", de: "Diverses" }, w),
    );
    const media = await uploadPhoto(request, `Foto ${w}`);
    await createProduct(request, lavender, [categoryId], media, [{ price: 24 }]);
    const gelProduct = await createProduct(request, gel, [other], media, [{ price: 12 }]);
    const balmProduct = await createProduct(request, balm, [other], media, [{ price: 18 }]);
    // The long description and INCI of the gel, the short description of the balm (CA-1).
    await api(request, "patch", `/api/products/${gelProduct.id}?locale=es`, {
      description: richText("Una crema ligera con lavanda de Provenza."),
      inci: "Aloe Barbadensis Leaf Juice, Aqua",
    });
    await api(request, "patch", `/api/products/${balmProduct.id}?locale=es`, {
      shortDescription: "Nutritiva para pieles secas.",
    });
    // CA-8: published, then back to draft.
    const draft = await createProduct(request, hidden, [other], media, [{ price: 9 }]);
    await api(request, "patch", `/api/products/${draft.id}?locale=es`, { status: "draft" });

    await test.step("CA-3, CA-4: the name match comes before the description match", async () => {
      const query = `lavanda ${w}`;
      await expectInStore(page, searchUrl(query), async () => {
        await expect(names(page, query)).toHaveText([lavender.name.es, gel.name.es]);
      });
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(page.getByText("2 productos")).toBeVisible();
      // CA-8: the draft with the same words is not there.
      await expect(page.getByText(hidden.name.es)).toHaveCount(0);
    });

    await test.step("CA-1: by INCI, long and short description and category", async () => {
      for (const [query, expected] of [
        [`aloe ${w}`, [gel.name.es]],
        [`provenza ${w}`, [gel.name.es]],
        [`nutritiva ${w}`, [balm.name.es]],
        [`rituales ${w}`, [lavender.name.es]],
      ] as const) {
        await expectInStore(page, searchUrl(query), async () => {
          await expect(names(page, query)).toHaveText([...expected]);
        });
      }
    });

    await test.step("CA-2: accents, case and typos find the same products", async () => {
      const expected = [lavender.name.es, gel.name.es];
      for (const query of [`crema ${w}`, `créma ${w}`, `CRMA ${w}`]) {
        await visit(page, searchUrl(query));
        await expect(names(page, query)).toHaveText(expected);
      }
    });

    await test.step("CA-4: translated URL and the listing card in every language", async () => {
      await visit(page, `/en/search?q=${encodeURIComponent(`lavendr ${w}`)}`);
      await expect(
        grid(page, `Results for “lavendr ${w}”`).getByRole("link", { name: lavender.name.en }),
      ).toBeVisible();
      await visit(page, `/de/suche?q=${encodeURIComponent(`lavendelcreme ${w}`)}`);
      const card = grid(page, `Ergebnisse für «lavendelcreme ${w}»`).getByRole("listitem");
      await expect(card).toHaveCount(1);
      await expect(card.getByRole("link", { name: lavender.name.de })).toHaveAttribute(
        "href",
        `/de/produkte/${lavender.slug.de}`,
      );
      await expect(card.getByText("CHF 24.00", { exact: true })).toBeVisible();
      // The results are in the server's HTML (constitution III).
      const html = await (await request.get(searchUrl(`lavanda ${w}`))).text();
      expect(html).toContain(lavender.name.es);
    });

    await test.step("CA-6: no results: a message and the categories", async () => {
      const query = `qqqqzz ${w}`;
      await visit(page, searchUrl(query));
      await expect(page.getByText(`No hemos encontrado productos para «${query}»`)).toBeVisible();
      await expect(page.getByRole("main").getByRole("link").first()).toBeVisible();
    });

    await test.step("edge case: one character is not searched", async () => {
      await visit(page, searchUrl("a"));
      await expect(page.getByText("Escribe al menos 2 letras para buscar.")).toBeVisible();
    });

    await test.step("CA-5: suggestions as an accessible combobox", async () => {
      await visit(page, "/es/buscar");
      const box = page.getByRole("main").getByRole("combobox", { name: "Buscar en la tienda" });
      const list = page.getByRole("listbox", { name: "Sugerencias" });
      await box.fill(`lavnda ${w}`);
      await expect(list.getByRole("option")).toHaveText([lavender.name.es, gel.name.es]);
      await expect(box).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator("[aria-live]").filter({ hasText: "2 sugerencias" })).toHaveCount(1);
      await expectAccessible(page);

      await box.press("ArrowDown");
      await expect(list.getByRole("option", { name: lavender.name.es })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await box.press("ArrowDown");
      await box.press("ArrowDown");
      // It wraps around to the first one.
      await expect(list.getByRole("option", { name: lavender.name.es })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await box.press("Escape");
      await expect(list).toBeHidden();
      await expect(box).toHaveAttribute("aria-expanded", "false");

      // Enter without a chosen suggestion runs the full search.
      await box.press("Enter");
      await expect(page).toHaveURL(/\/es\/buscar\?q=lavnda/);
      await expect(names(page, `lavnda ${w}`)).toHaveText([lavender.name.es, gel.name.es]);

      // Enter on a suggestion opens the product.
      const again = page.getByRole("main").getByRole("combobox", { name: "Buscar en la tienda" });
      await again.fill(`lavanda ${w}`);
      await expect(list.getByRole("option").first()).toHaveText(lavender.name.es);
      await again.press("ArrowDown");
      await again.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/es/productos/${lavender.slug.es}$`));
    });

    await test.step("CA-5: text typed before the field hydrates gets suggestions too", async () => {
      await visit(page, "/es/buscar");
      // Hold the script of the field itself, so the page and its streamed parts are there but the
      // field is typed into before React hydrates it, as on a slow phone (and WebKit in CI).
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/_next/static/chunks/**", async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        if (body.includes("/api/search/suggest")) await held;
        await route.fulfill({ response, body });
      });
      const box = page.getByRole("main").getByRole("combobox", { name: "Buscar en la tienda" });
      await box.fill(`gel ${w}`);
      await box.press("Enter");
      await page.waitForURL(/\/es\/buscar\?q=gel/, { waitUntil: "commit" });
      // The streamed field, filled in with the query, has replaced the shell's empty one.
      await expect(box).toHaveValue(`gel ${w}`);
      await box.fill(`lavanda ${w}`);
      release();
      await page.waitForLoadState("load");
      await page.unroute("**/_next/static/chunks/**");
      await expect(
        page.getByRole("listbox", { name: "Sugerencias" }).getByRole("option").first(),
      ).toHaveText(lavender.name.es);
    });

    await test.step("CA-7: suggestions answer in under 300 ms (p95)", async () => {
      const url = `/api/search/suggest?locale=es&q=${encodeURIComponent(`lav ${w}`)}`;
      await request.get(url); // Warm: the first call builds the index.
      const times: number[] = [];
      for (let i = 0; i < 20; i++) {
        const start = Date.now();
        const response = await request.get(url);
        times.push(Date.now() - start);
        expect(response.ok()).toBe(true);
        expect(((await response.json()) as { products: unknown[] }).products).toHaveLength(2);
      }
      times.sort((a, b) => a - b);
      expect(times[Math.ceil(times.length * 0.95) - 1]).toBeLessThan(300);
      expect((await request.get("/api/search/suggest?locale=xx&q=lav")).status()).toBe(400);
    });
  });
});
