import type { Page } from "@playwright/test";

import { SEED_CUSTOMER_EMAIL, seedProduct, seedProductPaths } from "../scripts/seed-data";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

// F-007: customer accounts. The verification and reset links travel by email, which the tests
// cannot read: the integration tests follow them against the database. Here, the pages and the
// seeded, verified test customer (previews and CI only, like the test admin).
const password = process.env.SEED_ADMIN_PASSWORD ?? "";
const hasTestCustomer = process.env.DEPLOY_ENV !== "Production" && Boolean(password);

/** Each test is its own visitor, so the limits per IP (CA-5) never mix runs or devices. */
async function asVisitor(page: Page, tag: string) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${tag.length}-${tag}` });
}

async function signIn(page: Page, email: string, secret: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("F-007 customer accounts", () => {
  let tag = "";
  test.beforeEach(async ({ page }, info) => {
    tag = `${info.project.name.replace(/[^a-z]/g, "")}${Date.now()}`;
    await asVisitor(page, tag);
  });

  test("CA-1, CA-10: the sign-in page explains its errors and links to the other pages", async ({
    page,
  }) => {
    await visit(page, "/en/account");
    await expect(page.getByRole("heading", { level: 1, name: "My account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Forgot your password?" })).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Sign in" }).click();
    const email = page.getByLabel("Email");
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription("Enter a valid email, like name@example.com.");
    await expect(page.getByLabel("Password")).toHaveAccessibleDescription(
      "This field is required.",
    );
    await expectAccessible(page);

    // A wrong password says so, without telling whether the account exists.
    await signIn(page, `${tag}@example.com`, "wrong");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "The email or password is not correct.",
    );
  });

  test("CA-2, CA-4, D-6: signing up asks to confirm the email, in the active language", async ({
    page,
  }) => {
    await visit(page, "/de/konto/registrieren");
    await expect(page.getByRole("heading", { level: 1, name: "Konto erstellen" })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel("E-Mail").fill(`${tag}@example.com`);
    await page.getByLabel("Neues Passwort").fill("a");
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(
      page.getByRole("main").getByRole("status").filter({ hasText: "E-Mail" }),
    ).toBeVisible();

    // Not confirmed yet: signing in waits for the link.
    await visit(page, "/en/account");
    await signIn(page, `${tag}@example.com`, "a");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("confirm your email");
  });

  test("CA-3, D-5: asking for a reset link never says whether the account exists", async ({
    page,
  }) => {
    await visit(page, "/es/cuenta/recuperar");
    await expectAccessible(page);
    await page.getByLabel("Email").fill(`${tag}@example.com`);
    await page.getByRole("button", { name: "Enviar el enlace" }).click();
    await expect(
      page.getByRole("main").getByRole("status").filter({ hasText: "Si hay una cuenta" }),
    ).toBeVisible();

    await visit(page, "/en/account/reset?token=broken");
    await page.getByLabel("New password").fill("new");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "This link has expired or was already used. Please ask for another one.",
    );
  });

  test("CA-1, CA-6, CA-9, D-9: a customer signs in, keeps the cart, never reaches the admin and signs out", async ({
    page,
  }) => {
    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await visit(page, seedProductPaths.es, {
        ready: (p) => p.locator("#product[data-enhanced]"),
      });
      await page.getByRole("button", { name: "Añadir al carrito" }).click();
      await expect(page.locator("#product").getByRole("status")).toHaveText("Añadido al carrito.");

      await visit(page, "/en/account?next=/es/carrito");
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      await expect(page).toHaveURL(/\/es\/carrito$/);
      await expect(
        page.locator("[data-line]").filter({
          has: page.getByRole("heading", { name: seedProduct.name.es }),
        }),
      ).toBeVisible();

      await visit(page, "/en/account");
      await expect(page.getByText(`You are signed in as ${SEED_CUSTOMER_EMAIL}.`)).toBeVisible();
      await expectAccessible(page);

      // CA-6: a customer is nobody to the admin panel and its API.
      const me = await page.request.get("/api/users/me");
      expect(((await me.json()) as { user: unknown }).user).toBeNull();

      await visit(page, "/en/account");
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  });
});
