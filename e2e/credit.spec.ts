import { SEED_CUSTOMER_EMAIL, seedProduct, seedProductPaths } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

// F-045 phase 1: the credit ledger. The admin credits the seeded customer from the panel and the
// customer sees it in the account. Movements are never deleted: each run adds one.
const password = process.env.SEED_ADMIN_PASSWORD ?? "";
const hasSeed = process.env.DEPLOY_ENV !== "Production" && Boolean(password);
// The «Pagar» form, and the credit box in it, only exist with payments on (F-032).
const paymentsOn = process.env.PAYMENTS === "on";

test.describe("F-045 store credit", () => {
  test("the credit endpoints are closed without a session", async ({ page }) => {
    expect((await page.request.post("/api/credit-movements/adjust", { data: {} })).status()).toBe(
      401,
    );
    expect((await page.request.get("/api/credit-movements/balance?email=a@b.ch")).status()).toBe(
      401,
    );
  });

  test("CA-9, CA-8: a manual credit with its reason reaches the customer's account", async ({
    page,
    browser,
  }) => {
    test.skip(!hasSeed, "Needs the seeded test admin and customer (previews and CI only)");
    useToken(await adminSession(page));
    await withLock("seed-customer", async () => {
      const before = await api<{ balance: number }>(
        page.request,
        "get",
        `/api/credit-movements/balance?email=${encodeURIComponent(SEED_CUSTOMER_EMAIL)}`,
      );
      await visit(page, `/admin/collections/credit-movements?search=${SEED_CUSTOMER_EMAIL}`, {
        ready: (p) => p.getByRole("group", { name: "Nuevo ajuste" }),
      });
      const form = page.getByRole("group", { name: "Nuevo ajuste" });
      await expect(form.locator("[data-credit-balance]")).toHaveAttribute(
        "data-credit-balance",
        String(before.balance),
      );
      await expect(form.getByLabel("Email del cliente")).toHaveValue(SEED_CUSTOMER_EMAIL);
      await form.getByLabel("Importe (CHF)").fill("10.00");
      await form.getByRole("button", { name: "Guardar el ajuste" }).click();
      // The reason is required.
      await expect(form.getByLabel("Motivo *")).toHaveAccessibleDescription(
        "Explica el motivo del ajuste.",
      );
      await expectAccessible(page);
      await form.getByLabel("Motivo *").fill("Prueba E2E: paquete dañado");
      await form.getByRole("button", { name: "Guardar el ajuste" }).click();
      await expect(form.getByRole("status")).toContainText("Ajuste guardado");
      const after = before.balance + 1000;
      await expect(form.locator("[data-credit-balance]")).toHaveAttribute(
        "data-credit-balance",
        String(after),
      );
      await expectAccessible(page);

      // CA-8: the customer sees the balance and the movement.
      const context = await browser.newContext();
      const customer = await context.newPage();
      try {
        await visit(customer, "/en/account");
        await customer.getByLabel("Email").fill(SEED_CUSTOMER_EMAIL);
        await customer.getByLabel("Password").fill(password);
        await customer.getByRole("button", { name: "Sign in" }).click();
        const section = customer.getByRole("region", { name: "Store credit" });
        await expect(section.locator("[data-credit-balance]")).toHaveAttribute(
          "data-credit-balance",
          String(after),
        );
        await expect(section.getByText("Adjustment by the shop").first()).toBeVisible();
        // Deleting the account says how much would be lost.
        await expect(customer.locator("[data-delete-credit]")).toContainText("store credit");
        await expectAccessible(customer);

        // Phase 2, CA-4: the cart offers the credit, ticked; the guest's cart never does.
        if (paymentsOn) {
          await visit(customer, seedProductPaths.es, {
            ready: (p) => p.locator("#product[data-enhanced]"),
          });
          await customer.getByRole("button", { name: "Añadir al carrito" }).click();
          await expect(customer.locator("#product").getByRole("status")).toHaveText(
            "Añadido al carrito.",
          );
          await visit(customer, "/es/carrito", { ready: (p) => p.locator("#cart") });
          const box = customer.getByRole("checkbox", { name: /Usar mi saldo a favor/ });
          await expect(box).toBeChecked();
          await expect(box).toHaveAttribute("data-credit", String(after));
          await expect(box).toHaveAccessibleDescription(/Se descuenta en el pago/);
          await expectAccessible(customer);
          await customer
            .locator("[data-line]")
            .filter({ has: customer.getByRole("heading", { name: seedProduct.name.es }) })
            .getByRole("button", { name: "Eliminar" })
            .click();
          await expect(customer.locator("[data-line]")).toHaveCount(0);
        }
      } finally {
        await context.close();
      }
    });
  });
});
