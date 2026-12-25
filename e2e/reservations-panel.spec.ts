import type { Page } from "@playwright/test";

import { seedReservations } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";

// F-062: the «Reservas» panel, read-only over the seeded reservations, which no test serves.
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

const { busy, large, name, orders } = seedReservations;
const list = (page: Page) => page.getByRole("list", { name: "Variantes que esperan stock" });
const row = (page: Page, size: string) =>
  list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: `${name}, ${size}`, exact: true }) });
const fact = (item: ReturnType<typeof row>, label: string) =>
  item.locator("dl > div").filter({ hasText: label }).locator("dd");

/** Whether the busy variant comes before the large one; other tests' rows may sit between. */
async function busyFirst(page: Page): Promise<boolean> {
  const names = await list(page).getByRole("heading").allTextContents();
  const at = (size: string) => names.findIndex((text) => text.includes(`${name}, ${size}`));
  expect(at(busy.size)).toBeGreaterThanOrEqual(0);
  expect(at(large.size)).toBeGreaterThanOrEqual(0);
  return at(busy.size) < at(large.size);
}

test("D-7: without a session the panel shows nothing and asks to sign in", async ({ page }) => {
  for (const path of ["/admin/reservas", "/admin/reservas/1"]) {
    // A made-up cookie gets past the proxy's quick check: the view itself must refuse.
    const response = await page.request.get(path, {
      headers: { cookie: "payload-token=not-a-session" },
      maxRedirects: 0,
    });
    expect(await response.text()).not.toContain("Variantes que esperan stock");
    expect((await page.request.get(path, { maxRedirects: 0 })).status()).toBe(307);
  }
});

test.describe("F-062 reservations panel", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1…CA-6: what waits, in order, with its queue and the way to a new lot", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await adminSession(page);

    await test.step("CA-1, CA-4, F-063 CA-8: one card per variant, from the menu's page", async () => {
      await visit(page, "/admin/reservas", { ready: list });
      const card = row(page, busy.size);
      await expect(fact(card, "Reservas")).toHaveText("2");
      await expect(fact(card, "Unidades")).toHaveText("3");
      await expect(fact(card, "Más antigua")).toHaveText("10/1/26");
      await expect(fact(card, "Fecha máxima")).toHaveText("1/2/26");
      await expect(fact(card, "Avísame")).toHaveText("0");
      await expect(card.getByText("Vencida")).toBeVisible();
      await expect(row(page, large.size).locator("[data-due]")).toHaveCount(0);
      await expect(page.locator("#nav-reservas")).toHaveAttribute("aria-current", "page");
    });

    await test.step("CA-2: by reservations, by units and by the longest wait", async () => {
      expect(await busyFirst(page)).toBe(true);
      for (const [label, first] of [
        ["Más unidades", false],
        ["Más antiguas", true],
      ] as const) {
        await page.getByRole("link", { name: label }).click();
        await expect(page.getByRole("link", { name: label })).toHaveAttribute(
          "aria-current",
          "true",
        );
        expect(await busyFirst(page)).toBe(first);
      }
    });

    await test.step("CA-6: nothing wider than the screen", async () => {
      const spare = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(spare).toBeLessThanOrEqual(0);
    });

    await test.step("CA-3, CA-4: the queue, oldest first, with its customers and orders", async () => {
      await page.getByRole("link", { name: `${name}, ${busy.size}`, exact: true }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: `${name}, ${busy.size}` }),
      ).toBeVisible();
      const queue = page.getByRole("list", { name: "Cola de reservas" }).getByRole("listitem");
      await expect(queue).toHaveCount(2);
      await expect(queue.nth(0)).toContainText(orders.overdue);
      await expect(queue.nth(0)).toContainText("sample-reservation@example.com");
      await expect(queue.nth(0).getByText("Vencida")).toBeVisible();
      await expect(queue.nth(1)).toContainText(orders.atRisk);
      await expect(queue.nth(1).getByText("En riesgo")).toBeVisible();
      await expect(
        queue.nth(0).getByRole("link", { name: `Pedido ${orders.overdue}` }),
      ).toHaveAttribute("href", /\/admin\/collections\/orders\/\d+$/);
      await expectAccessible(page);
    });

    await test.step("CA-5: straight to the form that adds a lot", async () => {
      await page.getByRole("link", { name: "Dar de alta un lote" }).click();
      await expect(page).toHaveURL(/\/admin\/collections\/variants\/\d+#stock$/);
      const add = page.getByRole("button", { name: "Añadir al stock" });
      await expect(add).toBeVisible();
      await expect(page.locator("#stock")).toBeInViewport();
    });
  });
});
