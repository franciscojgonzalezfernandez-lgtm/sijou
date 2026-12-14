import type { Page } from "@playwright/test";

import { calendarSeason, type SeasonSetting } from "../src/domain/season/season";
import { adminSession } from "./admin-session";
import { api, PROPAGATION, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";
import { withLock } from "./lock";

// F-028: the season chosen in Configuración → Apariencia, on every page of the shop.
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

const SETTINGS = "/api/globals/settings";
const canvas = (page: Page) => page.locator("canvas[data-breeze]");
const drift = (page: Page) => page.locator("[data-footer-drift]");

const saveSeason = (page: Page, season: SeasonSetting) =>
  api(page.request, "post", SETTINGS, { season });

/** Opens `path` until it shows `season`; `null` is no animation at all. */
async function expectSeason(page: Page, path: string, season: string | null) {
  await expect(async () => {
    await visit(page, path);
    if (season)
      await expect(canvas(page)).toHaveAttribute("data-season", season, { timeout: 1000 });
    else await expect(canvas(page)).toHaveCount(0, { timeout: 1000 });
  }).toPass(PROPAGATION);
  if (season && season !== "summer") {
    await expect(drift(page)).toHaveAttribute("data-footer-drift", season);
  } else {
    await expect(drift(page)).toHaveCount(0);
  }
}

/** CA-6: the decoration is at rest on the footer's edge and gets in nobody's way. */
async function expectDriftOnFooter(page: Page) {
  await expect(drift(page)).toHaveAttribute("aria-hidden", "true");
  const main = (await page.getByRole("main").boundingBox())!;
  const strip = (await drift(page).boundingBox())!;
  const footer = (await page.getByRole("contentinfo").boundingBox())!;
  expect(strip.y).toBeGreaterThanOrEqual(main.y + main.height - 1);
  expect(Math.abs(strip.y + strip.height - footer.y)).toBeLessThanOrEqual(3);
  expect(await drift(page).evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("Seasonal animation", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1…CA-8: the admin's choice reaches the shop in every language", async ({ page }) => {
    test.setTimeout(420_000);
    useToken(await adminSession(page));
    // «settings»: the audit spec saves the same form. «season»: the F-027 spec needs a canvas.
    await withLock("settings", () =>
      withLock("season", async () => {
        const before = await api<{ season: SeasonSetting }>(page.request, "get", SETTINGS);
        try {
          await saveSeason(page, "autumn");

          await test.step("CA-1/CA-2: chosen in the panel, and recorded", async () => {
            const tab = (p: Page) =>
              p.getByRole("main").getByRole("button", { name: "Apariencia" });
            await visit(page, "/admin/globals/settings", { ready: tab });
            await tab(page).click();
            const field = page.getByRole("combobox", { name: /Animación de temporada/ });
            await expect(field).toHaveValue("autumn");
            await expect(field.getByRole("option")).toHaveText([
              "Automática (según el calendario)",
              "Otoño",
              "Invierno",
              "Primavera",
              "Verano",
              "Sin animación",
            ]);
            await field.selectOption({ label: "Invierno" });
            await Promise.all([
              page.waitForResponse(
                (r) => r.request().method() === "POST" && r.url().includes(SETTINGS) && r.ok(),
              ),
              page.getByRole("button", { name: "Guardar", exact: true }).click(),
            ]);
            const { docs } = await api<{ docs: { changes: unknown[] }[] }>(
              page.request,
              "get",
              "/api/audit-log?sort=-at&limit=1&depth=0&where[entity][equals]=settings",
            );
            expect(docs[0]?.changes).toContainEqual({
              path: "season",
              before: "autumn",
              after: "winter",
            });
          });

          await test.step("CA-2/CA-6: winter in the three languages", async () => {
            for (const path of ["/es", "/en", "/de"]) await expectSeason(page, path, "winter");
            await expectDriftOnFooter(page);
          });

          for (const season of ["spring", "summer", "autumn"] as const) {
            await test.step(`CA-3/CA-7: ${season} runs within the cap`, async () => {
              await saveSeason(page, season);
              await expectSeason(page, "/es", season);
              await expect(canvas(page)).toHaveAttribute("data-state", "running", {
                timeout: 10_000,
              });
              await expect(canvas(page)).toHaveAttribute("aria-hidden", "true");
              const narrow = (page.viewportSize()?.width ?? 0) < 700;
              const count = Number(await canvas(page).getAttribute("data-leaves"));
              expect(count).toBe(narrow ? 9 : 16);
              if (season !== "summer") await expectDriftOnFooter(page);
            });
          }

          await test.step("CA-6/CA-7: with reduced motion only the still decoration", async () => {
            await page.emulateMedia({ reducedMotion: "reduce" });
            await saveSeason(page, "spring");
            await expectSeason(page, "/en", "spring");
            await page.waitForTimeout(3500);
            await expect(canvas(page)).toHaveAttribute("data-state", "off");
            await expect(drift(page)).toBeVisible();
            await page.emulateMedia({ reducedMotion: "no-preference" });
          });

          await test.step("CA-4: automatic follows the calendar", async () => {
            await saveSeason(page, "auto");
            await expectSeason(page, "/de", calendarSeason(new Date()));
          });

          await test.step("CA-5: no animation, no decoration, no code", async () => {
            await saveSeason(page, "off");
            await expectSeason(page, "/es", null);
          });
        } finally {
          await saveSeason(page, before.season);
        }
      }),
    );
  });
});
