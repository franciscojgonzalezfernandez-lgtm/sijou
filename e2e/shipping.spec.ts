import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const email = process.env.SEED_ADMIN_EMAIL ?? "";
const password = process.env.SEED_ADMIN_PASSWORD ?? "";
// Production has no test admin (F-002 CA-7): previews and local only.
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

interface Zone {
  name: string;
  countries: string[];
  rate: number;
  freeShippingThreshold?: number | null;
}

interface Rules {
  zones?: Zone[] | null;
  freeShippingThreshold?: number | null;
  blockedCountries?: string[] | null;
}

let token = "";
const auth = () => ({ Authorization: `JWT ${token}` });

async function rules(page: Page): Promise<Rules> {
  const response = await page.request.get("/api/globals/shipping?depth=0", { headers: auth() });
  expect(response.ok()).toBe(true);
  return (await response.json()) as Rules;
}

async function setRules(page: Page, data: Rules) {
  const response = await page.request.post("/api/globals/shipping", { headers: auth(), data });
  expect(response.ok(), await response.text()).toBe(true);
}

const ready = (p: Page) =>
  p.getByRole("searchbox", { name: "Buscar país", disabled: false }).first();
const zonePicker = (p: Page, row: number) =>
  p.getByRole("group", { name: /^Países\b(?! bloqueados)/ }).nth(row);
const blockedPicker = (p: Page) => p.getByRole("group", { name: /Países bloqueados/ });
const country = (scope: ReturnType<typeof zonePicker>, name: string) =>
  scope.getByRole("checkbox", { name: new RegExp(`^${name} \\(`) });

async function pick(scope: ReturnType<typeof zonePicker>, search: string, name = search) {
  await scope.getByRole("searchbox", { name: "Buscar país" }).fill(search);
  await country(scope, name).check();
}

async function saveForm(page: Page) {
  const save = page.getByRole("button", { name: "Guardar", exact: true });
  await expect(save).toBeEnabled();
  await save.click();
}

test.describe("F-031 shipping rules", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1, CA-2, CA-4, CA-7: zones, countries, rates and blocked countries in the panel", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    token = await adminSession(page);

    // The shipping global is shared by every device project: one at a time.
    await withLock("shipping", async () => {
      const original = await rules(page);
      try {
        await setRules(page, {
          zones: [{ name: "Suiza", countries: ["CH"], rate: 8.5 }],
          freeShippingThreshold: null,
          blockedCountries: [],
        });

        await test.step("CA-1, CA-2: a new zone with countries, a flat rate and its threshold", async () => {
          await visit(page, "/admin/globals/shipping", { ready });
          await page.getByRole("button", { name: "Añadir Zona" }).click();
          await page
            .getByRole("textbox", { name: /^Nombre/ })
            .nth(1)
            .fill("Europa");
          await page
            .getByRole("spinbutton", { name: /^Tarifa/ })
            .nth(1)
            .fill("19");
          await page
            .getByRole("spinbutton", { name: /^Envío gratis a partir de/ })
            .nth(1)
            .fill("150");
          await pick(zonePicker(page, 1), "alem", "Alemania");
          await pick(zonePicker(page, 1), "AUSTR", "Austria");
          await expect(zonePicker(page, 1).getByText("2 países elegidos")).toBeVisible();
          // Audit from the top: scrolled down to the country list, the new row's header sits under
          // Payload's sticky save bar, and axe reports a covered target (WCAG 2.5.8) that the
          // user can always scroll to.
          await page.evaluate(() => window.scrollTo(0, 0));
          await expectAccessible(page);
          await saveForm(page);
          await expect
            .poll(async () => (await rules(page)).zones?.map((z) => [z.name, z.countries]))
            .toEqual([
              ["Suiza", ["CH"]],
              ["Europa", ["DE", "AT"]],
            ]);
          const saved = await rules(page);
          expect(saved.zones?.[1]).toMatchObject({ rate: 19, freeShippingThreshold: 150 });
        });

        await test.step("CA-2, CA-7: taken countries and Switzerland are locked", async () => {
          await visit(page, "/admin/globals/shipping", { ready });
          await zonePicker(page, 0).getByRole("searchbox", { name: "Buscar país" }).fill("alem");
          await expect(country(zonePicker(page, 0), "Alemania")).toBeDisabled();
          await expect(zonePicker(page, 0)).toContainText("en Europa");
          await blockedPicker(page).getByRole("searchbox", { name: "Buscar país" }).fill("suiza");
          await expect(country(blockedPicker(page), "Suiza")).toBeDisabled();
          await expect(blockedPicker(page)).toContainText("necesaria para TWINT");
          await expectAccessible(page);
        });

        await test.step("CA-7: Switzerland cannot leave every zone", async () => {
          await zonePicker(page, 0).getByRole("button", { name: "Quitar Suiza" }).click();
          await saveForm(page);
          await expect(page.getByText(/Suiza tiene que estar en una zona/).first()).toBeVisible();
          expect((await rules(page)).zones?.[0]?.countries).toEqual(["CH"]);
        });

        await test.step("CA-4: a blocked country stays in its zone but is blocked", async () => {
          await visit(page, "/admin/globals/shipping", { ready });
          await pick(blockedPicker(page), "austria", "Austria");
          await saveForm(page);
          await expect.poll(async () => (await rules(page)).blockedCountries).toEqual(["AT"]);
          expect((await rules(page)).zones?.[1]?.countries).toEqual(["DE", "AT"]);
        });
      } finally {
        // A database that never had rules cannot go back to none (Switzerland needs a zone).
        if (original.zones?.length)
          await setRules(page, {
            zones: original.zones ?? [],
            freeShippingThreshold: original.freeShippingThreshold ?? null,
            blockedCountries: original.blockedCountries ?? [],
          });
      }
    });
  });
});
