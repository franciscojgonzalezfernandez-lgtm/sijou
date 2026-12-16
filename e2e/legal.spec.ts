import { seedLegal, seedProductPaths } from "../scripts/seed-data";

import { expect, expectAccessible, test, visit } from "./fixtures";

const FOOTER = { es: "Legal", en: "Legal", de: "Rechtliches" } as const;
const PAGES = { es: "/es/paginas/", en: "/en/pages/", de: "/de/seiten/" } as const;

test.describe("F-053 legal pages", () => {
  // The sample legal pages exist only where the seed runs (previews and CI). Production gets
  // the real texts from the shop owner (N-06); until then these checks would only fail there.
  test.skip(process.env.DEPLOY_ENV === "Production", "needs the seeded legal pages");
  for (const locale of ["es", "en", "de"] as const) {
    test(`CA-2: the footer links every legal page (${locale})`, async ({ page }) => {
      await visit(page, `/${locale}`);
      const legal = page.getByRole("navigation", { name: FOOTER[locale] });
      for (const sample of seedLegal.pages) {
        await expect(legal.getByRole("link", { name: sample.name[locale] })).toHaveAttribute(
          "href",
          `${PAGES[locale]}${sample.slug[locale]}`,
        );
      }
      // The law's order: Impressum first, then terms, then privacy.
      await expect(legal.getByRole("link")).toHaveText(
        seedLegal.pages.map((sample) => sample.name[locale]),
      );
    });
  }

  test("CA-4: a legal page says its version and since when; the Impressum adds the shop details", async ({
    page,
  }) => {
    const [impressum] = seedLegal.pages;
    await visit(page, `${PAGES.en}${impressum.slug.en}`);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(impressum.name.en);
    await expect(main.getByText(`Version ${seedLegal.version}`)).toBeVisible();
    await expect(main.locator("time")).toHaveAttribute("datetime", seedLegal.date.slice(0, 10));
    await expect(main.getByRole("heading", { level: 2, name: "Shop details" })).toBeVisible();
    await expectAccessible(page);
  });

  test("CA-5: browsing and filling the cart leaves only technical cookies, so no banner", async ({
    page,
    context,
  }) => {
    await visit(page, seedProductPaths.de);
    await page.getByRole("button", { name: "In den Warenkorb" }).click();
    await expect(page.getByText("Zum Warenkorb hinzugefügt.")).toBeVisible();
    await visit(page, "/de/warenkorb");
    // Language, cart and Vercel's deployment protection: all needed for the shop to work.
    const allowed = ["NEXT_LOCALE", "cart", "cart_count", "_vercel_jwt"];
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names.filter((name) => !allowed.includes(name))).toEqual([]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
