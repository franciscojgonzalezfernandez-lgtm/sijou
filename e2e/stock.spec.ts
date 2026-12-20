import type { APIRequestContext, APIResponse, Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, test, visit } from "./fixtures";

// F-013 stock by lots, through the one «Mover stock» form of F-019. Needs the seeded test admin
// (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

let token = "";
const auth = () => ({ Authorization: `JWT ${token}` });

function call(
  request: APIRequestContext,
  method: "post" | "patch" | "get" | "delete",
  url: string,
  data?: unknown,
): Promise<APIResponse> {
  return request[method](url, { headers: auth(), ...(data === undefined ? {} : { data }) });
}

async function api<T>(
  request: APIRequestContext,
  method: "post" | "patch" | "get" | "delete",
  url: string,
  data?: unknown,
): Promise<T> {
  const response = await call(request, method, url, data);
  expect(response.ok(), `${method} ${url} → ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

/** A calendar day `days` from today, as the date input expects it. */
function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const stock = (page: Page) => page.getByRole("region", { name: "Stock" });
const status = (page: Page) => stock(page).getByRole("status");
const form = (page: Page) => stock(page).getByRole("group", { name: "Mover stock" });
const kpis = (page: Page) => stock(page).getByRole("list", { name: "Resumen del stock" });
const lotRows = (page: Page) =>
  stock(page)
    .getByRole("table", { name: /^Lotes/ })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader") });
const historyRows = (page: Page) =>
  stock(page)
    .getByRole("table", { name: /^Movimientos/ })
    .locator("tbody")
    .getByRole("row");
/** The «Disponible» figure; its tone and label depend on the low-stock threshold in Configuración. */
const available = (page: Page) =>
  kpis(page).getByRole("listitem").first().locator(".stock-kpi__value");
const submit = (page: Page) => form(page).getByRole("button", { name: /stock$|igualmente$/ });

/** F-019 CA-2: «Añadir» with «Lote nuevo», the default of the form. */
async function register(page: Page, code: string, quantity: number, expiresAt?: string) {
  const f = form(page);
  await f.getByRole("radio", { name: "Añadir" }).check();
  await f
    .getByRole("combobox", { name: "Lote", exact: true })
    .selectOption({ label: "Lote nuevo" });
  await f.getByLabel("Código de lote").fill(code);
  await f.getByLabel("Cantidad").fill(String(quantity));
  await f.getByLabel("Caducidad").fill(expiresAt ?? "");
  await f.getByRole("button", { name: "Añadir al stock" }).click();
}

test.describe("F-013 + F-019 stock by lots in the admin, one form", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("F-019 CA-1…CA-7 with the F-013 rules: lots, FEFO, add, remove, limits, history", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { doc: product } = await api<{ doc: { id: number } }>(
      request,
      "post",
      "/api/products?locale=es",
      { name: `Stock ${tag}` },
    );
    const { doc: variant } = await api<{ doc: { id: number } }>(request, "post", "/api/variants", {
      product: product.id,
      sku: `STK-${tag}`,
      price: 12,
      active: true,
    });
    const late = `L-${tag}`;
    const soon = `S-${tag}`;
    const old = `O-${tag}`;

    await visit(page, `/admin/collections/variants/${variant.id}`, {
      ready: (p) => p.getByText("Esta variante todavía no tiene lotes."),
    });

    await test.step("F-019 CA-1: one form, Añadir by default; Quitar off without stock", async () => {
      await expect(stock(page).getByRole("group", { name: "Registrar lote" })).toHaveCount(0);
      await expect(stock(page).getByRole("group", { name: "Ajustar stock" })).toHaveCount(0);
      await expect(form(page).getByRole("radio", { name: "Añadir" })).toBeChecked();
      await expect(form(page).getByRole("radio", { name: "Quitar" })).toBeDisabled();
      await expect(form(page).getByText("Todavía no hay stock que quitar.")).toBeVisible();
      await expect(form(page).getByRole("combobox", { name: "Lote", exact: true })).toHaveValue(
        "new",
      );
      await expect(kpis(page).getByRole("listitem").first()).toContainText("0Disponible · Agotado");
    });

    await test.step("F-019 CA-2, F-013 CA-1/1b: two new lots; a repeated code is refused", async () => {
      await register(page, late, 9, day(300));
      await expect(status(page)).toHaveText(`Lote ${late} registrado con 9 unidades.`);
      // F-014 D-6: a lot within the offer window goes straight to «Ofertas».
      await register(page, soon, 3, day(10));
      await expect(status(page)).toHaveText(
        `Lote ${soon} registrado con 3 unidades. Caduca pronto: entra directamente en Ofertas.`,
      );
      await register(page, late, 1);
      await expect(
        form(page).getByText("Esta variante ya tiene un lote con este código."),
      ).toBeVisible();
      await expect(form(page).getByLabel("Código de lote")).toBeFocused();
    });

    await test.step("F-019 CA-7, F-013 CA-3: coloured totals and lots in FEFO order", async () => {
      const items = kpis(page).getByRole("listitem");
      // F-014 D-3: the units on offer are not normal stock.
      await expect(available(page)).toHaveText("9");
      await expect(items.filter({ hasText: "En Ofertas" })).toContainText("3");
      await expect(items.first()).toHaveClass(/stock-kpi--(ok|warn)/);
      await expect(kpis(page).getByText(/^Caduca en \d+ días o menos$/)).toBeVisible();
      await expect(items.filter({ hasText: "Caduca en" })).toContainText("3");
      await expect(items.last()).toHaveText("2Lotes con unidades");
      await expect(lotRows(page).getByRole("rowheader")).toHaveText([soon, late]);
      await expect(lotRows(page).first()).toContainText("Caduca pronto");
      await expect(lotRows(page).first()).toContainText("En Ofertas");
    });

    await test.step("edge case: an expired lot needs confirming and is not counted", async () => {
      await register(page, old, 4, day(-2));
      await expect(status(page)).toContainText("Este lote ya está caducado");
      await submit(page).click();
      await expect(status(page)).toHaveText(
        `Lote ${old} registrado con 4 unidades, caducado: no se venderá.`,
      );
      await expect(available(page)).toHaveText("9");
      await expect(kpis(page).getByText("Caducado, no se vende")).toBeVisible();
      await expect(lotRows(page).filter({ hasText: old })).toContainText("Caducado");
    });

    await test.step("F-019 CA-3, CA-4: Quitar starts on the next lot to sell; positive quantity", async () => {
      const f = form(page);
      await f.getByRole("radio", { name: "Quitar" }).check();
      await expect(
        f.getByRole("combobox", { name: "Lote", exact: true }).locator("option:checked"),
      ).toHaveText(`${soon} (3 unidades)`);
      await expect(f.getByLabel("Código de lote")).toHaveCount(0);
      await f.getByLabel("Cantidad").fill("1");
      await f.getByRole("button", { name: "Quitar del stock" }).click();
      await expect(f.getByText("Elige un motivo de la lista.")).toBeVisible();
      await expect(f.getByLabel("Motivo")).toBeFocused();
      await f.getByLabel("Motivo").selectOption({ label: "Rotura" });
      await f.getByRole("button", { name: "Quitar del stock" }).click();
      await expect(status(page)).toHaveText(`Quitadas 1 unidad del lote ${soon}.`);
      await expect(available(page)).toHaveText("9");
    });

    await test.step("F-019 CA-6: + on a lot row prepares Añadir on that lot", async () => {
      await stock(page)
        .getByRole("button", { name: `Añadir a ${late}` })
        .click();
      const f = form(page);
      await expect(f.getByRole("radio", { name: "Añadir" })).toBeChecked();
      await expect(
        f.getByRole("combobox", { name: "Lote", exact: true }).locator("option:checked"),
      ).toHaveText(`${late} (9 unidades)`);
      await expect(f.getByLabel("Cantidad")).toBeFocused();
      await expect(f.getByLabel("Motivo")).toHaveValue("receipt");
      await f.getByLabel("Cantidad").fill("2");
      await f.getByRole("button", { name: "Añadir al stock" }).click();
      await expect(status(page)).toHaveText(`Añadidas 2 unidades al lote ${late}.`);
      await expect(available(page)).toHaveText("11");
    });

    await test.step("F-013 CA-4: «Otro» needs a comment", async () => {
      await stock(page)
        .getByRole("button", { name: `Quitar de ${soon}` })
        .click();
      const f = form(page);
      await expect(f.getByRole("radio", { name: "Quitar" })).toBeChecked();
      await expect(f.getByLabel("Cantidad")).toBeFocused();
      await f.getByLabel("Cantidad").fill("1");
      await f.getByLabel("Motivo").selectOption({ label: "Otro" });
      await f.getByRole("button", { name: "Quitar del stock" }).click();
      await expect(f.getByText("Con el motivo «Otro», explica qué ha pasado.")).toBeVisible();
      await expect(f.getByLabel(/^Comentario/)).toBeFocused();
    });

    await test.step("F-019 CA-4, F-013 CA-5: removing more than the lot has is refused", async () => {
      const f = form(page);
      await f.getByLabel("Cantidad").fill("10");
      await f.getByLabel("Motivo").selectOption({ label: "Corrección" });
      await f.getByRole("button", { name: "Quitar del stock" }).click();
      await expect(f.getByText("El lote solo tiene 2 unidades.")).toBeVisible();
      await expect(f.getByLabel("Cantidad")).toBeFocused();
      await expect(available(page)).toHaveText("11");
    });

    await test.step("F-013 CA-7: the history, filterable by reason and lot", async () => {
      // Plus F-014's «Paso a Ofertas» of the soon lot.
      await expect(historyRows(page)).toHaveCount(6);
      await expect(historyRows(page).first()).toContainText("Entrada de mercancía");
      await expect(historyRows(page).first()).toContainText(email ?? "");
      const filters = stock(page).getByRole("group", { name: "Filtrar el historial" });
      await filters.getByLabel("Motivo").selectOption({ label: "Entrada de mercancía" });
      await expect(historyRows(page)).toHaveCount(4);
      await filters.getByLabel("Lote").selectOption({ label: soon });
      await expect(historyRows(page)).toHaveCount(1);
      await filters.getByLabel("Motivo").selectOption({ label: "Rotura" });
      await filters.getByLabel("Lote").selectOption({ label: late });
      await expect(stock(page).getByText("No hay movimientos con estos filtros.")).toBeVisible();
    });

    await test.step("CA-6: movements cannot be created, edited or deleted; quantities are read-only", async () => {
      const { docs } = await api<{ docs: { id: number }[] }>(
        request,
        "get",
        `/api/stock-movements?where[variantId][equals]=${variant.id}&depth=0`,
      );
      expect(docs).toHaveLength(6);
      const movement = docs[0]?.id;
      expect(
        (await call(request, "patch", `/api/stock-movements/${movement}`, { delta: 99 })).status(),
      ).toBe(403);
      expect((await call(request, "delete", `/api/stock-movements/${movement}`)).status()).toBe(
        403,
      );
      expect(
        (
          await call(request, "post", "/api/stock-movements", {
            at: new Date().toISOString(),
            variantId: variant.id,
            variantSku: "X",
            delta: 5,
            quantityAfter: 5,
            reason: "receipt",
            refType: "adjustment",
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await call(request, "post", "/api/lots", {
            variant: variant.id,
            code: "API",
            quantityInitial: 9,
            quantityAvailable: 9,
            receivedAt: new Date().toISOString(),
          })
        ).status(),
      ).toBe(403);
      const { docs: lots } = await api<{ docs: { id: number; code: string }[] }>(
        request,
        "get",
        `/api/lots?where[variant][equals]=${variant.id}&depth=0`,
      );
      const lot = lots.find((l) => l.code === soon);
      await call(request, "patch", `/api/lots/${lot?.id}`, { quantityAvailable: 500 });
      const after = await api<{ quantityAvailable: number }>(
        request,
        "get",
        `/api/lots/${lot?.id}`,
      );
      expect(after.quantityAvailable).toBe(2);
    });

    await test.step("D-3: a variant with stock history cannot be deleted", async () => {
      const response = await call(request, "delete", `/api/variants/${variant.id}`);
      expect(response.status()).toBe(400);
      expect(await response.text()).toContain("Tiene historial de stock");
    });

    await test.step("axe on the Stock block with lots, colours and history", async () => {
      await visit(page, `/admin/collections/variants/${variant.id}`, {
        ready: (p) => kpis(p).getByText("11"),
      });
      // Plus F-014's «Paso a Ofertas» of the soon lot.
      await expect(historyRows(page)).toHaveCount(6);
    });

    await test.step("F-019 CA-10: the variants list shows the stock as a coloured badge", async () => {
      await visit(page, `/admin/collections/variants?search=STK-${tag}`, {
        ready: (p) => p.locator(".cell-stockAvailable .stock-chip").first(),
      });
      const chip = page.locator(".cell-stockAvailable .stock-chip").first();
      await expect(chip).toHaveText(/^11(En stock|Stock bajo)$/);
      await expect(chip).toHaveClass(/stock-chip--(ok|warn)/);
    });
  });
});
