import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  call,
  createProduct,
  createTaxonomy,
  expectInStore,
  richText,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";

// F-015: predefined packs. Needs the seeded test admin (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const product = (page: Page) => page.locator("#product[data-enhanced]");
const shown = (page: Page) => page.locator("[data-panel]:not([hidden])").first();
const contents = (page: Page, name: string) =>
  page.getByRole("region", { name }).getByRole("listitem");

test.describe("F-015 packs", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("HU-1, HU-2, CA-1…CA-6: a pack of 3 components, its stock and its page", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    useToken(await adminSession(page));
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const category = await createTaxonomy(
      request,
      "categories",
      texts({ es: "Rituales", en: "Rituals", de: "Rituale" }, tag),
    );
    const media = await uploadPhoto(request, `Foto ${tag}`);

    // Three components: the pack takes 2 of the first and 1 of each of the others.
    const parts = [
      { t: texts({ es: "Sal", en: "Salt", de: "Salz" }, tag), units: 7 },
      { t: texts({ es: "Bálsamo", en: "Balm", de: "Balsam" }, tag), units: 5 },
      { t: texts({ es: "Vela", en: "Candle", de: "Kerze" }, tag), units: 11 },
    ];
    const made: { variant: number; sku: string; lot: number }[] = [];
    for (const [i, part] of parts.entries()) {
      const created = await createProduct(request, part.t, [category], media, [{ price: 10 + i }]);
      const variant = created.variants[0]!;
      const { lot } = await api<{ lot: { id: number } }>(request, "post", "/api/lots/receive", {
        variant,
        code: `P-${tag}-${i}`,
        quantity: part.units,
      });
      const { sku } = await api<{ sku: string }>(request, "get", `/api/variants/${variant}`);
      made.push({ variant, sku, lot: lot.id });
    }

    const pack = texts({ es: "Ritual", en: "Ritual", de: "Ritual" }, tag);
    let packId = 0;
    await test.step("HU-1, CA-2: the panel builds the pack; a repeated variant becomes one line", async () => {
      await visit(page, "/admin/collections/products/create", {
        ready: (p) => p.getByRole("textbox", { name: /^Nombre/, disabled: false }),
      });
      await page.getByLabel("Tipo", { exact: true }).selectOption("pack");
      // A, B, A again and C: saved as A ×2, B, C.
      const lines = [made[0]!, made[1]!, made[0]!, made[2]!];
      for (const [i, line] of lines.entries()) {
        const variant = page.getByLabel("Variante").nth(i);
        // WebKit can lose the click while the form repaints after the previous line.
        await expect(async () => {
          if (!(await variant.isVisible())) {
            await page.getByRole("button", { name: "Añadir Componente" }).click();
          }
          await expect(variant).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 30_000 });
        await variant.selectOption({ label: line.sku });
      }
      await page.getByRole("textbox", { name: /^Nombre/ }).fill(pack.name.es);
      await page.getByRole("button", { name: "Guardar", exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/collections\/products\/\d+/);
      packId = Number(/products\/(\d+)/.exec(page.url())?.[1]);
      const { components } = await api<{
        components: { variant: number; quantity: number }[];
      }>(request, "get", `/api/products/${packId}?depth=0`);
      expect(components.map((c) => [c.variant, c.quantity])).toEqual([
        [made[0]!.variant, 2],
        [made[1]!.variant, 1],
        [made[2]!.variant, 1],
      ]);
    });

    // CA-1: the same content as any product, then its own price, then published.
    await api(request, "patch", `/api/products/${packId}?locale=es`, {
      slug: pack.slug.es,
      shortDescription: `${pack.name.es}.`,
      description: richText(`${pack.name.es}.`),
      categories: [category],
      gallery: [{ image: media }],
    });
    for (const locale of ["en", "de"] as const) {
      await api(request, "patch", `/api/products/${packId}?locale=${locale}`, {
        name: pack.name[locale],
        slug: pack.slug[locale],
        shortDescription: `${pack.name[locale]}.`,
        description: richText(`${pack.name[locale]}.`),
      });
    }
    const { doc: variant } = await api<{ doc: { id: number } }>(request, "post", "/api/variants", {
      product: packId,
      sku: `PACK-${packId}-${Math.floor(Math.random() * 1e6)}`,
      price: 45,
      active: true,
    });
    await api(request, "patch", `/api/products/${packId}?locale=es`, { status: "published" });

    await test.step("CA-3: a pack has no stock of its own", async () => {
      const refused = await call(request, "post", "/api/lots/receive", {
        variant: variant.id,
        code: `X-${tag}`,
        quantity: 3,
      });
      expect(refused.status()).toBe(400);
      expect(await refused.text()).toContain("Un pack no tiene stock propio");
    });

    const url = `/es/productos/${pack.slug.es}`;
    await test.step("CA-3, CA-5: the page lists what it contains and the units it allows", async () => {
      // 7 ÷ 2 = 3, 5 ÷ 1 = 5, 11 ÷ 1 = 11 → 3.
      await expectInStore(page, url, async () => {
        await expect(shown(page)).toContainText("Solo 3 disponibles");
      });
      await expect(product(page)).toBeAttached();
      const lines = contents(page, "Contiene");
      await expect(lines).toHaveCount(3);
      await expect(lines.first()).toContainText(`2 × ${parts[0]!.t.name.es}`);
      await expect(lines.first().getByRole("link", { name: parts[0]!.t.name.es })).toHaveAttribute(
        "href",
        `/es/productos/${parts[0]!.t.slug.es}`,
      );
      await expect(shown(page)).toContainText("45,00 CHF");
      await expect(page.getByLabel("Cantidad")).toHaveAttribute("max", "3");
    });

    await test.step("CA-5: in every language", async () => {
      await visit(page, `/en/products/${pack.slug.en}`, { ready: product });
      await expect(contents(page, "Contains")).toHaveCount(3);
    });

    await test.step("CA-3: a component's stock change shows on the pack", async () => {
      await api(request, "post", `/api/lots/${made[1]!.lot}/adjust`, {
        delta: -4,
        reason: "breakage",
      });
      await expectInStore(page, url, async () => {
        await expect(shown(page)).toContainText("Solo 1 disponible");
      });
    });

    await test.step("CA-6, CA-7: a switched-off component leaves it sold out, and the panel says so", async () => {
      await api(request, "patch", `/api/variants/${made[2]!.variant}`, { active: false });
      await expectInStore(page, url, async () => {
        // A pack promises no restock: «Agotado», never «Vuelve pronto».
        await expect(shown(page)).toContainText("Agotado");
        await expect(shown(page)).not.toContainText("Vuelve pronto");
      });
      await visit(page, `/admin/collections/products/${packId}`, {
        ready: (p) => p.getByRole("textbox", { name: /^Nombre/, disabled: false }),
      });
      await expect(page.getByText(`Componente no disponible: ${made[2]!.sku}`)).toBeVisible();
    });
  });
});
