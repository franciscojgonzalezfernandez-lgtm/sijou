import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, test, visit } from "./fixtures";

/**
 * F-008: the demo catalogue as the shop and the admin show it. Previews load it (DEMO_DATA=on), so
 * there it must exist; production checks it while it exists (until F-072), and locally it runs
 * after `DEMO_DATA=on pnpm demo`.
 */
const PRODUCT = "/es/productos/demo-crema-de-lavanda";
const mustExist = process.env.DEPLOY_ENV === "Preview";
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

/** Shop checks retry: a streamed 404 can answer 200 + noindex on its very first hit. */
const PROPAGATION = { timeout: 30_000, intervals: [1_000, 2_000, 5_000] };

async function expectNotFound(page: Page, path: string) {
  await expect(async () => {
    expect((await page.request.get(path)).status(), path).toBe(404);
  }).toPass(PROPAGATION);
}

const product = (page: Page) => page.locator("#product[data-enhanced]");
const shown = (page: Page) => page.locator("[data-panel]:not([hidden])");

test.describe("F-008 demo catalogue", () => {
  test.beforeEach(async ({ page }) => {
    const status = (await page.request.get(PRODUCT)).status();
    if (mustExist) expect(status, "previews load the demo catalogue").toBe(200);
    test.skip(status !== 200, "no demo catalogue on this deployment");
  });

  test("CA-4, CA-5: stock states and product data in the shop", async ({ page }) => {
    await test.step("plenty of stock, unit price, all details and photos per size", async () => {
      await visit(page, PRODUCT, { ready: product });
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Demo · Crema de lavanda");
      await expect(shown(page).getByText("Disponible")).toBeVisible();
      await expect(page.getByText("Ingredientes (INCI)")).toBeVisible();
      await expect(page.getByText("Certificaciones")).toBeVisible();
      await page.getByRole("radio", { name: /^30 ml/ }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(page).toHaveURL(/\?v=DEMO-LAV-50/);
      const gallery = page.locator("[data-gallery] [data-photo]:not([hidden])");
      await expect(gallery).toHaveCount(1);
      await expect(
        gallery.getByRole("img", { name: "Ilustración de demostración: tarro grande de crema" }),
      ).toBeVisible();
    });

    await test.step("only 3 left", async () => {
      await visit(page, "/es/productos/demo-balsamo-labial", { ready: product });
      await expect(shown(page).getByText("Solo 3 disponibles")).toBeVisible();
    });

    await test.step("sold out, limited edition", async () => {
      await visit(page, "/es/productos/demo-jabon-edicion-limitada", { ready: product });
      await expect(page.getByRole("button", { name: "Agotado" })).toBeDisabled();
      await expect(page.getByText("Vuelve pronto")).toHaveCount(0);
    });

    await test.step("sold out, replenishable", async () => {
      await visit(page, "/es/productos/demo-aceite-corporal", { ready: product });
      await expect(page.getByText("Agotado. Vuelve pronto")).toBeVisible();
    });

    await test.step("several variants, only one with stock", async () => {
      await visit(page, "/es/productos/demo-vela-aromatica?v=DEMO-CANDLE-CEDRO-GRIS", {
        ready: product,
      });
      await expect(page.getByRole("button", { name: "Añadir al carrito" })).toBeEnabled();
      await page.getByRole("radio", { name: /^Cedro/ }).focus();
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByRole("radio", { name: /^Lavanda/ })).toBeChecked();
      await expect(page.getByRole("button", { name: "Agotado" })).toBeDisabled();
    });

    await test.step("a minimal product page has no optional sections", async () => {
      await visit(page, "/es/productos/demo-sal-de-bano", { ready: product });
      await expect(page.getByText("Ingredientes (INCI)")).toHaveCount(0);
    });

    await test.step("F-017: the demo promotion shows its price", async () => {
      const price = shown(page).first();
      await expect(price.locator("s")).toHaveText("18,00 CHF");
      await expect(price).toContainText("14,40 CHF");
      await expect(price).toContainText("−20 %");
    });
  });

  test("CA-3, CA-6: statuses, categories and collections", async ({ page }) => {
    // Draft and hidden products.
    await expectNotFound(page, "/es/productos/demo-mascarilla");
    await expectNotFound(page, "/es/productos/demo-serum");
    const archived = await page.request.get("/en/products/demo-scrub", { maxRedirects: 0 });
    expect(archived.status()).toBe(301);
    // The hidden category comes first; the redirect skips it (F-022 D-4).
    expect(new URL(archived.headers().location ?? "", "https://x").pathname).toBe(
      "/en/demo-care/demo-face",
    );

    await visit(page, "/es/demo-cuidado/demo-rostro/demo-serums");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Demo · Sérums");
    await expectNotFound(page, "/es/demo-oculta");

    await visit(page, "/es/colecciones/demo-favoritos");
    await expect(page.getByText("Demo · Vela aromática")).toBeVisible();
    await expectNotFound(page, "/es/colecciones/demo-temporada");
  });

  test("CA-3: the admin lists every demo product, draft and hidden included", async ({ page }) => {
    test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");
    await adminSession(page);
    await visit(page, "/admin/collections/products?search=Demo&limit=50", {
      ready: (p) => p.getByRole("table"),
    });
    for (const name of ["Demo · Mascarilla (borrador)", "Demo · Sérum (oculto)"]) {
      await expect(page.getByRole("link", { name })).toBeVisible();
    }
  });
});
