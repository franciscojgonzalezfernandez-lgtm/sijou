import type { APIRequestContext } from "@playwright/test";

import { SEED_EDIT_ORDER_NUMBER, SEED_ORDER_NUMBER } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
// The seeded orders exist only where the seed runs (previews, CI and local).
const hasSeed = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

interface OrderDoc {
  id: number;
  city: string;
  total: number;
  edits?: { id: string }[];
}

async function orderOf(request: APIRequestContext, number: string) {
  const found = await api<{ docs: OrderDoc[] }>(
    request,
    "get",
    `/api/orders?where[number][equals]=${number}&depth=0`,
  );
  return found.docs[0]!;
}

// F-042 phase 1: editing an order before it ships. Stock, credit and the card are covered by
// `src/lib/order-edits.integration.test.ts`; here, the panel's form end to end on a seeded order.
test.describe("F-042 order edits", () => {
  test("the edit endpoints are closed without a session", async ({ page }) => {
    for (const path of ["/api/orders/1/edits", "/api/orders/1/edits/preview"]) {
      expect((await page.request.post(path, { data: {} })).status(), path).toBe(401);
    }
  });

  test("CA-1: a shipped order cannot be edited", async ({ page }) => {
    test.skip(!hasSeed, "Needs the seeded orders (not in production)");
    useToken(await adminSession(page));
    const order = await orderOf(page.request, SEED_ORDER_NUMBER);
    await visit(page, `/admin/collections/orders/${order.id}`, {
      ready: (p) => p.locator("[data-edit-blocked]"),
    });
    const region = page.getByRole("region", { name: `Pedido ${SEED_ORDER_NUMBER}` });
    await expect(region.locator("[data-edit-blocked]")).toContainText(/Solo se pueden editar/);
    await expect(region.getByRole("button", { name: "Editar el pedido" })).toHaveCount(0);
  });

  test("CA-2, CA-6: the admin changes the address, sees the difference and confirms", async ({
    page,
  }) => {
    test.skip(!hasSeed, "Needs the seeded orders (not in production)");
    useToken(await adminSession(page));
    await withLock("seed-edit-order", async () => {
      const order = await orderOf(page.request, SEED_EDIT_ORDER_NUMBER);
      // Back and forth between two cities, so the test can run again on the same database.
      const city = order.city === "Winterthur" ? "Zürich" : "Winterthur";
      await visit(page, `/admin/collections/orders/${order.id}`, {
        ready: (p) => p.getByRole("button", { name: "Editar el pedido" }),
      });
      const region = page.getByRole("region", { name: `Pedido ${SEED_EDIT_ORDER_NUMBER}` });
      await region.getByRole("button", { name: "Editar el pedido" }).click();
      const form = region.getByRole("group", { name: "Editar el pedido" });
      await expect(form.getByLabel(/^Unidades de .* que se quitan$/)).toBeVisible();
      await expectAccessible(page);

      // An empty required field is refused by the server, next to the field.
      await form.getByLabel("Ciudad").fill("");
      await form.getByRole("button", { name: "Calcular" }).click();
      await expect(form.getByLabel("Ciudad")).toHaveAccessibleDescription(/Escribe la ciudad/);

      await form.getByLabel("Ciudad").fill(city);
      await expect(form.getByRole("button", { name: "Confirmar edición" })).toBeDisabled();
      await form.getByRole("button", { name: "Calcular" }).click();
      const preview = form.locator("[data-edit-preview]");
      await expect(preview).toContainText(/no hay nada que liquidar/);
      await expectAccessible(page);

      await form.getByRole("button", { name: "Confirmar edición" }).click();
      await expect(region.getByText(/Pedido editado/)).toBeVisible({ timeout: 30_000 });
      const after = await orderOf(page.request, SEED_EDIT_ORDER_NUMBER);
      expect(after).toMatchObject({ city, total: order.total });
      expect(after.edits?.length).toBe((order.edits?.length ?? 0) + 1);
      await expect(region.locator("[data-edit]")).toHaveCount(after.edits?.length ?? 0);
      await expectAccessible(page);
    });
  });
});
