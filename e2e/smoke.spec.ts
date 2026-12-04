import { expect, test, visit } from "./fixtures";

test.describe("placeholder page", () => {
  test("CA-3/CA-4: renders the heading with no axe violations", async ({ page }) => {
    await visit(page, "/");
    // The F-027 hero, or the F-024 home page once one is published (breeze and home specs check
    // which): either way, the page has its one main heading.
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle(/Sijôu/);
  });
});
