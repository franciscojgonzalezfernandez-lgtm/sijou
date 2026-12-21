import { SEED_EXCHANGE_ORDER_NUMBER } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
// The seeded delivered order exists only where the seed runs (previews, CI and local).
const hasSeed = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

// F-043: refunds. The refund through Stripe's sandbox runs in `checkout.spec.ts`, on an order
// paid there; here, what needs no payment: the closed endpoints and the form's own checks.
test.describe("F-043 refunds", () => {
  test("the refund endpoints are closed without a session", async ({ page }) => {
    for (const path of ["/api/orders/1/refunds", "/api/orders/1/refunds/shortage"]) {
      expect((await page.request.post(path, { data: {} })).status(), path).toBe(401);
    }
  });

  test("CA-1: the form proposes the units' value and refuses more than is left", async ({
    page,
  }) => {
    test.skip(!hasSeed, "Needs the seeded delivered order (not in production)");
    useToken(await adminSession(page));
    await withLock("seed-exchange-order", async () => {
      const found = await api<{ docs: { id: number; total: number; refunded: number }[] }>(
        page.request,
        "get",
        `/api/orders?where[number][equals]=${SEED_EXCHANGE_ORDER_NUMBER}&depth=0`,
      );
      const order = found.docs[0]!;
      await visit(page, `/admin/collections/orders/${order.id}`, {
        ready: (p) => p.getByRole("group", { name: "Reembolsar" }),
      });
      const region = page.getByRole("region", { name: `Pedido ${SEED_EXCHANGE_ORDER_NUMBER}` });
      const form = region.getByRole("group", { name: "Reembolsar" });
      await form
        .getByLabel(/^Unidades de /)
        .first()
        .fill("1");
      await form.getByLabel("Devolver al stock").first().check();
      await expect(form.getByLabel("Lote").first()).toHaveValue("");
      await expect(form.getByRole("button", { name: /^Reembolsar .*\d/ })).toBeEnabled();
      await expectAccessible(page);

      // More than the order's total: refused before Stripe is asked.
      await form.getByLabel("Importe (CHF)").fill(String(order.total / 100 + 1));
      await form.getByRole("button", { name: /^Reembolsar .*\d/ }).click();
      await expect(form.getByLabel("Importe (CHF)")).toHaveAccessibleDescription(
        /Como máximo quedan/,
      );
      await expectAccessible(page);
      const after = await api<{ refunded: number }>(
        page.request,
        "get",
        `/api/orders/${order.id}?depth=0`,
      );
      expect(after.refunded).toBe(order.refunded);
    });
  });
});
