import type { Locator, Page } from "@playwright/test";

import {
  SEED_CUSTOMER_EMAIL,
  SEED_LATE_ORDER_NUMBER,
  SEED_ORDER_NUMBER,
  seedProduct,
  seedProductPaths,
} from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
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

  test("CA-2, CA-4, D-6: signing up sends a link to choose the password, in the active language", async ({
    page,
  }, testInfo) => {
    await visit(page, "/de/konto/registrieren");
    await expect(page.getByRole("heading", { level: 1, name: "Konto erstellen" })).toBeVisible();
    // F-070 H-12: no password here; it is chosen from the email's link.
    await expect(page.getByLabel(/Passwort/)).toHaveCount(0);
    await expectAccessible(page);
    await page.getByLabel("E-Mail").fill(`${tag}@example.com`);
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(
      page.getByRole("main").getByRole("status").filter({ hasText: "Passwort" }),
    ).toBeVisible();

    // No account until the link is used: signing in finds nothing. Vercel sets the real IP, so
    // against a deployment every device shares one, and its limit of 5 failures (CA-5): once there.
    if (!process.env.BASE_URL || testInfo.project.name === "desktop-chrome") {
      await visit(page, "/en/account");
      await signIn(page, `${tag}@example.com`, "any-password-at-all");
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "The email or password is not correct.",
      );
    }

    // The link's page: the password needs 12 characters (CA-4, H-11), then the link is checked.
    await visit(page, "/en/account/verify?token=broken");
    await expect(
      page.getByRole("heading", { level: 1, name: "Choose your password" }),
    ).toBeVisible();
    const choose = page.getByLabel("New password");
    await expect(choose).toHaveAccessibleDescription(/At least 12 characters/);
    await choose.fill("too-short");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(choose).toHaveAccessibleDescription(/Use at least 12 characters\./);
    await expectAccessible(page);
    await choose.fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("expired");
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
    await page.getByLabel("New password").fill("a-long-enough-password");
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

  test("F-034 CA-6, F-061 CA-3: an overdue reservation asks in the account and leads to its page", async ({
    page,
  }) => {
    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await visit(page, "/en/account");
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      const order = page
        .locator("details")
        .filter({ has: page.locator(`[data-order="${SEED_LATE_ORDER_NUMBER}"]`) });
      await order.locator("summary").click();
      await expect(order.getByText("The latest date of your reservation has passed")).toBeVisible();
      await expect(order.getByRole("button", { name: /^Keep waiting/ })).toBeVisible();
      await expectAccessible(page);
      await order.getByRole("button", { name: /^Cancel and get my payment back/ }).click();
      // Only marked: nothing is chosen until it is confirmed there, and this test does not.
      await expect(page).toHaveURL(/\/en\/reservation\/[\w-]+\?choice=cancel$/);
      await expect(page.getByRole("radio", { name: "Cancel the reservation" })).toBeChecked();
      await expectAccessible(page);
      await visit(page, "/en/account");
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  });

  test("F-034 CA-1, CA-4, CA-5, CA-7, CA-8, CA-11: the account shows the orders and the customer data", async ({
    page,
  }) => {
    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await visit(page, "/en/account");
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      await expect(page.getByRole("heading", { level: 2, name: "My orders" })).toBeVisible();

      // CA-1: the sample order with its total and its parcel's tracking.
      const order = page.locator(`[data-order="${SEED_ORDER_NUMBER}"]`);
      await expect(order).toBeVisible();
      await expect(order.getByText(/^Total: CHF\s[\d.]+$/)).toBeVisible();
      await expect(order.getByText("99.00.000000.00000001")).toBeVisible();
      // CA-11: help, by email when the shop has one in Settings, or by the contact form.
      await expect(order.getByRole("link", { name: "Use the contact form" })).toBeVisible();
      const email = order.getByRole("link", { name: `Email us about order ${SEED_ORDER_NUMBER}` });
      if ((await email.count()) > 0) {
        await expect(email).toHaveAttribute(
          "href",
          new RegExp(`subject=Order%20${SEED_ORDER_NUMBER}`),
        );
      }
      await expectAccessible(page);

      // CA-4: the order back in the cart.
      await order.getByRole("button", { name: "Order again" }).click();
      await expect(order.getByRole("status")).toContainText(/added the products|fewer units/);
      await expect(order.getByRole("link", { name: "View your cart" })).toBeVisible();

      // CA-5: the language of the emails.
      await page.getByRole("main").getByLabel("Language", { exact: true }).selectOption("de");
      await page.getByRole("main").getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.getByRole("main").getByLabel("Language", { exact: true }).selectOption("en");
      await page.getByRole("main").getByRole("button", { name: "Save", exact: true }).click();

      // CA-7: the export, only with the session.
      const exported = await page.request.get("/api/account/export");
      expect(exported.headers()["content-disposition"]).toMatch(/^attachment/);
      const data = (await exported.json()) as {
        profile: { email: string };
        orders: { number: string }[];
      };
      expect(data.profile.email).toBe(SEED_CUSTOMER_EMAIL);
      expect(data.orders.map((own) => own.number)).toContain(SEED_ORDER_NUMBER);

      // CA-8: deleting asks for the account's own email (the deletion itself: integration test).
      await page.getByLabel("Type your email to confirm").fill(`not-${SEED_CUSTOMER_EMAIL}`);
      await page.getByRole("button", { name: "Delete my account for good" }).click();
      await expect(page.getByLabel("Type your email to confirm")).toHaveAccessibleDescription(
        "The email does not match your account's.",
      );
      await expectAccessible(page);

      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      expect((await page.request.get("/api/account/export")).status()).toBe(401);
    });
  });

  test("F-034 CA-2: the account adds, edits, chooses the default and deletes addresses", async ({
    page,
  }) => {
    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await visit(page, "/en/account");
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      const section = page.getByRole("region", { name: "My addresses" });
      await expect(section).toBeVisible();
      // Start from no addresses, whatever an earlier run left.
      const saved = section.locator("[data-address]");
      for (let left = await saved.count(); left > 0; left -= 1) {
        await saved
          .first()
          .getByRole("button", { name: /^Delete/ })
          .click();
        await expect(saved).toHaveCount(left - 1);
      }
      await expect(section.getByText("You have not saved any address yet.")).toBeVisible();

      // An incomplete address: every wrong field is named and described.
      const add = section.getByRole("region", { name: "Add an address" });
      await add.getByRole("button", { name: "Save address" }).click();
      await expect(add.getByRole("alert")).toContainText("Please check 5 fields:");
      await expect(add.getByLabel("Full name")).toBeFocused();
      await expect(add.getByLabel("Full name")).toHaveAccessibleDescription(
        "This field is required.",
      );
      await expectAccessible(page);

      const fill = async (where: Locator, line1: string) => {
        await where.getByLabel("Full name").fill("Ana Muster");
        await where.getByLabel("Street and number").fill(line1);
        await where.getByLabel("Postcode").fill("3000");
        await where.getByLabel("City").fill("Bern");
        await where.getByLabel("Country").selectOption("CH");
        await where.getByRole("button", { name: "Save address" }).click();
      };
      await fill(add, "Bahnhofweg 9");
      await expect(saved).toHaveCount(1);
      await expect(saved.first()).toContainText("Default");
      await expect(saved.first()).toContainText("Switzerland");

      // A second one, then made the default.
      await expect(add.getByRole("status")).toHaveText("Address saved.");
      await expect(add.getByLabel("Full name")).toHaveValue("");
      await fill(add, "Marktgasse 1");
      await expect(saved).toHaveCount(2);
      await section.getByRole("button", { name: /^Use as default/ }).click();
      await expect(saved.first()).toContainText("Marktgasse 1");
      await expect(saved.first()).toContainText("Default");

      // Edited in place.
      const first = saved.first();
      await first.locator("summary").click();
      await first.getByLabel("City").fill("Thun");
      await first.getByRole("button", { name: "Save address" }).click();
      await expect(first.getByRole("status")).toHaveText("Address saved.");
      await expect(first.locator("address")).toContainText("3000 Thun");
      await expectAccessible(page);

      // CA-7: in the export.
      const data = (await (await page.request.get("/api/account/export")).json()) as {
        addresses: { line1: string; isDefault: boolean }[];
      };
      expect(data.addresses).toEqual([
        expect.objectContaining({ line1: "Marktgasse 1", isDefault: true }),
        expect.objectContaining({ line1: "Bahnhofweg 9", isDefault: false }),
      ]);

      // Deleting the default leaves the other as the default.
      await first.getByRole("button", { name: /^Delete/ }).click();
      await expect(saved).toHaveCount(1);
      await expect(saved.first()).toContainText("Bahnhofweg 9");
      await expect(saved.first()).toContainText("Default");
      await saved
        .first()
        .getByRole("button", { name: /^Delete/ })
        .click();
      await expect(saved).toHaveCount(0);

      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  });

  test("F-034 CA-3: the heart saves a product to the wishlist, which the account lists", async ({
    page,
  }) => {
    // The seed product only exists on previews and in CI, as the sample article of the blog.
    test.skip(process.env.DEPLOY_ENV === "Production", "needs the seeded sample product");
    const heart = page.getByRole("button", {
      name: `Save ${seedProduct.name.en} to your wishlist`,
    });
    // Without a session the heart leads to the sign-in form.
    await visit(page, seedProductPaths.en, { ready: (p) => p.locator("#product[data-enhanced]") });
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    await withLock("seed-customer", async () => {
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      // Back on the product page (the sign-in URL also names it, in `next`).
      await expect(page).toHaveURL((url) => url.pathname === seedProductPaths.en);
      // Start from an empty list, whatever an earlier run left.
      await visit(page, "/en/account");
      const saved = page.locator("[data-wish]");
      for (let left = await saved.count(); left > 0; left -= 1) {
        await saved.first().getByRole("button").click();
        await expect(saved).toHaveCount(left - 1);
      }

      await visit(page, seedProductPaths.en, {
        ready: (p) => p.locator("#product[data-enhanced]"),
      });
      await expect(heart).toHaveAttribute("aria-pressed", "false");
      await heart.click();
      await expect(heart).toHaveAttribute("aria-pressed", "true");
      await expectAccessible(page);

      await visit(page, "/en/account");
      const wish = page.locator("[data-wish]");
      await expect(wish).toHaveCount(1);
      await expect(wish.getByRole("link", { name: seedProduct.name.en })).toBeVisible();
      await expectAccessible(page);
      await wish
        .getByRole("button", { name: `Remove ${seedProduct.name.en} from the list` })
        .click();
      await expect(page.locator("[data-wish]")).toHaveCount(0);
      await expect(page.getByText(/Save the products you like here/)).toBeVisible();

      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  });

  test("F-063 CA-1…CA-6: «Tell me when it's back» on a sold-out variant, one email on restock", async ({
    page,
  }) => {
    test.skip(!hasTestCustomer, "Needs the seeded test customer (previews and CI only)");
    test.setTimeout(180_000);
    // A published product without stock, created as the test admin.
    useToken(await adminSession(page));
    const t = texts({ es: "Jabón de avena", en: "Oat soap", de: "Haferseife" }, tag);
    const media = await uploadPhoto(page.request, `Foto ${tag}`);
    const category = await createTaxonomy(
      page.request,
      "categories",
      texts({ es: "Avisos", en: "Notices", de: "Hinweise" }, tag),
    );
    const soap = await createProduct(page.request, t, [category], media, [{ price: 9 }]);
    const productUrl = `/en/products/${t.slug.en}`;
    const ask = page.getByRole("button", { name: "Tell me when it's back" });
    const cancel = page.getByRole("button", { name: "Cancel the notice" });

    // CA-1: without a session the button leads to sign-in, then back to the product.
    await expect(async () => {
      await visit(page, productUrl, { ready: (p) => p.locator("#product[data-enhanced]") });
      await expect(ask).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await ask.click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await withLock("seed-customer", async () => {
      await signIn(page, SEED_CUSTOMER_EMAIL, password);
      await expect(page).toHaveURL((url) => url.pathname === productUrl);
      await page.locator("#product[data-enhanced]").waitFor();
      await ask.click();
      await expect(page.getByRole("status").filter({ hasText: "we'll tell you" })).toBeVisible();
      await expect(cancel).toBeVisible();
      await expectAccessible(page);

      // CA-6: the account lists it as pending.
      await visit(page, "/en/account");
      const notice = page.locator("[data-notice]").filter({ hasText: t.name.en });
      await expect(notice).toContainText("Pending");
      await expectAccessible(page);

      // CA-4, CA-5: a new lot sends one email and closes the notice.
      const since = new Date().toISOString();
      await api(page.request, "post", "/api/lots/receive", {
        variant: soap.variants[0],
        code: `L-${tag}`,
        quantity: 2,
      });
      const { docs } = await api<{ docs: { template: string; locale: string }[] }>(
        page.request,
        "get",
        `/api/emails?depth=0&where[template][equals]=restock&where[to][equals]=${SEED_CUSTOMER_EMAIL}&where[createdAt][greater_than_equal]=${since}`,
      );
      expect(docs).toHaveLength(1);
      await visit(page, "/en/account");
      await expect(notice).toContainText("Sent on");
      await expect(notice.getByRole("button")).toHaveCount(0);

      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  });
});
