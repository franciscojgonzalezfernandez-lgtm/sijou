import { adminSession } from "./admin-session";
import { api, uploadPhoto, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";

// The photo library as the shop owner uses it. Needs the seeded test admin (previews, local).
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

test.describe("photo library", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("the list shows each photo, without technical columns", async ({ page }) => {
    useToken(await adminSession(page));
    const alt = `Biblioteca ${Date.now()}`;
    const id = await uploadPhoto(page.request, alt);
    try {
      const { filename } = await api<{ filename: string }>(
        page.request,
        "get",
        `/api/media/${id}?depth=0`,
      );
      const search = encodeURIComponent(filename);
      await visit(page, `/admin/collections/media?locale=es&search=${search}`, {
        ready: (p) => p.getByRole("link", { name: filename }),
      });
      const row = page.getByRole("row").filter({ hasText: filename });
      const preview = row.locator("img");
      await expect(preview).toBeVisible();
      await expect
        .poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      const header = page.locator("thead");
      await expect(header).toContainText("Texto alternativo");
      await expect(header).not.toContainText(/demo|demostración|upload progress/i);
    } finally {
      await api(page.request, "delete", `/api/media/${id}`);
    }
  });

  test("a new photo form does not show the previous upload's progress", async ({ page }) => {
    await adminSession(page);
    await visit(page, "/admin/collections/media/create?locale=es", {
      ready: (p) => p.getByRole("button", { name: "Guardar", exact: true }),
    });
    // What the direct upload to storage reports (local and CI upload through the server).
    const bar = page.locator(".upload-progress:visible");
    await expect(async () => {
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent("sijou:upload-progress", {
            detail: { name: "anterior.jpg", percentage: 100 },
          }),
        ),
      );
      await expect(bar).toContainText("Foto subida: anterior.jpg", { timeout: 1_000 });
    }).toPass();
    // Client-side navigation, as the owner does: the form stays alive, hidden.
    await page.locator(".step-nav:visible").getByRole("link", { name: "Fotos" }).click();
    await page.getByRole("link", { name: "Crear Foto" }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/media\/create/);
    await expect(
      page.getByRole("button", { name: "Selecciona un archivo" }).filter({ visible: true }),
    ).toBeVisible();
    await expect(bar).toHaveCount(0);
  });
});
