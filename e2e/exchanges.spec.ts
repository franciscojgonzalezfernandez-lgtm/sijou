import { SEED_EXCHANGE_ORDER_NUMBER } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
// The seeded delivered order exists only where the seed runs (previews, CI and local).
const hasSeed = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

interface OrderDoc {
  id: number;
  status: string;
  exchanges: { status: string }[];
}

test.describe("F-044 exchanges and withdrawals", () => {
  test("the exchange endpoints are closed without a session", async ({ page }) => {
    for (const path of [
      "/api/orders/1/exchanges",
      "/api/orders/1/exchanges/x/received",
      "/api/orders/1/exchanges/x/replacement",
      "/api/orders/1/exchanges/x/close",
    ]) {
      expect((await page.request.post(path, { data: {} })).status(), path).toBe(401);
    }
  });

  test("CA-1…CA-4, CA-9: open an exchange, receive it back to stock, send the replacement, close", async ({
    page,
  }) => {
    test.skip(!hasSeed, "Needs the seeded delivered order (not in production)");
    useToken(await adminSession(page));
    await withLock("seed-exchange-order", async () => {
      const found = await api<{ docs: OrderDoc[] }>(
        page.request,
        "get",
        `/api/orders?where[number][equals]=${SEED_EXCHANGE_ORDER_NUMBER}&depth=0`,
      );
      const order = found.docs[0]!;
      // A run that stopped half-way leaves an open case: the test needs a delivered order.
      test.skip(order.status !== "delivered", "The seeded order has an open case");

      await visit(page, `/admin/collections/orders/${order.id}`, {
        ready: (p) => p.getByRole("group", { name: "Abrir un cambio o un desistimiento" }),
      });
      const region = page.getByRole("region", { name: `Pedido ${SEED_EXCHANGE_ORDER_NUMBER}` });
      const state = region.locator("[data-order-status]");
      // CA-9: an order to Germany shows its withdrawal window.
      await expect(region.locator("[data-withdrawal-window]")).toHaveText(
        /plazo de desistimiento|empieza cuando/,
      );

      // CA-1: the reason is required.
      const opening = region.getByRole("group", { name: "Abrir un cambio o un desistimiento" });
      await opening.getByLabel(/Lavendel-Gesichtscreme/).fill("1");
      await opening.getByRole("button", { name: "Abrir el caso" }).click();
      await expect(opening.getByLabel("Motivo *")).toHaveAccessibleDescription(
        "Elige el motivo del cambio.",
      );
      await expectAccessible(page);
      await opening.getByLabel("Motivo *").selectOption("defective");
      await opening.getByLabel("Coste del envío de vuelta (CHF, opcional)").fill("8.50");
      await opening.getByRole("button", { name: "Abrir el caso" }).click();
      await expect(state).toHaveText("Cambio / devolución");

      const exchange = region.locator("[data-exchange]").last();
      await expect(exchange.locator("[data-exchange-status]")).toHaveText("Solicitado");
      await expect(exchange).toContainText(
        /Envío de vuelta pagado por la tienda: (CHF.8[.,]50|8[.,]50.CHF)/,
      );

      // CA-3: the unit goes back to its lot.
      const receiving = exchange.getByRole("group", { name: "Recibir el paquete devuelto" });
      await receiving.getByLabel(/^Qué pasa con 1 ×/).selectOption("restocked");
      await receiving.getByRole("button", { name: "Marcar como recibido" }).click();
      await expect(exchange.locator("[data-exchange-status]")).toHaveText("Recibido");
      await expect(exchange).toContainText("(Vuelve al stock)");

      // CA-4: the replacement leaves, paid by the shop, and the customer is told.
      const replacing = exchange.getByRole("group", { name: "Enviar la sustitución" });
      await replacing.getByLabel("Transportista *").fill("DHL");
      await replacing.getByLabel("Número de seguimiento").fill(`E2E-${Date.now()}`);
      await replacing.getByRole("button", { name: "Enviar la sustitución" }).click();
      await expect(exchange.locator("[data-exchange-status]")).toHaveText("Sustitución enviada");
      await expect(region.getByText("Sustitución de un cambio").last()).toBeVisible();
      const emails = region.getByRole("region", { name: "Emails del pedido" });
      await expect(emails.getByRole("link", { name: "Pedido en camino" }).first()).toBeVisible();
      await expectAccessible(page);

      // CA-2: closed, the order is delivered again.
      await exchange.getByRole("button", { name: "Cerrar el caso" }).click();
      await expect(exchange.locator("[data-exchange-status]")).toHaveText("Cerrado");
      await expect(state).toHaveText("Entregado");
    });
  });
});
