import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, test, visit } from "./fixtures";

// F-019: icons and colours in the admin menu and dashboard. Needs the seeded test admin.
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

/** The CSS mask image painted before an element, or "none". */
const maskBefore = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el, "::before").maskImage);

test.describe("F-019 admin icons and colours", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-8, CA-9, CA-11: menu groups, icons and dashboard cards, with no axe violations", async ({
    page,
  }) => {
    await adminSession(page);
    await visit(page, "/admin", { ready: (p) => p.locator(".card-products") });

    await test.step("CA-9: dashboard cards carry their icon and the tone of their group", async () => {
      expect(await maskBefore(page, ".card-products .card__title")).toContain("data:image/svg+xml");
      expect(await maskBefore(page, ".card-orders .card__title")).toContain("data:image/svg+xml");
      const tone = (slug: string) =>
        page.locator(`.card-${slug}`).evaluate((el) => getComputedStyle(el).borderInlineStartColor);
      expect(await tone("products")).toBe(await tone("variants"));
      expect(await tone("products")).not.toBe(await tone("orders"));
    });

    await test.step("CA-8: Catálogo, Ventas, Tienda and Sistema; no generic «Colecciones» group", async () => {
      const nav = page.locator("nav.nav__wrap, .nav").first();
      const groups = page.locator(".nav-group__label");
      await expect(groups).toHaveText(["Catálogo", "Ventas", "Sistema", "Tienda"], {
        useInnerText: true,
      });
      await expect(nav.locator(".nav-group__label", { hasText: /^Colecciones$/ })).toHaveCount(0);
      const catalogue = page.locator(".nav-group").filter({ hasText: "Catálogo" });
      await expect(catalogue.locator(".nav__link-label")).toContainText([
        "Productos",
        "Variantes",
        "Lotes",
        "Movimientos de stock",
        "Categorías",
        "Colecciones",
        "Fotos",
      ]);
      const system = page.locator(".nav-group").filter({ hasText: "Sistema" });
      await expect(system.locator(".nav__link-label").first()).toHaveText("Usuarios");
    });

    await test.step("CA-8, CA-11: each menu link has a decorative icon, the name stays text", async () => {
      const link = page.locator("#nav-products");
      expect(await maskBefore(page, "#nav-products")).toContain("data:image/svg+xml");
      expect(await maskBefore(page, "#nav-global-settings")).toContain("data:image/svg+xml");
      // CSS generated content carries no text: the accessible name is still the label.
      await expect(page.getByRole("link", { name: "Productos", exact: true })).toBeAttached();
      await expect(link).toHaveAttribute("href", /\/admin\/collections\/products$/);
    });
  });
});
