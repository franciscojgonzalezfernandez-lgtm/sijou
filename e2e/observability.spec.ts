import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";

import { expect, test, visit } from "./fixtures";

/**
 * F-005 — observability. With OBSERVABILITY_TEST=on (CI, local) the build's SENTRY_DSN points at
 * the fake Sentry in e2e/fake-sentry.ts (plan D-4), so these tests read what the SDKs really sent.
 * Against a deployment the test routes do not exist and only the deployed checks run.
 */
const testing = process.env.OBSERVABILITY_TEST === "on";
const SENTRY = `http://127.0.0.1:${process.env.FAKE_SENTRY_PORT ?? 3199}`;

/** The fake personal data the test routes put in their errors. */
const EMAIL = "jane.doe@example.com";

interface SentryEvent {
  environment?: string;
  release?: string;
  level?: string;
  tags?: Record<string, string>;
  request?: { url?: string };
}

/** Waits for the event whose content mentions `id` (each test run uses its own id). */
async function eventFor(id: string): Promise<SentryEvent> {
  let found: SentryEvent | undefined;
  await expect
    .poll(
      async () => {
        const events = (await (await fetch(`${SENTRY}/events`)).json()) as SentryEvent[];
        found = events.find((event) => JSON.stringify(event).includes(id));
        return Boolean(found);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}

/** CA-2: nothing personal in the event, wherever it would be. */
function expectNoPersonalData(event: SentryEvent) {
  const text = JSON.stringify(event);
  expect(text).not.toContain(EMAIL);
  expect(text).not.toContain("sk_test_abc123");
  expect(text).toContain("[email]");
}

/** Bodies of the scripts the page has loaded so far. */
async function scriptsOf(page: Page): Promise<string[]> {
  const urls = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => (entry as PerformanceResourceTiming).initiatorType === "script")
      .map((entry) => entry.name),
  );
  return Promise.all(urls.map(async (url) => (await page.request.get(url)).text()));
}

/** A string only Sentry's browser SDK contains. */
const SDK_MARKER = "sentry.javascript";

test.describe("with the fake Sentry", () => {
  test.skip(!testing, "Needs OBSERVABILITY_TEST=on and the fake Sentry (plan D-4)");

  test("CA-1, CA-2: a server error reaches Sentry with its labels and without personal data", async ({
    request,
  }) => {
    const id = randomUUID();
    const response = await request.get(`/api/test/observability?action=error&id=${id}`);
    expect(response.status()).toBe(500);
    const event = await eventFor(id);
    expect(event.environment).toBeTruthy();
    expect(event.release).toBeTruthy();
    expect(event.tags?.route).toBe("/api/test/observability");
    expectNoPersonalData(event);
  });

  test("CA-3: an alert is a fatal event tagged with its kind", async ({ request }) => {
    const id = randomUUID();
    const response = await request.get(`/api/test/observability?action=alert&id=${id}`);
    expect(response.ok()).toBe(true);
    const event = await eventFor(id);
    expect(event.level).toBe("fatal");
    expect(event.tags?.alert).toBe("stripe-webhook");
    expectNoPersonalData(event);
  });

  test("CA-1, CA-2, CA-5: a browser error loads the SDK, then reaches Sentry scrubbed", async ({
    page,
  }) => {
    const id = randomUUID();
    await visit(page, `/en/catalog/client-error?id=${id}`, {
      ready: (current) => current.getByRole("button", { name: "Throw in a click handler" }),
    });
    // CA-5: no Sentry code before the first error.
    expect((await scriptsOf(page)).some((body) => body.includes(SDK_MARKER))).toBe(false);
    await page.getByRole("button", { name: "Throw in a click handler" }).click();
    const event = await eventFor(id);
    expect(event.tags?.route).toBe("/en/catalog/client-error");
    expect(event.environment).toBeTruthy();
    expect(event.request?.url ?? "").not.toContain("?");
    expectNoPersonalData(event);
    expect((await scriptsOf(page)).some((body) => body.includes(SDK_MARKER))).toBe(true);
  });

  test("CA-1: an error caught by the error page is reported too", async ({ page }) => {
    const id = randomUUID();
    await visit(page, `/de/katalog/client-fehler?id=${id}`, {
      ready: (current) => current.getByRole("button", { name: "Fehler beim Rendern auslösen" }),
    });
    await page.getByRole("button", { name: "Fehler beim Rendern auslösen" }).click();
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Test für Browserfehler");
    const event = await eventFor(id);
    expect(event.tags?.route).toBe("/de/katalog/client-fehler");
    expectNoPersonalData(event);
  });

  test("CA-5: an ordinary page downloads no Sentry code", async ({ page }) => {
    await visit(page, "/en");
    expect((await scriptsOf(page)).some((body) => body.includes(SDK_MARKER))).toBe(false);
  });

  test("edge case: the shop keeps working when Sentry fails", async ({ page, request }) => {
    const response = await request.get(
      `/api/test/observability?action=error&id=F-005-DOWN-${randomUUID()}`,
    );
    expect(response.status()).toBe(500);
    await visit(page, "/en");
    await expect(page.getByRole("main")).toBeVisible();
  });
});

test("the observability test routes do not exist without OBSERVABILITY_TEST", async ({
  request,
}) => {
  test.skip(testing, "The test routes are on in this run");
  expect((await request.get("/api/test/observability?action=alert")).status()).toBe(404);
  expect((await request.get("/en/catalog/client-error")).status()).toBe(404);
});

test("CA-4: no cookies from analytics, and no analytics outside production", async ({
  page,
  context,
}) => {
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });
  await visit(page, "/en");
  // The shop's own cookies (language) and Vercel's deployment-protection cookie are not tracking.
  const tracking = (await context.cookies()).filter(
    (cookie) => !["NEXT_LOCALE", "_vercel_jwt"].includes(cookie.name),
  );
  expect(tracking).toEqual([]);
  if (!process.env.BASE_URL) {
    expect(scripts.filter((url) => url.includes("/_vercel/"))).toEqual([]);
  }
});
