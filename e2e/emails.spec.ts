import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";

const email = process.env.SEED_ADMIN_EMAIL ?? "";
const password = process.env.SEED_ADMIN_PASSWORD ?? "";
// Production has no test admin (F-002 CA-7): previews and local only.
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

interface EmailRow {
  id: number;
  status: string;
  template: string;
  locale: string;
  subject: string | null;
  resendOf: number | null;
  requestedBy: string | null;
  data: unknown;
  createdAt: string;
}

// API calls authenticate with the login token: Payload's CSRF check rejects cookie auth from
// requests without Origin.
let token = "";

async function getEmail(page: Page, id: number): Promise<EmailRow> {
  const response = await page.request.get(`/api/emails/${id}?depth=0`, {
    headers: { Authorization: `JWT ${token}` },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as EmailRow;
}

test.describe("F-006 emails: public endpoints", () => {
  test("the outbox route refuses calls without the schedule's secret", async ({ page }) => {
    const response = await page.request.get("/api/email/process");
    expect(response.status()).toBe(401);
    const wrong = await page.request.get("/api/email/process", {
      headers: { Authorization: "Bearer not-the-secret-at-all" },
    });
    expect(wrong.status()).toBe(401);
  });

  test("the Resend webhook refuses unsigned events", async ({ page }) => {
    const response = await page.request.post("/api/webhooks/resend", {
      data: { type: "email.bounced", data: { email_id: "re_fake" } },
    });
    expect(response.status()).toBe(400);
  });
});

test.describe("F-006 emails in the panel", () => {
  test.skip(!hasTestAdmin, "Needs the test admin (not in production)");

  test.beforeEach(async ({ page }) => {
    token = await adminSession(page);
  });

  test("CA-5, CA-6, CA-7, D-10: a German test email is captured, previewed and resent", async ({
    page,
  }) => {
    await visit(page, "/admin/collections/emails", {
      ready: (p) => p.getByRole("button", { name: "Enviarme un email de prueba" }),
    });
    const testEmail = page.getByRole("group", { name: "Email de prueba" });
    await testEmail.getByLabel("Idioma").selectOption("de");
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/api/emails/test") && r.request().method() === "POST",
    );
    await testEmail.getByRole("button", { name: "Enviarme un email de prueba" }).click();
    const { id } = (await (await created).json()) as { id: number };
    await expect(
      page.getByRole("status").filter({ hasText: "Email de prueba creado" }),
    ).toBeVisible();

    // The refreshed list shows the new email (and the refresh has finished navigating).
    await expect(page.locator(`a[href$="/collections/emails/${id}"]`).first()).toBeVisible();

    // after() sends it right after the response; outside production it is captured (CA-7).
    await expect.poll(async () => (await getEmail(page, id)).status).toBe("captured");
    const row = await getEmail(page, id);
    expect(row).toMatchObject({ template: "test", locale: "de", requestedBy: email });
    expect(row.subject).toMatch(/^Test-E-Mail von /);

    await visit(page, `/admin/collections/emails/${id}`, {
      ready: (p) => p.locator("iframe.email-preview__frame"),
      exclude: ["iframe.email-preview__frame"],
    });
    const frame = page.locator("iframe.email-preview__frame");
    await expect(frame).toHaveAttribute("title", `Vista previa: ${row.subject}`);
    await expect(frame).toHaveAttribute("sandbox", "");
    const html = (await frame.getAttribute("srcdoc")) ?? "";
    expect(html).toContain('lang="de"');
    // The email itself, audited on its own page (axe cannot run inside the sandboxed frame).
    const emailPage = await page.context().newPage();
    await emailPage.setContent(html);
    await expectAccessible(emailPage);
    await emailPage.close();

    await page.getByRole("button", { name: "Reenviar" }).click();
    await page.waitForURL(
      (url) =>
        /\/admin\/collections\/emails\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${id}`),
    );
    const copyId = Number(new URL(page.url()).pathname.split("/").pop());
    const copy = await getEmail(page, copyId);
    expect(copy).toMatchObject({ resendOf: id, requestedBy: email, locale: "de" });
  });

  test("D-6: the panel's password reset goes through the outbox and cannot be resent", async ({
    page,
  }, testInfo) => {
    // Rate-limited per user (see below): one device is enough.
    test.skip(testInfo.project.name !== "desktop-chrome", "Rate-limited per user");
    // Payload allows one reset request per user every 15 s: wait out the last one (a rerun).
    token = await adminSession(page);
    const last = await page.request.get(
      "/api/emails?where[template][equals]=admin-password-reset&sort=-createdAt&limit=1&depth=0",
      { headers: { Authorization: `JWT ${token}` } },
    );
    const lastAt = ((await last.json()) as { docs: EmailRow[] }).docs[0]?.createdAt;
    const wait = lastAt ? new Date(lastAt).getTime() + 16_000 - Date.now() : 0;
    if (wait > 0) await page.waitForTimeout(wait);
    const since = new Date(Date.now() - 1000).toISOString();
    await page.context().clearCookies();
    await visit(page, "/admin/forgot", {
      ready: (p) => p.getByRole("textbox", { name: /Correo electrónico/ }),
    });
    await page.getByRole("textbox", { name: /Correo electrónico/ }).fill(email);
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.getByText(/revisa tu correo|instrucciones/i).first()).toBeVisible();

    token = await adminSession(page);
    const query = new URLSearchParams({
      "where[template][equals]": "admin-password-reset",
      "where[createdAt][greater_than]": since,
      sort: "-createdAt",
      limit: "1",
      depth: "0",
    });
    let found: EmailRow | undefined;
    await expect
      .poll(async () => {
        const response = await page.request.get(`/api/emails?${query.toString()}`, {
          headers: { Authorization: `JWT ${token}` },
        });
        found = ((await response.json()) as { docs: EmailRow[] }).docs[0];
        return found?.status;
      })
      .toBe("captured");
    // F-070: the template data (the secret link) never comes out of the API.
    expect(found).not.toHaveProperty("data");
    const preview = await page.request.get(`/api/emails/${found!.id}/preview`, {
      headers: { Authorization: `JWT ${token}` },
    });
    expect(preview.status()).toBe(410);

    await visit(page, `/admin/collections/emails/${found!.id}`, {
      ready: (p) => p.getByText("no se puede reenviar", { exact: false }).first(),
    });
    await expect(page.getByRole("button", { name: "Reenviar" })).toHaveCount(0);
  });
});
