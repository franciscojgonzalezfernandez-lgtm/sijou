import type { Page } from "@playwright/test";

import { api, call } from "./catalog-helpers";
import { expect, expectAccessible, visit } from "./fixtures";

interface OrderDoc {
  id: number;
  status: string;
  lines: { id: string; status: string }[];
  shipments: { carrier: string; trackingNumber: string; deliveredAt: string | null }[];
  notes: { text: string; author: string }[];
  history: { from: string | null; to: string; by: string | null }[];
}

const panel = (page: Page, number: string) =>
  page.getByRole("region", { name: `Pedido ${number}` });

/**
 * F-040, on a paid order: the admin finds it among the pending ones, prepares it, registers the
 * parcel with its tracking, marks it delivered, leaves a note, opens the slip and exports the
 * CSV. Runs on every device: the panel has to work on a phone (CA-8). Needs `useToken` and the
 * admin's cookies (`adminSession`).
 */
export async function manageOrder(page: Page, number: string, product: string, adminEmail: string) {
  const found = await api<{ docs: OrderDoc[] }>(
    page.request,
    "get",
    `/api/orders?where[number][equals]=${number}&depth=0`,
  );
  const order = found.docs[0]!;
  // CA-3: the history starts with the payment.
  expect(order.history.map((entry) => [entry.from, entry.to, entry.by])).toEqual([
    [null, "paid", null],
  ]);

  // HU-1, CA-1: the pending orders, searched by number.
  await visit(page, `/admin/collections/orders?where[status][in]=paid,preparing&search=${number}`, {
    ready: (p) => p.getByRole("form", { name: "Filtrar los pedidos" }),
  });
  const filters = page.getByRole("form", { name: "Filtrar los pedidos" });
  await expect(filters.getByLabel("Estado")).toHaveValue("__pending");
  await expect(page.locator(`a[href$="/collections/orders/${order.id}"]`).first()).toBeVisible();
  // CA-7: the export link carries the list's filter and search.
  const exportHref = await filters
    .getByRole("link", { name: "Exportar a CSV" })
    .getAttribute("href");
  expect(exportHref).toContain("where%5Bstatus%5D%5Bin%5D=paid%2Cpreparing");
  expect(exportHref).toContain(`search=${number}`);

  // CA-2, CA-3: the detail, with its panel.
  await visit(page, `/admin/collections/orders/${order.id}`, {
    ready: (p) => panel(p, number).getByRole("button", { name: "Pasar a «En preparación»" }),
  });
  const region = panel(page, number);
  const state = region.locator("[data-order-status]");
  await expect(state).toHaveText("Pagado");
  await expect(region.getByRole("region", { name: "Líneas del pedido" })).toContainText(product);
  // CA-8: nothing wider than the screen.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);

  await region.getByRole("button", { name: "Pasar a «En preparación»" }).click();
  await expect(state).toHaveText("En preparación");

  // CA-4: a shipment without a carrier is refused, next to its field.
  const shipping = region.getByRole("group", { name: "Registrar un envío" });
  await shipping.getByRole("button", { name: "Registrar el envío" }).click();
  await expect(shipping.getByLabel("Transportista")).toHaveAccessibleDescription(
    "Indica el transportista.",
  );
  await expectAccessible(page);

  const tracking = `99.00.${Date.now()}`;
  await shipping.getByLabel("Transportista").fill("Die Post");
  await shipping.getByLabel("Número de seguimiento").fill(tracking);
  await shipping.getByLabel("Enlace de seguimiento").fill(`https://example.test/t/${tracking}`);
  await shipping.getByRole("button", { name: "Registrar el envío" }).click();
  await expect(state).toHaveText("Enviado");
  await expect(region.getByText(`Seguimiento ${tracking}`)).toBeVisible();
  await expect(region.getByRole("link", { name: "Ver el seguimiento (envío 1)" })).toHaveAttribute(
    "href",
    `https://example.test/t/${tracking}`,
  );
  await expect(shipping).toBeHidden();

  // CA-6: an internal note.
  await region.getByLabel("Nota nueva").fill("Lleva muestra de regalo");
  await region.getByRole("button", { name: "Añadir la nota" }).click();
  await expect(region.getByText("Lleva muestra de regalo")).toBeVisible();

  // CA-2: an invalid transition is refused (a shipped order cannot go back to «Pagado»).
  const invalid = await call(page.request, "post", `/api/orders/${order.id}/status`, {
    to: "paid",
  });
  expect(invalid.status()).toBe(400);

  // CA-5: delivered, by hand.
  await region.getByRole("button", { name: "Marcar como entregado" }).click();
  await expect(state).toHaveText("Entregado");
  await expect(region.getByRole("list").last()).toContainText("Enviado → Entregado");
  await expectAccessible(page);

  const saved = await api<OrderDoc>(page.request, "get", `/api/orders/${order.id}?depth=0`);
  expect(saved.status).toBe("delivered");
  expect(saved.lines.every((line) => line.status === "shipped")).toBe(true);
  expect(saved.shipments).toHaveLength(1);
  expect(saved.shipments[0]).toMatchObject({ carrier: "Die Post", trackingNumber: tracking });
  expect(saved.shipments[0]?.deliveredAt).not.toBeNull();
  expect(saved.notes).toMatchObject([{ text: "Lleva muestra de regalo", author: adminEmail }]);
  expect(saved.history.map((entry) => entry.to)).toEqual([
    "paid",
    "preparing",
    "shipped",
    "delivered",
  ]);

  // CA-10: the slip, in the customer's language, without prices.
  const slipUrl = await region
    .getByRole("link", { name: "Albarán para imprimir" })
    .getAttribute("href");
  const slip = await call(page.request, "get", slipUrl!);
  expect(slip.status()).toBe(200);
  expect(slip.headers()["cache-control"]).toBe("no-store");
  const html = await slip.text();
  expect(html).toContain('<html lang="es">');
  expect(html).toContain(number);
  expect(html).toContain(product);
  expect(html).not.toContain("CHF");
  const slipPage = await page.context().newPage();
  await slipPage.setContent(html);
  await expectAccessible(slipPage);
  await slipPage.close();

  // CA-7: the CSV of this search, one row per line, readable by Excel.
  const csv = await call(page.request, "get", `/api/orders/export?search=${number}`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(csv.headers()["content-disposition"]).toMatch(/attachment; filename="pedidos-.*\.csv"/);
  const bytes = await csv.body();
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const rows = bytes.toString("utf8").trim().split("\r\n");
  expect(rows[0]).toContain("Pedido;Fecha;Estado;Email");
  expect(rows).toHaveLength(2);
  expect(rows[1]).toContain(`${number};`);
  expect(rows[1]).toContain(";Entregado;");
  expect(rows[1]).toContain(tracking);
}
