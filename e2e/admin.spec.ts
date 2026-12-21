import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, test, visit } from "./fixtures";

// Production has no test admin (F-002 CA-7): previews and local only.
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

test.describe("admin panel", () => {
  // The server HTML paints the button disabled (grey); hydration enables it, which starts Payload's
  // colour transition. Ready means enabled: an audit of the visible but still disabled button
  // could run mid-transition, when WebKit hydrates late, and report a false contrast failure.
  const loginButton = (page: Page) =>
    page.getByRole("button", { name: "Iniciar sesión", disabled: false });

  test("CA-4: /admin asks to sign in, in Spanish, with no axe violations", async ({ page }) => {
    await visit(page, "/admin", { ready: loginButton });
    await expect(page).toHaveURL(/\/admin\/login/);
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible();
  });

  test("CA-8: /admin is never indexed", async ({ page, request }) => {
    const response = await request.get("/admin");
    expect(response.headers()["x-robots-tag"]).toContain("noindex");
    await visit(page, "/admin", { ready: loginButton });
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("without a session: a real redirect, and the login form is in the server HTML", async ({
    request,
  }) => {
    const response = await request.get("/admin/collections/products?page=2", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers()["location"]).toMatch(
      /\/admin\/login\?redirect=%2Fadmin%2Fcollections%2Fproducts%3Fpage%3D2$/,
    );
    // Painted before any JavaScript runs (the RSC payload spells it `["$","form"`).
    expect(await (await request.get("/admin/login")).text()).toContain("<form");
  });

  test("baseline security headers on the shop and the panel", async ({ request }) => {
    for (const path of ["/es", "/admin/login"]) {
      const headers = (await request.get(path)).headers();
      expect(headers["strict-transport-security"], path).toMatch(/max-age=\d{8}/);
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
      expect(headers["x-frame-options"], path).toBe("SAMEORIGIN");
      expect(headers["permissions-policy"], path).toContain("camera=()");
      expect(headers["content-security-policy"], path).toContain("frame-ancestors 'self'");
      // F-070 CA-1, plan D-5: the list of origins, reported but not enforced yet.
      expect(headers["content-security-policy-report-only"], path).toContain(
        "script-src 'self' 'unsafe-inline' https://*.stripe.com",
      );
    }
  });

  test("signing in from the login form opens the dashboard once, with no redirect loop", async ({
    page,
    browser,
  }) => {
    test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");
    // A user of its own: a form login of the shared test admin would replace the session the
    // other specs reuse (admin-session.ts).
    const adminContext = await browser.newContext();
    const token = await adminSession(await adminContext.newPage());
    await adminContext.close();
    const headers = { Authorization: `JWT ${token}` };
    const email = `e2e-login-${randomUUID()}@example.test`;
    // F-070 (ASVS 2.1.1): an admin password has at least 12 characters.
    const short = await page.request.post("/api/users", {
      headers,
      data: { email, password: "elevenchars" },
    });
    expect(short.status()).toBe(400);
    expect(await short.text()).toContain("al menos 12 caracteres");
    const password = randomUUID();
    const created = await page.request.post("/api/users", {
      headers,
      data: { email, password },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { doc } = (await created.json()) as { doc: { id: number } };
    try {
      // The logged-out visit to /admin redirects to the login page; the client router used to
      // reuse that redirect after signing in and bounce between the two pages for minutes.
      await visit(page, "/admin", { ready: loginButton });
      await page.getByLabel("Correo electrónico").fill(email);
      await page.getByLabel("Contraseña").fill(password);
      let loginPageRequests = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/admin/login") loginPageRequests += 1;
      });
      await loginButton(page).click();
      await expect(page).toHaveURL(/\/admin$/);
      await expect(page.getByRole("link", { name: "Cerrar sesión" })).toBeVisible();
      // Long enough for a loop to show up: it fired dozens of requests per second.
      await page.waitForTimeout(2_000);
      expect(loginPageRequests).toBe(0);
      await expect(page).toHaveURL(/\/admin$/);
    } finally {
      await page.request.delete(`/api/users/${doc.id}`, { headers });
    }
  });

  test("a link on another site opens the admin page when signed in, with no redirect loop", async ({
    page,
    baseURL,
  }) => {
    test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");
    await adminSession(page);
    await page.route("https://outside.example/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<a href="${new URL("/admin/globals/home", baseURL).href}">Open the panel</a>`,
      }),
    );
    // eslint-disable-next-line no-restricted-syntax -- a stand-in for someone else's site.
    await page.goto("https://outside.example/");
    let loginPageRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/admin/login") loginPageRequests += 1;
    });
    await page.getByRole("link", { name: "Open the panel" }).click();
    await expect(page.getByRole("heading", { name: "Portada", level: 1 })).toBeVisible();
    // Long enough for a loop to show up.
    await page.waitForTimeout(2_000);
    expect(loginPageRequests).toBe(0);
    await expect(page).toHaveURL(/\/admin\/globals\/home$/);
  });
});

test("CA-8: robots.txt keeps /admin and /api out of search engines", async ({ request }) => {
  const body = await (await request.get("/robots.txt")).text();
  // F-025 D-4: until launch every environment disallows everything («Disallow: /»).
  expect(body).toMatch(/^Disallow: \/(admin)?$/m);
  expect(body).toMatch(/^Disallow: \/(api)?$/m);
});
