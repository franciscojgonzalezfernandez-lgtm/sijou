import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { PROPAGATION, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";
import { emptyHome, restoreHome, snapshotHome } from "./home-helpers";
import { withLock } from "./lock";

// F-027: "Brisa" motion — falling olive leaves, the hero sprig in the wind, cards that rise in.
const HOME = {
  es: { path: "/es", title: "La calma de lo hecho a mano.", cta: "Descubrir la colección" },
  en: { path: "/en", title: "The calm of things made by hand.", cta: "Discover the collection" },
  de: { path: "/de", title: "Die Ruhe des Handgemachten.", cta: "Kollektion entdecken" },
} as const;

const leaves = (page: Page) => page.locator("canvas[data-breeze]");
const sprig = (page: Page) => page.locator("[data-breeze-sway]");

const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

/**
 * The hero with the sprig shows only while no F-024 home page is published. With the test admin,
 * the home page is emptied for `fn` and put back after; elsewhere (production, whose home page has
 * blocks) the test is skipped.
 */
async function withBreezeHero(page: Page, path: string, fn: () => Promise<void>) {
  if (!hasTestAdmin) {
    await visit(page, path);
    test.skip((await sprig(page).count()) === 0, "a published F-024 home page replaces the hero");
    return fn();
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks -- useToken is a test helper, not a hook.
  useToken(await adminSession(page));
  await withLock("home", async () => {
    const before = await snapshotHome(page.request);
    try {
      await emptyHome(page.request);
      await expect(async () => {
        await visit(page, path);
        await expect(sprig(page)).toHaveCount(1);
      }).toPass(PROPAGATION);
      await fn();
    } finally {
      await restoreHome(page.request, before);
    }
  });
}

/** Keeps the season as it is while `fn` runs: F-028's spec also tries «Sin animación». */
const withSeason = (fn: () => Promise<void>) => {
  test.setTimeout(300_000);
  return withLock("season", fn);
};

test.describe("Brisa motion", () => {
  for (const [locale, home] of Object.entries(HOME)) {
    test(`CA-3: ${home.path} opens with the hero in its language and leads to the products`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await withBreezeHero(page, home.path, async () => {
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        const main = page.getByRole("main");
        await expect(main.getByRole("heading", { level: 1, name: home.title })).toBeVisible();
        await main.getByRole("link", { name: home.cta }).click();
        await expect(page).toHaveURL(/\/(products|produkte|productos)$/);
      });
    });
  }

  test("CA-1/CA-6: the leaves start after load, stay within the cap and never get in the way", async ({
    page,
  }) => {
    await withSeason(async () => {
      await visit(page, HOME.en.path);
      const canvas = leaves(page);
      await expect(canvas).toHaveAttribute("aria-hidden", "true");
      await expect(canvas).toHaveAttribute("data-state", "running", { timeout: 10_000 });
      const narrow = (page.viewportSize()?.width ?? 0) < 700;
      const count = Number(await canvas.getAttribute("data-leaves"));
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(narrow ? 9 : 16);
      // Behind the content and transparent to the pointer: the button is what gets the click.
      const style = await canvas.evaluate((el) => {
        const s = getComputedStyle(el);
        return { position: s.position, pointer: s.pointerEvents, z: Number(s.zIndex) };
      });
      expect(style).toEqual({ position: "fixed", pointer: "none", z: expect.any(Number) });
      expect(style.z).toBeLessThan(0);
      // A link of the page (the header's logo: the home page's own links depend on its F-024 blocks).
      const cta = page.getByRole("banner").getByRole("link").first();
      const name = (await cta.textContent())?.trim();
      await cta.scrollIntoViewIfNeeded();
      const box = (await cta.boundingBox())!;
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.textContent?.trim(),
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
      expect(hit).toBe(name);
    });
  });

  test("CA-2: the hero sprig sways with the wind", async ({ page }) => {
    await withSeason(async () => {
      await withBreezeHero(page, HOME.es.path, async () => {
        await expect(leaves(page)).toHaveAttribute("data-state", "running", { timeout: 10_000 });
        const first = await sprig(page).getAttribute("transform");
        expect(first).toMatch(/^rotate\(/);
        await expect.poll(() => sprig(page).getAttribute("transform")).not.toBe(first);
      });
    });
  });

  test("CA-6: the animation pauses while the tab is hidden", async ({ page }) => {
    await withSeason(async () => {
      await visit(page, HOME.de.path);
      const canvas = leaves(page);
      await expect(canvas).toHaveAttribute("data-state", "running", { timeout: 10_000 });
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(canvas).toHaveAttribute("data-state", "paused");
    });
  });

  test("CA-5: nothing moves with reduced motion, and a change applies at once", async ({
    page,
  }) => {
    await withSeason(async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await visit(page, HOME.en.path);
      const canvas = leaves(page);
      // Give the idle callback time to run: it must not start anything.
      await page.waitForTimeout(3500);
      await expect(canvas).toHaveAttribute("data-state", "off");
      // The sprig, if the hero shows (no F-024 home page), stays still.
      for (const group of await sprig(page).all()) {
        await expect(group).not.toHaveAttribute("transform", /.*/);
      }
      const running = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.playState === "running" && a.timeline instanceof DocumentTimeline)
            .length,
      );
      expect(running).toBe(0);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      await expect(canvas).toHaveAttribute("data-state", "running", { timeout: 10_000 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(canvas).toHaveAttribute("data-state", "off");
    });
  });

  test("CA-4: listing cards sit in place without motion, with no horizontal scroll", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visit(page, "/en/products");
    const card = page.locator("main li.reveal").first();
    await expect(card).toBeVisible();
    expect(await card.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
