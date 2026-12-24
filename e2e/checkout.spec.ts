import type { FrameLocator, Page } from "@playwright/test";
import Stripe from "stripe";

import { SEED_CUSTOMER_EMAIL } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  PROPAGATION,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";
import { manageOrder, refundOneUnit } from "./order-management";

// F-032: the checkout, against Stripe's test mode (constitution V). Needs the seeded test admin
// (it makes its own products) and the sandbox keys; without them the payment tests skip.
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);
const hasStripe = Boolean(
  process.env.STRIPE_SECRET_KEY &&
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
  process.env.STRIPE_WEBHOOK_SECRET &&
  process.env.PAYMENTS === "on",
);

const inCart = { ready: (p: Page) => p.locator("#cart") };
// A client navigation keeps the page it leaves for a moment: only the visible total counts.
const total = (page: Page) => page.locator("[data-total]:visible").last();
/** Stripe's own form: never audited with axe (CA-9) and filled like a customer would. */
const STRIPE_FRAME = "[data-stripe-checkout] iframe";
const stripeForm = (page: Page): FrameLocator => page.frameLocator(STRIPE_FRAME).first();

async function addFromPage(page: Page, slug: string, name: string, quantity: number) {
  await expect(async () => {
    await visit(page, `/es/productos/${slug}`, {
      ready: (p) => p.locator("#product[data-enhanced]"),
    });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  }).toPass(PROPAGATION);
  await page.getByRole("spinbutton", { name: "Cantidad" }).fill(String(quantity));
  await page.getByRole("button", { name: "Añadir al carrito" }).click();
  await expect(page.locator("#product").getByRole("status")).toHaveText("Añadido al carrito.");
  await expect(page).toHaveTitle(new RegExp(name));
}

/** A product of this test with stock, so parallel devices never fight for the same units. */
async function makeProduct(page: Page, tag: string, price: number) {
  const token = await adminSession(page);
  // eslint-disable-next-line react-hooks/rules-of-hooks -- an API token setter, not a React hook
  useToken(token);
  const request = page.request;
  const category = texts({ es: "Pago", en: "Pay", de: "Kasse" }, tag);
  const cream = texts({ es: "Crema de pago", en: "Pay cream", de: "Kassencreme" }, tag);
  const categoryId = await createTaxonomy(request, "categories", category);
  const media = await uploadPhoto(request, `Foto ${tag}`);
  const made = await createProduct(request, cream, [categoryId], media, [{ price }]);
  await api(request, "post", "/api/lots/receive", {
    variant: made.variants[0],
    code: `P-${tag}`,
    quantity: 5,
  });
  return { ...cream, variantId: made.variants[0] as number };
}

async function chooseSwitzerland(page: Page) {
  await page.getByLabel("País de envío").selectOption("CH");
  await page.getByRole("button", { name: "Calcular el envío" }).click();
  await expect(page.locator("#cart").getByRole("status").first()).toContainText("Envío a Suiza");
}

/**
 * F-033: what Stripe's event destination (or `stripe listen`) does after a payment: a signed
 * `checkout.session.completed` for the session. The server reads the real session from Stripe.
 * Delivered twice, to show the second one changes nothing (CA-2).
 */
async function deliverPaymentEvent(page: Page, sessionId: string) {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? new URL(page.url()).origin).replace(/\/$/, "");
  const body = JSON.stringify({
    id: `evt_e2e_${sessionId.slice(-24)}`,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: "paid",
        metadata: { site },
      },
    },
  });
  const signature = new Stripe(process.env.STRIPE_SECRET_KEY!).webhooks.generateTestHeaderString({
    payload: body,
    secret: process.env.STRIPE_WEBHOOK_SECRET!,
  });
  const results: string[] = [];
  for (let i = 0; i < 2; i += 1) {
    const response = await page.request.post("/api/webhooks/stripe", {
      data: body,
      headers: { "stripe-signature": signature, "content-type": "application/json" },
    });
    expect(response.status()).toBe(200);
    results.push(((await response.json()) as { result: string }).result);
  }
  return results;
}

/**
 * Fills Stripe's embedded form like a customer: contact, a Swiss address, then «Tarjeta» among
 * the payment methods and Stripe's published test card (4242…).
 */
async function payWithTestCard(page: Page, { knownEmail = false } = {}) {
  // A step that Stripe changed should fail soon, with its name, not at the end of the test.
  page.setDefaultTimeout(30_000);
  const form = stripeForm(page);
  // F-060 D-3: with a reservation the email is the account's and Stripe does not ask for it.
  if (!knownEmail) {
    await form.getByRole("textbox", { name: "Correo electrónico" }).fill("compra@example.test");
  }
  await form.getByRole("textbox", { name: "Nombre completo" }).fill("Ana Prueba");
  // Stripe suggests addresses while typing; the test types its own, field by field.
  await form.locator("#shippingAddressLine1").fill("Bahnhofstrasse 1");
  // Stripe suggests addresses over the form while typing. Taking one closes the list; the
  // postcode and the city are typed anyway, so the test does not depend on the suggestion.
  const suggestion = form.getByRole("option", { name: /Zürich/ }).first();
  const suggested = await suggestion.waitFor({ timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  if (suggested) await suggestion.click();
  await form.locator("#shippingPostalCode").fill("8001");
  await form.locator("#shippingLocality").fill("Zürich");
  // With several payment methods (TWINT shows by country) Stripe lists them and the card has to
  // be picked; with the card alone its fields are already there. Each method has a button for
  // keyboards and screen readers, with no size of its own.
  const cardNumber = form.getByRole("textbox", { name: "Número de la tarjeta" });
  const pickCard = form.getByTestId("card-accordion-item-button");
  await cardNumber.or(pickCard).first().waitFor({ state: "attached" });
  if (!(await cardNumber.isVisible())) await pickCard.dispatchEvent("click");
  await cardNumber.fill("4242 4242 4242 4242");
  await form.getByRole("textbox", { name: "Fecha de expiración" }).fill("12 / 34");
  await form.getByRole("textbox", { name: /CVC/ }).fill("123");
  // With Link on, Stripe offers to save the details and, depending on where the browser is (the
  // CI runners), ticks it by itself; ticked, it asks for a phone number before paying.
  const saveWithLink = form.getByRole("checkbox", { name: /Link/ });
  if ((await saveWithLink.count()) > 0 && (await saveWithLink.first().isChecked())) {
    // Like the button below, it can sit outside what the iframe shows: the keyboard reaches it.
    await saveWithLink.first().focus();
    await saveWithLink.first().press("Space");
    await expect(saveWithLink.first()).not.toBeChecked();
  }
  // On a phone the button can sit below what the iframe shows: the keyboard reaches it anyway.
  const submit = form.getByTestId("hosted-payment-submit-button");
  await submit.focus();
  await submit.press("Enter");
}

/**
 * «Pagar» until the payment page opens. The shipping zones are one setting for the whole shop and
 * other tests rewrite them while this one runs; a session opened a moment before such a change is
 * rightly not shown (D-5) and the customer is back on the cart, where «Pagar» opens a new one.
 */
async function openPayment(page: Page) {
  await expect(async () => {
    await page.getByRole("button", { name: "Pagar" }).click();
    await expect(page).toHaveURL(/\/es\/pago$/, { timeout: 10_000 });
    // The address can change a moment before the page that comes back says otherwise.
    await expect(page.getByRole("heading", { level: 1, name: "Pago" })).toBeVisible({
      timeout: 10_000,
    });
  }).toPass({ timeout: 60_000 });
}

test.describe("F-032 checkout", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("without a session the payment page goes back to the cart", async ({ page }) => {
    await visit(page, "/es/pago", inCart);
    await expect(page).toHaveURL(/\/es\/carrito/);
    await visit(page, "/de/kasse", inCart);
    await expect(page).toHaveURL(/\/de\/warenkorb/);
  });

  test("the checkout pages are kept out of search engines", async ({ request }) => {
    const robots = await (await request.get("/robots.txt")).text();
    // Outside an indexable production everything is closed; there the three paths are listed.
    if (!/Disallow: \/\s*$/m.test(robots)) {
      for (const path of ["/en/checkout", "/de/kasse", "/es/pago"]) {
        expect(robots).toContain(`Disallow: ${path}`);
      }
    }
  });

  test.describe("with Stripe in test mode", () => {
    test.skip(!hasStripe, "needs the Stripe sandbox keys");

    test("CA-2, CA-3, CA-7, CA-10: cart → pay with a test card → confirmation, cart emptied", async ({
      page,
    }, testInfo) => {
      // Stripe's form answers «Something went wrong» in Playwright's WebKit build for Linux (the
      // CI runners). It loads in WebKit on macOS, where this test pays too, and in Chromium.
      test.skip(
        testInfo.project.name === "mobile-safari" && process.platform === "linux",
        "Stripe's embedded form does not load in WebKit on Linux",
      );
      test.setTimeout(240_000);
      const tag = `${testInfo.project.name}-${Date.now()}`;
      const cream = await makeProduct(page, tag, 24.9);
      await addFromPage(page, cream.slug.es, cream.name.es, 2);
      await visit(page, "/es/carrito", inCart);
      await chooseSwitzerland(page);
      const cartTotal = await total(page).innerText();

      await openPayment(page);
      await expect(page.getByRole("heading", { level: 1, name: "Pago" })).toBeVisible();
      // CA-10: this build talks to Stripe's test mode and says so.
      await expect(page.locator("[data-test-mode]")).toContainText("Modo de prueba");
      // CA-2: the amount is the server's, the same the cart showed.
      await expect(total(page)).toHaveText(cartTotal);
      await expect(page.getByRole("region", { name: "Resumen del pedido" })).toContainText(
        `${cream.name.es} × 2`,
      );
      await expect(page.locator("[data-stripe-checkout][data-state=ready]")).toBeVisible({
        timeout: 30_000,
      });
      // CA-9: everything that is not Stripe's iframe passes axe.
      await expectAccessible(page, [STRIPE_FRAME]);

      await payWithTestCard(page);
      await expect(page).toHaveURL(/\/es\/pago\/confirmacion\?session_id=cs_test_/, {
        timeout: 60_000,
      });
      await expect(total(page)).toHaveText(cartTotal);
      await expect(page.getByText("c•••@example.test")).toBeVisible();

      await test.step("F-033: the payment event creates the order, once", async () => {
        const sessionId = new URL(page.url()).searchParams.get("session_id")!;
        // `stripe listen` may have delivered Stripe's own event first: then both are duplicates.
        const results = await deliverPaymentEvent(page, sessionId);
        expect(["created", "duplicate"]).toContain(results[0]);
        expect(results[1]).toBe("duplicate");

        await page.reload();
        await expect(page.locator("[data-outcome]")).toHaveAttribute("data-outcome", "paid");
        const number = await page.locator("[data-order-number]").getAttribute("data-order-number");
        expect(number).toMatch(/^SJ-\d{4}-\d{6}$/);
        await expectAccessible(page);

        // CA-3, CA-4: one order in the panel, with its line, and the stock went down by two.
        const orders = await api<{
          docs: { number: string; status: string; lines: { quantity: number }[] }[];
        }>(page.request, "get", `/api/orders?where[stripeSessionId][equals]=${sessionId}&depth=0`);
        expect(orders.docs).toHaveLength(1);
        expect(orders.docs[0]).toMatchObject({ number, status: "paid" });
        expect(orders.docs[0]?.lines.map((line) => line.quantity)).toEqual([2]);
        const lots = await api<{ docs: { quantityAvailable: number }[] }>(
          page.request,
          "get",
          `/api/lots?where[variant][equals]=${cream.variantId}&depth=0`,
        );
        expect(lots.docs.reduce((sum, lot) => sum + lot.quantityAvailable, 0)).toBe(3);
      });

      const number = await page.locator("[data-order-number]").getAttribute("data-order-number");
      await test.step("F-040: the admin prepares, ships and delivers the order", async () => {
        await manageOrder(page, number!, cream.name.es, email!);
      });

      await test.step("F-043: one unit refunded through Stripe, back to its lot", async () => {
        await refundOneUnit(page, number!, cream.name.es, "24.90");
        const lots = await api<{ docs: { quantityAvailable: number }[] }>(
          page.request,
          "get",
          `/api/lots?where[variant][equals]=${cream.variantId}&depth=0`,
        );
        expect(lots.docs.reduce((sum, lot) => sum + lot.quantityAvailable, 0)).toBe(4);
      });

      // F-033 CA-9: the cart is empty after the payment.
      await visit(page, "/es/carrito", inCart);
      await expect(page.getByText("Tu carrito está vacío.")).toBeVisible();
    });

    test("CA-8: leaving the payment keeps the cart; CA-1: a price change sends back with a notice", async ({
      page,
    }, testInfo) => {
      test.setTimeout(240_000);
      const tag = `${testInfo.project.name}-back-${Date.now()}`;
      const cream = await makeProduct(page, tag, 30);
      await addFromPage(page, cream.slug.es, cream.name.es, 1);
      await visit(page, "/es/carrito", inCart);
      await chooseSwitzerland(page);

      await test.step("CA-8: back from the payment page, the cart is intact", async () => {
        await openPayment(page);
        await page.getByRole("link", { name: "Volver al carrito" }).click();
        // Stripe's form is still loading in its iframe while the browser leaves the page.
        await expect(page).toHaveURL(/\/es\/carrito$/, { timeout: 20_000 });
        await expect(page.locator("[data-line]")).toHaveCount(1);
        await expect(page.getByRole("spinbutton")).toHaveValue("1");
      });

      await test.step("CA-1: the price changes in the panel before «Pagar»", async () => {
        await api(page.request, "patch", `/api/variants/${cream.variantId}`, { price: 33 });
        await page.getByRole("button", { name: "Pagar" }).click();
        await expect(page).toHaveURL(/\/es\/carrito\?changed=1$/);
        await expect(page.locator("[data-cart-notice=changed]")).toHaveText(
          "Tu carrito ha cambiado. Revísalo antes de pagar.",
        );
        await expect(page.locator("[data-line]")).toContainText("El precio ha cambiado");
        await expectAccessible(page);
        // The customer has now seen the new price: paying goes through.
        await openPayment(page);
        await expect(total(page)).toContainText("41,50");
      });
    });

    test("D-6: without JavaScript «Pagar» reaches the payment page, which says what it needs", async ({
      browser,
    }, testInfo) => {
      test.setTimeout(240_000);
      const setup = await browser.newPage();
      const tag = `${testInfo.project.name}-nojs-${Date.now()}`;
      const cream = await makeProduct(setup, tag, 20);
      await setup.close();

      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      await expect(async () => {
        // Without JavaScript axe cannot run in the page: the tests above audit the same pages.
        // eslint-disable-next-line no-restricted-syntax
        const response = await page.goto(`/es/productos/${cream.slug.es}`);
        expect(response?.status()).toBe(200);
      }).toPass(PROPAGATION);
      await page.getByRole("button", { name: "Añadir al carrito" }).click();
      await expect(page).toHaveURL(/\/es\/carrito/);
      await openPayment(page);
      // The notice is in a <noscript>, which a browser automated with scripts off does not
      // lay out: the test reads it in the page the server sent.
      await expect(page.getByRole("heading", { level: 1, name: "Pago" })).toBeVisible();
      expect(await page.content()).toContain("El pago necesita JavaScript.");
      // F-053 CA-3: the terms and the privacy policy, linked before paying, with no checkbox.
      await expect(page.getByRole("link", { name: "condiciones generales" })).toHaveAttribute(
        "href",
        "/es/paginas/muestra-condiciones",
      );
      await expect(page.getByRole("link", { name: "política de privacidad" })).toHaveAttribute(
        "href",
        "/es/paginas/muestra-privacidad",
      );
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await context.close();
    });
  });
});

test.describe("F-060 reservations", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin and customer (previews and local only)");

  test("CA-1…CA-9, CA-14: reserve with an account, pay once, two orders, and the lot serves it", async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000);
    const tag = `${testInfo.project.name}-res-${Date.now()}`;
    await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${tag.length}-${tag}` });

    useToken(await adminSession(page));
    const request = page.request;
    const category = texts({ es: "Reservas", en: "Reservations", de: "Reservierungen" }, tag);
    const balm = texts({ es: "Bálsamo", en: "Balm", de: "Balsam" }, tag);
    const media = await uploadPhoto(request, `Foto ${tag}`);
    const made = await createProduct(
      request,
      balm,
      [await createTaxonomy(request, "categories", category)],
      media,
      [
        { size: "50 ml", price: 10 },
        { size: "100 ml", price: 18 },
      ],
    );
    const [small, large] = made.variants as [number, number];
    await api(request, "patch", `/api/products/${made.id}?locale=es`, {
      restockBy: "2099-04-01T12:00:00.000Z",
    });

    await test.step("CA-1: the shop sets the latest date in the panel", async () => {
      const field = page.getByLabel("Fecha máxima de reposición");
      await visit(page, `/admin/collections/products/${made.id}`, { ready: () => field });
      await expect(field).toHaveValue("2099-04-01");
    });

    await test.step("F-021 CA-4: the listing says it can be reserved", async () => {
      await expect(async () => {
        await visit(page, `/es/${category.slug.es}`);
        await expect(page.getByText("Se puede reservar")).toBeVisible();
      }).toPass(PROPAGATION);
    });
    await api(request, "post", "/api/lots/receive", {
      variant: small,
      code: `R-${tag}`,
      quantity: 2,
    });

    const block = page.locator("#product");
    const reserve = page.getByRole("button", { name: "Reservar" });
    await test.step("CA-2, CA-14: the page offers «Reservar» with its date, and BackOrder", async () => {
      await expect(async () => {
        await visit(page, `/es/productos/${balm.slug.es}`, {
          ready: (p) => p.locator("#product[data-enhanced]"),
        });
        await expect(page.getByRole("button", { name: "Añadir al carrito" })).toBeVisible();
      }).toPass(PROPAGATION);
      const data = await page.locator('script[type="application/ld+json"]').allTextContents();
      expect(data.join()).toContain("https://schema.org/BackOrder");
      await page.getByRole("radio", { name: /100 ml/ }).check({ force: true });
      await expect(reserve).toBeVisible();
      await expect(
        block
          .locator("[data-panel]")
          .getByText(/Te lo enviamos como muy tarde el .*2099/)
          .filter({ visible: true }),
      ).toHaveCount(1);
      await expectAccessible(page);
    });

    await test.step("CA-4: without a session, the sign-in page explains it", async () => {
      await reserve.click();
      await expect(page).toHaveURL(/\/es\/cuenta\?reserve=1/);
      await expect(
        page.getByText("Para reservar hace falta una cuenta con el email verificado."),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Crear una cuenta" })).toHaveAttribute(
        "href",
        /next=/,
      );
      await expectAccessible(page);
    });

    await withLock("seed-customer", async () => {
      await test.step("CA-4: back on the same variant, it goes into the cart", async () => {
        await page.getByLabel("Email").fill(SEED_CUSTOMER_EMAIL);
        await page.getByLabel("Contraseña").fill(password!);
        await page.getByRole("button", { name: "Entrar" }).click();
        await expect(page).toHaveURL(
          (url) => url.pathname === `/es/productos/${balm.slug.es}` && url.searchParams.has("v"),
        );
        await page.locator("#product[data-enhanced]").waitFor();
        await expect(page.getByRole("radio", { name: /100 ml/ })).toBeChecked();
        await page.getByRole("spinbutton", { name: "Cantidad" }).fill("3");
        await reserve.click();
        await expect(block.getByText("Reserva añadida al carrito.")).toBeVisible();
        await page.getByRole("radio", { name: /50 ml/ }).check({ force: true });
        await page.getByRole("spinbutton", { name: "Cantidad" }).fill("1");
        await page.getByRole("button", { name: "Añadir al carrito" }).click();
        await expect(block.getByText("Añadido al carrito.")).toBeVisible();
      });

      await test.step("CA-7: the cart explains the two orders", async () => {
        await visit(page, "/es/carrito", inCart);
        await expect(page.locator("[data-line]").filter({ hasText: balm.name.es })).toHaveCount(2);
        await expect(page.getByText(/se crean dos pedidos/)).toBeVisible();
      });

      // As above: Stripe's form does not load in WebKit on Linux.
      const pays =
        hasStripe && !(testInfo.project.name === "mobile-safari" && process.platform === "linux");
      if (pays) {
        await test.step("CA-5, CA-6, CA-8, CA-9: one payment, two orders, then the lot", async () => {
          await chooseSwitzerland(page);
          await openPayment(page);
          // The cart page it leaves stays hidden for a moment with the same text.
          await expect(page.locator("p[data-reservation-notice=mixed]")).toContainText(
            "se crean dos pedidos",
          );
          await expect(page.locator("[data-stripe-checkout][data-state=ready]")).toBeVisible({
            timeout: 30_000,
          });
          await payWithTestCard(page, { knownEmail: true });
          await expect(page).toHaveURL(/\/es\/pago\/confirmacion\?session_id=cs_test_/, {
            timeout: 60_000,
          });
          const sessionId = new URL(page.url()).searchParams.get("session_id")!;
          await deliverPaymentEvent(page, sessionId);
          await page.reload();
          await expect(page.locator("[data-order-kind=sale]")).toHaveCount(1);
          await expect(page.locator("[data-order-kind=reservation]")).toHaveCount(1);
          await expectAccessible(page);

          const placed = async () =>
            (
              await api<{ docs: { id: number; number: string; kind: string; status: string }[] }>(
                request,
                "get",
                `/api/orders?where[stripeSessionId][equals]=${sessionId}&depth=0&sort=kind`,
              )
            ).docs;
          const orders = await placed();
          expect(orders).toHaveLength(2);
          const reservation = orders.find((order) => order.kind === "reservation")!;
          expect(reservation.status).toBe("reserved");

          await visit(page, "/es/cuenta");
          const own = page.locator(`[data-order="${reservation.number}"]`);
          await expect(own).toHaveAttribute("data-status", "reserved");
          await expect(own.locator("[data-queue]")).toHaveAttribute("data-queue", "1");

          await api(request, "post", "/api/lots/receive", {
            variant: large,
            code: `R2-${tag}`,
            quantity: 4,
          });
          expect((await placed()).find((order) => order.id === reservation.id)?.status).toBe(
            "preparing",
          );
          const { emails } = await api<{ emails: { template: string }[] }>(
            request,
            "get",
            `/api/orders/${reservation.id}/emails`,
          );
          expect(emails.map((email) => email.template)).toContain("reservation-ready");

          // F-033 CA-9: what was paid does not come back from the account on the next sign-in.
          await visit(page, "/es/cuenta");
          await page.getByRole("button", { name: "Salir" }).click();
          await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
          await page.getByLabel("Email").fill(SEED_CUSTOMER_EMAIL);
          await page.getByLabel("Contraseña").fill(password!);
          await page.getByRole("button", { name: "Entrar" }).click();
          await expect(page.getByRole("button", { name: "Salir" })).toBeVisible();
          await visit(page, "/es/carrito", inCart);
          await expect(page.locator("[data-line]")).toHaveCount(0);
        });
      } else {
        // The account keeps its cart: leave it as it was for the other tests.
        for (let left = 2; left > 0; left -= 1) {
          const line = page.locator("[data-line]").filter({ hasText: balm.name.es });
          await line
            .first()
            .getByRole("button", { name: /Eliminar/ })
            .click();
          await expect(line).toHaveCount(left - 1);
        }
      }
      await visit(page, "/es/cuenta");
      await page.getByRole("button", { name: "Salir" }).click();
      await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
    });
  });
});
