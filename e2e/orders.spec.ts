import { adminSession } from "./admin-session";
import { call, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
// Production has no test admin (F-002 CA-7): previews and local only.
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

// F-040. The whole flow on a real paid order (prepare, ship, deliver, note, slip, CSV) runs after
// the test payment in checkout.spec.ts (`manageOrder`): an order only exists once Stripe is paid.
test.describe("F-040 order management: access", () => {
  test("orders, their export and their slips are closed without a session", async ({ page }) => {
    for (const path of ["/api/orders/export", "/api/orders/1/packing-slip"]) {
      expect((await page.request.get(path)).status(), path).toBe(401);
    }
    for (const path of [
      "/api/orders/1/status",
      "/api/orders/1/shipments",
      "/api/orders/1/shipments/x/delivered",
      "/api/orders/1/notes",
    ]) {
      expect((await page.request.post(path, { data: {} })).status(), path).toBe(401);
    }
    const list = await page.request.get("/api/orders");
    expect(list.status()).toBe(403);
  });
});

test.describe("F-040 order management: the list", () => {
  test.skip(!hasTestAdmin, "Needs the test admin (not in production)");

  test.beforeEach(async ({ page }) => {
    useToken(await adminSession(page));
  });

  test("CA-1, CA-7, CA-8: filters with labels, «Pendientes de preparar» and the export", async ({
    page,
  }) => {
    await visit(page, "/admin/collections/orders", {
      ready: (p) => p.getByRole("form", { name: "Filtrar los pedidos" }),
    });
    const filters = page.getByRole("form", { name: "Filtrar los pedidos" });
    await expect(filters.getByLabel("Estado")).toHaveValue("");

    // HU-1: one click to what is left to pack.
    await filters.getByRole("button", { name: "Pendientes de preparar" }).click();
    await expect(page).toHaveURL(/where%5Bstatus%5D%5Bin%5D=paid%2Cpreparing/);
    await expect(filters.getByLabel("Estado")).toHaveValue("__pending");

    // CA-1: a state and a date range.
    await filters.getByLabel("Estado").selectOption("shipped");
    await filters.getByLabel("Desde").fill("2027-01-01");
    await filters.getByLabel("Hasta").fill("2027-01-31");
    await filters.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/where%5Bstatus%5D%5Bequals%5D=shipped/);
    await expect(page).toHaveURL(/orderFrom=2027-01-01/);
    await expect(filters.getByLabel("Hasta")).toHaveValue("2027-01-31");
    const href = await filters.getByRole("link", { name: "Exportar a CSV" }).getAttribute("href");
    expect(href).toContain("where%5Bstatus%5D%5Bequals%5D=shipped");
    expect(href).toContain("where%5BcreatedAt%5D%5Bless_than%5D=");
    expect(href).not.toContain("orderFrom");

    // CA-8: the page is no wider than the screen.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    // Payload rewrites the list's URL (limit, sort) a moment after each filter: a click that
    // lands in between is overtaken, so the test clicks until the filters are gone.
    await expect(async () => {
      await filters.getByRole("button", { name: "Quitar filtros" }).click();
      await expect(page).not.toHaveURL(/where/, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(filters.getByLabel("Estado")).toHaveValue("");

    // CA-7: a filter that matches nothing exports only the headers, with the BOM.
    const empty = await call(
      page.request,
      "get",
      "/api/orders/export?where[number][equals]=SJ-0000-000000",
    );
    expect(empty.status()).toBe(200);
    expect(await empty.text()).toMatch(/^﻿Pedido;Fecha;Estado;.*Seguimiento\r\n$/);
  });

  test("an order that does not exist has no slip and takes no actions", async ({ page }) => {
    expect((await call(page.request, "get", "/api/orders/2000000000/packing-slip")).status()).toBe(
      404,
    );
    const status = await call(page.request, "post", "/api/orders/2000000000/status", {
      to: "preparing",
    });
    expect(status.status()).toBe(404);
  });
});
