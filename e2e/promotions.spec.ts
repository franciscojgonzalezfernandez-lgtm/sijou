import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  call,
  card,
  createProduct,
  createTaxonomy,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";

// F-017: automatic promotions. Needs the seeded test admin (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

/** The chosen variant's price block (its purchase fieldset is the second panel). */
const shown = (page: Page) => page.locator("[data-panel]:not([hidden])").first();
const product = (page: Page) => page.locator("#product[data-enhanced]");

/** D-3: the page lives until the promotion starts, then the next visits see the new price. */
const UNTIL_IT_STARTS = { timeout: 180_000, intervals: [5_000, 10_000] };

test.describe("F-017 promotions", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1, CA-2, CA-5, D-2: 20 % on a category from the next minute", async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000);
    useToken(await adminSession(page));
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const parent = texts({ es: "Rebajas", en: "Sale", de: "Sale" }, tag);
    const child = texts({ es: "Jabones", en: "Soaps", de: "Seifen" }, tag);
    const soap = texts({ es: "Jabón de oliva", en: "Olive soap", de: "Olivenseife" }, tag);

    const parentId = await createTaxonomy(request, "categories", parent);
    const childId = await createTaxonomy(request, "categories", child, { parent: parentId });
    const media = await uploadPhoto(request, `Foto ${tag}`);
    const created = await createProduct(request, soap, [childId], media, [{ price: 30 }]);
    await api(request, "post", "/api/lots/receive", {
      variant: created.variants[0],
      code: `P-${tag}`,
      quantity: 10,
    });

    const startsAt = new Date(Date.now() + 60_000).toISOString();
    const endsAt = new Date(Date.now() + 3_600_000).toISOString();
    const { doc: promotion } = await api<{ doc: { id: number } }>(
      request,
      "post",
      "/api/promotions",
      {
        name: `20 % ${tag}`,
        type: "percentage",
        value: 20,
        // D-2: on the parent; the product is in its subcategory.
        categories: [parentId],
        startsAt,
        endsAt,
      },
    );

    try {
      const productUrl = `/es/productos/${soap.slug.es}`;
      await test.step("CA-2: before it starts, the normal price", async () => {
        // A new product can take a few seconds to be known everywhere (F-022 D-4).
        await expect(async () => {
          await visit(page, productUrl, { ready: product });
        }).toPass({ timeout: 30_000, intervals: [2_000, 5_000] });
        await expect(shown(page)).toContainText("30,00 CHF");
        await expect(shown(page).locator("s")).toHaveCount(0);
      });

      await test.step("CA-2, CA-5: once started, discounted with the original struck through", async () => {
        await expect(async () => {
          await visit(page, productUrl, { ready: product });
          await expect(shown(page).locator("s")).toHaveText("30,00 CHF");
        }).toPass(UNTIL_IT_STARTS);
        await expect(shown(page)).toContainText("24,00 CHF");
        await expect(shown(page)).toContainText("−20 %");
        await expect(
          shown(page).getByText("Antes 30,00 CHF, ahora 24,00 CHF, 20 % de descuento"),
        ).toBeAttached();
      });

      await test.step("CA-5: the listing card too, in every language", async () => {
        await expect(async () => {
          await visit(page, `/es/${parent.slug.es}`);
          await expect(card(page, parent.name.es, soap.name.es).locator("s")).toHaveText(
            "30,00 CHF",
          );
        }).toPass(UNTIL_IT_STARTS);
        await expect(card(page, parent.name.es, soap.name.es)).toContainText("−20 %");
        await expect(async () => {
          await visit(page, `/de/${parent.slug.de}/${child.slug.de}`);
          await expect(
            card(page, child.name.de, soap.name.de).getByText(
              "Vorher CHF 30.00, jetzt CHF 24.00, 20 % Rabatt",
            ),
          ).toBeAttached();
        }).toPass(UNTIL_IT_STARTS);
      });

      await test.step("CA-1: the panel lists it and refuses an end before the start", async () => {
        await visit(page, `/admin/collections/promotions/${promotion.id}`, {
          ready: (p) => p.getByRole("textbox", { name: /Nombre interno/, disabled: false }),
        });
        await expect(page.getByRole("group", { name: /Categorías/ })).toBeVisible();
        await page.getByLabel(/^Termina/).fill("2020-01-01T00:00");
        await page.getByRole("button", { name: "Guardar", exact: true }).click();
        await expect(
          page.getByText("La fecha de fin debe ser posterior a la de inicio."),
        ).toBeVisible();
      });
    } finally {
      await call(request, "delete", `/api/promotions/${promotion.id}`);
    }
  });
});
