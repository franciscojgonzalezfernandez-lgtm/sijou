import type { Page } from "@playwright/test";

import {
  SEED_CUSTOMER_EMAIL,
  SEED_PAYMENT_ORDER_NUMBER,
  SEED_PAYMENT_TOKEN,
} from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const password = process.env.SEED_ADMIN_PASSWORD ?? "";
// The seeded payment and customer exist only where the seed runs (previews, CI and local).
const hasSeed = process.env.DEPLOY_ENV !== "Production" && Boolean(password);

async function signIn(page: Page) {
  await page.getByLabel("Email").fill(SEED_CUSTOMER_EMAIL);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

// F-042 phase 2: the payment of a dearer edit. Credit, the webhook and the 7-day revert are
// covered by `src/lib/order-edits.integration.test.ts`; here, the pages around it.
test.describe("F-042 pending payments", () => {
  test("D-12: a link that is not a payment is a 404", async ({ page }) => {
    expect((await page.request.get(`/es/pagar/${"x".repeat(43)}`)).status()).toBe(404);
  });

  test("D-11: the panel's payment endpoints are closed without a session", async ({ page }) => {
    expect((await page.request.get("/api/orders/1/payments")).status()).toBe(401);
    expect(
      (
        await page.request.post("/api/orders/1/payments/close", { data: { paymentId: 1 } })
      ).status(),
    ).toBe(401);
    expect((await page.request.get("/api/order-payments")).status()).toBe(403);
  });

  test("D-12: the payment page shows what is left to pay, in each language", async ({ page }) => {
    test.skip(!hasSeed, "Needs the seeded payment (not in production)");
    await visit(page, `/es/pagar/${SEED_PAYMENT_TOKEN}`);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `Diferencia del pedido ${SEED_PAYMENT_ORDER_NUMBER}`,
      }),
    ).toBeVisible();
    await expect(page.locator("[data-pay-amount]")).toContainText(/12[.,]50/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expectAccessible(page);

    await visit(page, `/de/bezahlen/${SEED_PAYMENT_TOKEN}?done=1`);
    await expect(page.locator('[data-pay-state="processing"]')).toBeVisible();
  });

  test("D-15: the account shows the payment with its «Pagar» link", async ({ page }) => {
    test.skip(!hasSeed, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await visit(page, "/en/account");
      await signIn(page);
      const box = page.locator("[data-open-payments]");
      await expect(box).toContainText(SEED_PAYMENT_ORDER_NUMBER);
      await expect(box).toContainText(/12[.,]50/);
      const pay = box.getByRole("link", {
        name: `Pay the difference for order ${SEED_PAYMENT_ORDER_NUMBER}`,
      });
      await expect(pay).toHaveAttribute("href", `/en/pay/${SEED_PAYMENT_TOKEN}`);
      await expectAccessible(page);
    });
  });

  test("D-11 (F-040 CA-9): «Pendientes de pago» lists it apart from the orders", async ({
    page,
  }) => {
    test.skip(!hasSeed, "Needs the seeded payment (not in production)");
    await adminSession(page);
    await visit(page, "/admin/collections/order-payments", {
      ready: (p) => p.locator(".collection-list"),
    });
    await expect(page.getByRole("heading", { level: 1, name: "Pendientes de pago" })).toBeVisible();
    await expect(page.locator(".collection-list")).toContainText(SEED_CUSTOMER_EMAIL);
    await expectAccessible(page);
  });
});
