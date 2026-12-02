import { adminSession } from "./admin-session";
import { api, call, expectNotFound, texts, uploadPhoto, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";

// F-016: packaging options in the panel. Needs the seeded test admin (previews and local only).
// Choosing one in the cart, the Stripe line and the order come with F-030, F-032, F-033 and F-040
// (plan D-1).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const nameField = { name: /^Nombre/, disabled: false } as const;

test.describe("F-016 packaging", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("HU-1, CA-1, CA-5: a gift box with its photo, price and own stock", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const box = texts({ es: "Caja de regalo", en: "Gift box", de: "Geschenkbox" }, tag);

    let id = 0;
    await test.step("CA-1: the panel asks only what a packaging option needs", async () => {
      await visit(page, "/admin/collections/products/create", {
        ready: (p) => p.getByRole("textbox", nameField),
      });
      await page.getByLabel("Tipo", { exact: true }).selectOption("packaging");
      await expect(page.getByText("Descripción larga")).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Categorías" })).toHaveCount(0);
      await expect(page.getByLabel("Tipo de reposición")).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: /^Slug/ })).toHaveCount(0);
      await page.getByRole("textbox", { name: /^Nombre/ }).fill(box.name.es);
      await page.getByRole("button", { name: "Guardar", exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/collections\/products\/\d+/);
      id = Number(/products\/(\d+)/.exec(page.url())?.[1]);
    });

    await test.step("CA-1: it cannot be offered without its texts and photo", async () => {
      const refused = await call(request, "patch", `/api/products/${id}?locale=es`, {
        status: "published",
      });
      expect(refused.status()).toBe(400);
      expect(await refused.text()).toContain("No se puede publicar");
    });

    // CA-1: name, description and a photo with its alternative text in 3 languages; price 0.
    const media = await uploadPhoto(request, `Caja ${tag}`);
    for (const locale of ["es", "en", "de"] as const) {
      await api(request, "patch", `/api/products/${id}?locale=${locale}`, {
        name: box.name[locale],
        // Not shown in the panel; set here only to prove the URL leads nowhere.
        slug: box.slug[locale],
        shortDescription: `${box.name[locale]}.`,
        ...(locale === "es" && { gallery: [{ image: media }] }),
      });
    }
    const { doc: variant } = await api<{ doc: { id: number; sku: string } }>(
      request,
      "post",
      "/api/variants",
      { product: id, sku: `PK-${id}-${Math.floor(Math.random() * 1e6)}`, price: 0, active: true },
    );

    await test.step("CA-1: free and complete, it is published (offered)", async () => {
      await api(request, "patch", `/api/products/${id}?locale=es`, { status: "published" });
    });

    await test.step("CA-5: it has its own stock, received in lots", async () => {
      await api(request, "post", "/api/lots/receive", {
        variant: variant.id,
        code: `PK-${tag}`,
        quantity: 8,
      });
      const { stockAvailable } = await api<{ stockAvailable: number }>(
        request,
        "get",
        `/api/variants/${variant.id}`,
      );
      expect(stockAvailable).toBe(8);
    });

    await test.step("a pack cannot contain it", async () => {
      await visit(page, "/admin/collections/products/create", {
        ready: (p) => p.getByRole("textbox", nameField),
      });
      await page.getByLabel("Tipo", { exact: true }).selectOption("pack");
      await page.getByRole("button", { name: "Añadir Componente" }).click();
      const picker = page.getByLabel("Variante").first();
      await expect(picker.locator("option").nth(1)).toBeAttached();
      await expect(picker.locator("option", { hasText: variant.sku })).toHaveCount(0);
    });

    await test.step("it never reaches the shop's catalogue", async () => {
      await expectNotFound(page, `/es/productos/${box.slug.es}`);
    });
  });
});
