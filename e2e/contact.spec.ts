import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";
import { withLock } from "./lock";

const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

/** CA-3: the form refuses posts made sooner than this after the page was served. */
const waitLikeAPerson = (page: Page) => page.waitForFunction(() => performance.now() > 3_500);

/** Each test is its own visitor, so the limit per IP (CA-3) never mixes runs. */
async function asVisitor(page: Page, tag: string) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${tag.length}-${tag}` });
}

test.describe("F-052 contact", () => {
  let tag = "";
  test.beforeEach(async ({ page }, info) => {
    tag = `${info.project.name.replace(/[^a-z]/g, "")}${Date.now()}`;
    await asVisitor(page, tag);
  });

  test("CA-1, CA-2, CA-5: errors are tied to their fields, announced and focused", async ({
    page,
  }) => {
    await visit(page, "/en/contact");
    await expect(page.getByRole("heading", { level: 1, name: "Contact" })).toBeVisible();
    await expect(page.getByLabel("Order number (optional)")).toBeVisible();
    await expect(page.getByText(/We use your details only to reply/)).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel("Email").fill("not-an-email");
    await waitLikeAPerson(page);
    await page.getByRole("button", { name: "Send message" }).click();

    const name = page.getByRole("textbox", { name: "Name" });
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toHaveAccessibleDescription("This field is required.");
    await expect(page.getByLabel("Email")).toHaveAccessibleDescription(
      "Please check this: it does not look valid.",
    );
    await expect(
      page.getByRole("alert").filter({ hasText: "Please check 4 fields" }),
    ).toBeVisible();
    await expectAccessible(page);
  });

  test("CA-3: a bot that fills the hidden field is told it worked", async ({ page }) => {
    await visit(page, "/de/kontakt");
    await page.getByLabel("Name").fill("Bot");
    await page.getByLabel("E-Mail").fill(`${tag}@example.com`);
    await page.getByLabel("Betreff").selectOption("other");
    await page.getByLabel("Nachricht").fill("Cheap pills, cheap pills!");
    await page.locator('[name="website"]').evaluate((input: HTMLInputElement) => {
      input.value = "https://spam.example";
    });
    await waitLikeAPerson(page);
    await page.getByRole("button", { name: "Nachricht senden" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Nachricht gesendet" })).toBeVisible();
  });

  test("HU-1, CA-4: a message reaches the shop and the customer gets a copy", async ({ page }) => {
    test.skip(!hasTestAdmin, "needs the test admin to read the email log");
    useToken(await adminSession(page));
    const customer = `${tag}@example.com`;

    await withLock("settings", async () => {
      const { contactEmail } = await api<{ contactEmail: string | null }>(
        page.request,
        "get",
        "/api/globals/settings",
      );
      if (!contactEmail) {
        await api(page.request, "post", "/api/globals/settings", {
          contactEmail: "shop@example.com",
        });
      }
      try {
        await visit(page, "/es/contacto");
        await page.getByLabel("Nombre").fill("Ana");
        await page.getByLabel("Email").fill(customer);
        await page.getByLabel("Asunto").selectOption("order");
        await page.getByLabel("Número de pedido (opcional)").fill("SJ-1042");
        await page.getByLabel("Mensaje").fill("¿Cuándo llega mi pedido?");
        await waitLikeAPerson(page);
        await page.getByRole("button", { name: "Enviar mensaje" }).click();
        await expect(page.getByRole("status").filter({ hasText: "Mensaje enviado" })).toBeVisible();
        await expect(page.getByLabel("Mensaje")).toHaveValue("");
      } finally {
        if (!contactEmail) {
          await api(page.request, "post", "/api/globals/settings", { contactEmail: null });
        }
      }
    });

    const { docs } = await api<{
      docs: { id: number; template: string; to: string; locale: string }[];
    }>(
      page.request,
      "get",
      "/api/emails?depth=0&sort=-id&limit=50&where[template][in]=contact-message,contact-received",
    );
    // The stored data is not served (F-070 H-6): the shop's copy is found by what it shows.
    const copy = docs.find((doc) => doc.template === "contact-received" && doc.to === customer);
    expect(copy).toMatchObject({ locale: "es" });
    let found = false;
    for (const doc of docs.filter((entry) => entry.template === "contact-message")) {
      const preview = await api<{ html: string }>(
        page.request,
        "get",
        `/api/emails/${doc.id}/preview`,
      );
      if (preview.html.includes(customer)) {
        expect(doc.locale).toBe("es");
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });
});
