import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  PROPAGATION,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

// F-030: the guest cart. Makes its own products, so it needs the seeded test admin (previews and
// local only, like the other catalogue specs).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const hasStripe = Boolean(
  process.env.STRIPE_SECRET_KEY &&
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
  process.env.STRIPE_WEBHOOK_SECRET &&
  process.env.PAYMENTS === "on",
);

const cartLink = (page: Page, count: number) =>
  page
    .getByRole("banner")
    .getByRole("link", { name: `Carrito, ${count} ${count === 1 ? "artículo" : "artículos"}` });
const productStatus = (page: Page) => page.locator("#product").getByRole("status");
const cartStatus = (page: Page) => page.locator("#cart").getByRole("status");
const line = (page: Page, name: string) =>
  page.locator("[data-line]").filter({ has: page.getByRole("heading", { name }) });
const total = (page: Page) => page.locator("[data-total]");
const inCart = { ready: (p: Page) => p.locator("#cart") };

async function addFromPage(page: Page, slug: string, name: string, quantity: number) {
  await expect(async () => {
    await visit(page, `/es/productos/${slug}`, {
      ready: (p) => p.locator("#product[data-enhanced]"),
    });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  }).toPass(PROPAGATION);
  await page.getByRole("spinbutton", { name: "Cantidad" }).fill(String(quantity));
  await page.getByRole("button", { name: "Añadir al carrito" }).click();
  await expect(productStatus(page)).toHaveText("Añadido al carrito.");
  // Setting the cookie refreshes the page (Next.js); its streamed <title> comes back with it.
  await expect(page).toHaveTitle(new RegExp(name));
}

interface Rules {
  zones?: {
    name: string;
    countries: string[];
    rate: number;
    freeShippingThreshold?: number | null;
  }[];
  freeShippingThreshold?: number | null;
  blockedCountries?: string[];
}

test.describe("F-030 cart", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-2…CA-10: add, change, remove, ship to a country, packaging, unavailable lines", async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(240_000);
    const token = await adminSession(page);
    useToken(token);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const category = texts({ es: "Carrito", en: "Cart", de: "Korb" }, tag);
    const cream = texts({ es: "Crema", en: "Cream", de: "Creme" }, tag);
    const soap = texts({ es: "Jabón", en: "Soap", de: "Seife" }, tag);
    const oil = texts({ es: "Aceite", en: "Oil", de: "Öl" }, tag);

    const categoryId = await createTaxonomy(request, "categories", category);
    const media = await uploadPhoto(request, `Foto ${tag}`);
    const made = {
      cream: await createProduct(request, cream, [categoryId], media, [{ price: 24.9 }]),
      soap: await createProduct(request, soap, [categoryId], media, [{ price: 12 }]),
      oil: await createProduct(request, oil, [categoryId], media, [{ price: 18 }]),
    };
    for (const [key, product] of Object.entries(made)) {
      await api(request, "post", "/api/lots/receive", {
        variant: product.variants[0],
        code: `C-${key}-${tag}`,
        quantity: 5,
      });
    }

    await test.step("CA-10: «Añadir al carrito» saves the line, says so and updates the count", async () => {
      await addFromPage(page, cream.slug.es, cream.name.es, 2);
      await expect(cartLink(page, 2)).toBeVisible();
      await addFromPage(page, soap.slug.es, soap.name.es, 1);
      await addFromPage(page, oil.slug.es, oil.name.es, 1);
      await expect(cartLink(page, 4)).toBeVisible();
      await expectAccessible(page);
    });

    await test.step("CA-3: the stock counts what is already in the cart", async () => {
      await page.getByRole("spinbutton", { name: "Cantidad" }).fill("5");
      await page.getByRole("button", { name: "Añadir al carrito" }).click();
      await expect(productStatus(page)).toHaveText("Solo puedes añadir 4 unidades más.");
    });

    await test.step("CA-2, CA-5: each line with its photo, price, quantity and subtotal", async () => {
      await visit(page, "/es/carrito", inCart);
      await expect(page.locator("[data-line]")).toHaveCount(3);
      const creamLine = line(page, cream.name.es);
      await expect(creamLine.getByRole("img", { name: `Foto ${tag}` })).toBeVisible();
      await expect(creamLine.getByRole("link", { name: cream.name.es })).toBeVisible();
      await expect(creamLine.getByRole("spinbutton")).toHaveValue("2");
      await expect(creamLine).toContainText("Subtotal: 49,80 CHF");
      await expect(page.getByRole("region", { name: "Resumen" })).toContainText("79,80 CHF");
      // F-032: «Pagar» only works where Stripe is configured (see checkout.spec.ts).
      const pay = page.getByRole("button", { name: "Pagar" });
      await (hasStripe ? expect(pay).toBeEnabled() : expect(pay).toBeDisabled());
    });

    await test.step("CA-2, CA-9: change a quantity and remove a line with the keyboard", async () => {
      const quantity = page.getByRole("spinbutton", { name: `Cantidad de ${cream.name.es}` });
      await quantity.fill("3");
      await quantity.press("Enter");
      await expect(cartStatus(page)).toHaveText(`Cantidad actualizada: ${cream.name.es}, 3.`);
      await expect(line(page, cream.name.es)).toContainText("Subtotal: 74,70 CHF");
      await expect(cartLink(page, 5)).toBeVisible();

      const remove = page.getByRole("button", { name: `Eliminar ${oil.name.es} del carrito` });
      await remove.focus();
      await page.keyboard.press("Enter");
      await expect(cartStatus(page)).toHaveText(`${oil.name.es} se ha quitado del carrito.`);
      await expect(page.locator("[data-line]")).toHaveCount(2);
      // The focus goes to the line before (the last one was removed), never lost to the body.
      await expect(
        page.getByRole("spinbutton", { name: `Cantidad de ${soap.name.es}` }),
      ).toBeFocused();
      await expect(cartLink(page, 4)).toBeVisible();
      await expect(total(page)).not.toBeEmpty();
      await expectAccessible(page);
    });

    // The shipping rules are shared by every device project and by shipping.spec.ts.
    await withLock("shipping", async () => {
      const auth = { Authorization: `JWT ${token}` };
      const original = (await (
        await request.get("/api/globals/shipping?depth=0", { headers: auth })
      ).json()) as Rules;
      const setRules = async (data: Rules) => {
        const response = await request.post("/api/globals/shipping", { headers: auth, data });
        expect(response.ok(), await response.text()).toBe(true);
      };
      try {
        await setRules({
          zones: [
            { name: "Suiza", countries: ["CH"], rate: 8.5 },
            { name: "Europa", countries: ["DE"], rate: 19, freeShippingThreshold: 150 },
          ],
          freeShippingThreshold: 80,
          blockedCountries: [],
        });

        await test.step("CA-4: the shipping country changes the cost and what is left to free shipping", async () => {
          const shipping = page.getByRole("region", { name: "Envío" });
          await expect(async () => {
            await visit(page, "/es/carrito", inCart);
            await expect(shipping.getByRole("combobox", { name: "País de envío" })).toHaveValue(
              "CH",
            );
            // 74,70 + 12,00 = 86,70: free in Switzerland (80), not in Germany (150).
            await expect(shipping).toContainText("Envío a Suiza: gratis");
          }).toPass(PROPAGATION);
          await shipping.getByRole("combobox", { name: "País de envío" }).selectOption("DE");
          await shipping.getByRole("button", { name: "Calcular el envío" }).click();
          await expect(cartStatus(page)).toHaveText("Envío a Alemania.");
          await expect(shipping).toContainText("Envío a Alemania: 19,00 CHF");
          await expect(shipping).toContainText("Te faltan 63,30 CHF para el envío gratis.");
          await expect(total(page)).toHaveText("105,70 CHF");
          await expectAccessible(page);

          await shipping.getByRole("combobox", { name: "País de envío" }).selectOption("CH");
          await shipping.getByRole("button", { name: "Calcular el envío" }).click();
          await expect(shipping).toContainText("Envío a Suiza: gratis");
          await expect(total(page)).toHaveText("86,70 CHF");
        });
      } finally {
        if (original.zones?.length)
          await setRules({
            zones: original.zones,
            freeShippingThreshold: original.freeShippingThreshold ?? null,
            blockedCountries: original.blockedCountries ?? [],
          });
      }
    });

    await test.step("F-016 CA-2, CA-3: a packaging option shows in the summary", async () => {
      const options = page.getByRole("radio");
      // The demo catalogue offers packaging; a database without any shows no section.
      if ((await options.count()) < 2) return;
      const option = options.nth(1);
      const text = await option.locator("xpath=..").innerText();
      const label = text.slice(0, text.lastIndexOf(" · "));
      await option.check();
      await page.getByRole("button", { name: "Guardar el packaging" }).click();
      await expect(cartStatus(page)).toHaveText(`Packaging: ${label}.`);
      await expect(page.getByRole("region", { name: "Resumen" })).toContainText("Packaging");
      await page.getByRole("radio", { name: "Sin packaging" }).check();
      await page.getByRole("button", { name: "Guardar el packaging" }).click();
      await expect(cartStatus(page)).toHaveText("Sin packaging.");
    });

    await test.step("CA-6: an unpublished product is marked and leaves the total", async () => {
      await api(request, "patch", `/api/products/${made.soap.id}?locale=es`, { status: "hidden" });
      await visit(page, "/es/carrito", inCart);
      await expect(line(page, soap.name.es)).toContainText(
        "Ya no está disponible. No cuenta para el total.",
      );
      await expect(line(page, soap.name.es).getByRole("link")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Resumen" })).toContainText(
        /Subtotal\s*74,70\sCHF/,
      );
    });

    await test.step("CA-8: the guest cart lives 30 days, out of the page's reach", async () => {
      const cookie = (await context.cookies()).find((c) => c.name === "cart");
      expect(cookie?.httpOnly).toBe(true);
      const days = ((cookie?.expires ?? 0) - Date.now() / 1000) / 86_400;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);
    });
  });

  test("D-3: without JavaScript, adding and updating work with page loads", async ({
    browser,
    baseURL,
  }, testInfo) => {
    test.setTimeout(180_000);
    const page = await (
      await browser.newContext({ ...testInfo.project.use, baseURL, javaScriptEnabled: false })
    ).newPage();
    const admin = await browser.newPage();
    useToken(await adminSession(admin));
    const request = admin.request;
    const tag = `${testInfo.project.name}-nojs-${Date.now()}`;
    const category = texts({ es: "Sin JS", en: "No JS", de: "Ohne JS" }, tag);
    const balm = texts({ es: "Bálsamo", en: "Balm", de: "Balsam" }, tag);
    const categoryId = await createTaxonomy(request, "categories", category);
    const media = await uploadPhoto(request, `Foto ${tag}`);
    const product = await createProduct(request, balm, [categoryId], media, [{ price: 15 }]);
    await api(request, "post", "/api/lots/receive", {
      variant: product.variants[0],
      code: `N-${tag}`,
      quantity: 4,
    });

    // Without JavaScript axe cannot run in the page: `visit` audits the same pages in the test above.
    await expect(async () => {
      // eslint-disable-next-line no-restricted-syntax
      await page.goto(`/es/productos/${balm.slug.es}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(balm.name.es);
    }).toPass(PROPAGATION);
    await page.getByRole("button", { name: "Añadir al carrito" }).click();
    await expect(page).toHaveURL(/\/es\/carrito$/);
    await expect(line(page, balm.name.es)).toContainText("Subtotal: 15,00 CHF");

    await page.getByRole("spinbutton", { name: `Cantidad de ${balm.name.es}` }).fill("2");
    await page.getByRole("button", { name: "Actualizar" }).click();
    await expect(line(page, balm.name.es)).toContainText("Subtotal: 30,00 CHF");
    await page.context().close();
    await admin.close();
  });
});
