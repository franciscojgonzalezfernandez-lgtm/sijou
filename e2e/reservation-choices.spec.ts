import type { Page } from "@playwright/test";

import { lateSample, SEED_LATE_TOKEN } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { api, useToken } from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";

// F-061: reservations past their latest date. The seed leaves each run its own two, paid with
// store credit, so the refund needs no Stripe (that path is an integration test).
const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);
const cronSecret = process.env.CRON_SECRET;

async function emailsTo(page: Page, to: string, template: string): Promise<{ id: number }[]> {
  const query = `where[to][equals]=${encodeURIComponent(to)}&where[template][equals]=${template}`;
  const { docs } = await api<{ docs: { id: number }[] }>(
    page.request,
    "get",
    `/api/emails?depth=0&sort=-createdAt&${query}`,
  );
  return docs;
}

/** The email as it was sent: its data, with the secret, is never in the API (F-070). */
async function bodyOf(page: Page, email: { id: number } | undefined): Promise<string> {
  const { html } = await api<{ html: string }>(
    page.request,
    "get",
    `/api/emails/${email!.id}/preview`,
  );
  return html;
}

/** The path of one of its two links: the shop's own address may differ from the one under test. */
async function linkOf(page: Page, to: string, choice: "wait" | "cancel"): Promise<string> {
  const [email] = await emailsTo(page, to, "reservation-overdue");
  const body = await bodyOf(page, email);
  const path = /href="[^"]*?(\/en\/reservation\/[\w-]{43}\?choice=(\w+))"/g;
  const found = [...body.matchAll(path)].find((match) => match[2] === choice);
  expect(found, "the email's link").toBeDefined();
  return found![1]!;
}

test.describe("F-061 a reservation past its latest date", () => {
  test("CA-3: an unknown link is not found", async ({ page }) => {
    const response = await page.request.get(`/es/reserva/${"x".repeat(43)}`);
    expect(response.status()).toBe(404);
  });

  test("CA-3: the page asks in each language, and opening it chooses nothing", async ({ page }) => {
    test.skip(!hasTestAdmin, "needs the seeded reservations (previews and local only)");
    for (const [path, title] of [
      [`/es/reserva/${SEED_LATE_TOKEN}?choice=cancel`, "Tu reserva se retrasa"],
      [`/de/reservierung/${SEED_LATE_TOKEN}?choice=wait`, "Deine Reservierung verzögert sich"],
      [`/en/reservation/${SEED_LATE_TOKEN}`, "Your reservation is delayed"],
    ] as const) {
      await visit(page, path);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expectAccessible(page);
    }
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("radio")).toHaveCount(2);
    await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  });

  test("CA-2, CA-4…CA-8: daily pass, email, cancel with refund, wait and a new date", async ({
    page,
  }, testInfo) => {
    test.skip(!hasTestAdmin || !cronSecret, "needs the seeded test admin and CRON_SECRET");
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const sample = lateSample(testInfo.project.name, testInfo.retry);

    await test.step("CA-2, CA-8: one email each, however many times the pass runs", async () => {
      for (let run = 0; run < 2; run++) {
        const response = await page.request.get("/api/stock/daily", {
          headers: { Authorization: `Bearer ${cronSecret}` },
        });
        expect(response.status()).toBe(200);
      }
      expect(await emailsTo(page, sample.wait, "reservation-overdue")).toHaveLength(1);
    });

    await test.step("CA-4: cancelling refunds the reservation, and the link is spent", async () => {
      const link = await linkOf(page, sample.cancel, "cancel");
      await visit(page, link);
      await expect(page.getByText(`1 × ${sample.name}`)).toBeVisible();
      await expect(page.getByRole("radio", { name: "Cancel the reservation" })).toBeChecked();
      await page.getByRole("button", { name: "Confirm" }).click();
      await expect(page.locator('main[data-reservation="cancelled"]')).toBeVisible();
      await expectAccessible(page);
      const [refund] = await emailsTo(page, sample.cancel, "refund");
      expect(await bodyOf(page, refund)).toMatch(/CHF\s17\.90/);

      await visit(page, link);
      await expect(page.locator('main[data-reservation="cancelled"]')).toBeVisible();
      await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    });

    let waiting = "";
    await test.step("CA-5: waiting is recorded once", async () => {
      waiting = await linkOf(page, sample.wait, "wait");
      await visit(page, waiting);
      await page.getByRole("button", { name: "Confirm" }).click();
      await expect(page.locator('main[data-reservation="waiting"]')).toBeVisible();
      await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);
      await expectAccessible(page);
    });

    await test.step("CA-7, CA-5: the panel shows the choice and sets the new date", async () => {
      const { docs } = await api<{ docs: { id: number }[] }>(
        page.request,
        "get",
        `/api/variants?depth=0&where[sku][equals]=${sample.sku}`,
      );
      const date = page.getByLabel("Nueva fecha máxima de la reserva vencida");
      await visit(page, `/admin/reservas/${docs[0]!.id}`, { ready: () => date });
      await expect(page.getByText("Prefiere esperar")).toBeVisible();
      await expectAccessible(page);
      const save = page.getByRole("button", { name: "Guardar la fecha" });
      await save.click();
      await expect(date).toHaveAccessibleDescription(/Elige una fecha\./);
      await date.fill("2098-04-01");
      await save.click();
      await expect(date).toHaveCount(0);
      await expect(page.getByText("1/4/98")).toBeVisible();
    });

    await test.step("CA-5: who waited is told, and the old link says the new date", async () => {
      const [email, ...more] = await emailsTo(page, sample.wait, "reservation-new-date");
      expect(more).toEqual([]);
      expect(await bodyOf(page, email)).toContain("1 April 2098");
      await visit(page, waiting);
      await expect(page.getByText("by 1 April 2098 at the latest")).toBeVisible();
    });
  });
});
