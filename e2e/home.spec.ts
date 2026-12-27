import type { Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { api, call, PROPAGATION, uploadPhoto, useToken } from "./catalog-helpers";
import { expect, test, visit } from "./fixtures";
import { emptyHome, restoreHome, saveHome, snapshotHome } from "./home-helpers";
import { withLock } from "./lock";

// F-024: the editable home page and the announcement bar. Both are single rows shared by every
// device project, so each test takes their lock. Needs the seeded test admin (previews, local).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const HOME_PATH = { es: "/es", en: "/en", de: "/de" } as const;
const carousel = (page: Page) => page.locator("[data-carousel-state]");
const h1 = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });

test.describe("F-024 home page", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("HU-1, CA-1, CA-2, CA-4: edit the banner, preview the draft, publish in 3 languages", async ({
    page,
    browserName,
    baseURL,
  }, testInfo) => {
    test.setTimeout(240_000);
    useToken(await adminSession(page));
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const photo = await uploadPhoto(request, `Banner ${tag}`);
    const title = (l: string, v: string) => `${v} ${l} ${tag}`;

    await withLock("home", async () => {
      const before = await snapshotHome(request);
      try {
        await test.step("no blocks: the «Brisa» hero of F-027 stays", async () => {
          await emptyHome(request);
          await expect(async () => {
            await visit(page, "/es");
            await expect(h1(page)).toHaveText("La calma de lo hecho a mano.");
          }).toPass(PROPAGATION);
        });

        await test.step("CA-2: publishing without German is refused", async () => {
          const refused = await call(request, "post", "/api/globals/home?locale=es&depth=0", {
            blocks: [{ blockType: "hero", slides: [{ image: photo, title: "Solo español" }] }],
            _status: "published",
          });
          expect(refused.status()).toBe(400);
          expect(await refused.text()).toContain("falta el título en inglés y alemán");
        });

        await test.step("CA-1, CA-2: a banner published in the 3 languages shows in each", async () => {
          await saveHome(
            request,
            (l) => [{ blockType: "hero", slides: [{ image: photo, title: title(l, "Live") }] }],
            true,
          );
          for (const [locale, path] of Object.entries(HOME_PATH)) {
            await expect(async () => {
              await visit(page, path);
              await expect(h1(page)).toHaveText(title(locale, "Live"));
            }).toPass(PROPAGATION);
            // Only German compounds may be split («nues-tras» read badly).
            await expect(h1(page)).toHaveCSS("hyphens", locale === "de" ? "auto" : "manual");
          }
          // CA-5: the banner photo is the page's first image and loads with priority.
          await expect(page.getByRole("main").locator("img").first()).toHaveAttribute(
            "fetchpriority",
            "high",
          );
        });

        await test.step("CA-4: a draft saved in the panel does not change the shop", async () => {
          await visit(page, "/admin/globals/home?locale=es", {
            ready: (p) => p.getByRole("textbox", { name: /^Título/, disabled: false }).first(),
          });
          const field = page.getByRole("textbox", { name: /^Título/ }).first();
          await field.fill(title("es", "Draft"));
          await page.getByRole("button", { name: "Guardar borrador" }).click();
          await expect(page.getByText(/guardad/i).first()).toBeVisible();
          await visit(page, "/es");
          await expect(h1(page)).toHaveText(title("es", "Live"));
        });

        await test.step("CA-4: the preview shows the draft and leads back out", async () => {
          // Next marks the draft-mode cookie Secure outside `next dev`; WebKit drops Secure cookies
          // over http://localhost (CI). Over https (previews, production) it works.
          if (browserName === "webkit" && baseURL?.startsWith("http:")) return;
          await visit(page, "/api/home-preview?locale=es");
          await expect(h1(page)).toHaveText(title("es", "Draft"));
          const notice = page.locator("[data-preview='on']");
          await expect(notice).toBeVisible();
          await notice.getByRole("button", { name: "Salir de la vista previa" }).click();
          await expect(h1(page)).toHaveText(title("es", "Live"));
          await expect(page.locator("[data-preview='on']")).toHaveCount(0);
        });

        await test.step("CA-4: the preview needs a signed-in admin", async () => {
          const anonymous = await page.context().browser()!.newContext();
          const response = await anonymous.request.get(
            new URL("/api/home-preview?locale=es", page.url()).toString(),
            { maxRedirects: 0 },
          );
          expect(response.status()).toBe(401);
          await anonymous.close();
        });

        await test.step("HU-1: publishing from the panel puts the draft live", async () => {
          await visit(page, "/admin/globals/home?locale=es", {
            ready: (p) => p.getByRole("textbox", { name: /^Título/, disabled: false }).first(),
          });
          await page
            .getByRole("button", { name: /^Publicar/ })
            .first()
            .click();
          await expect(async () => {
            await visit(page, "/es");
            await expect(h1(page)).toHaveText(title("es", "Draft"));
          }).toPass(PROPAGATION);
          await visit(page, "/de");
          await expect(h1(page)).toHaveText(title("de", "Live"));
        });
      } finally {
        await restoreHome(request, before);
      }
    });
  });

  test("CA-6: the banner rotates, pauses, stops on focus and with reduced motion", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const photo = await uploadPhoto(request, `Slide ${tag}`);
    const slides = (l: string) =>
      [1, 2, 3].map((i) => ({ image: photo, title: `Slide ${i} ${l} ${tag}` }));

    await withLock("home", async () => {
      const before = await snapshotHome(request);
      try {
        await saveHome(request, (l) => [{ blockType: "hero", slides: slides(l) }], true);
        await expect(async () => {
          await visit(page, "/en");
          await expect(page.getByRole("main")).toContainText(`Slide 1 en ${tag}`);
        }).toPass(PROPAGATION);

        const banner = page.getByRole("region", { name: "What's new" });
        await expect(banner).toHaveAttribute("aria-roledescription", "carousel");
        // It may have turned already.
        const firstSlide = banner.getByRole("group", { name: "1 of 3", includeHidden: true });
        await expect(firstSlide).toBeAttached();

        await test.step("it turns by itself, and the pause button stops it", async () => {
          await page.mouse.move(0, 0);
          await expect(carousel(page)).toHaveAttribute("data-carousel-state", "playing");
          await expect(carousel(page)).toHaveAttribute("data-slide", "1", { timeout: 12_000 });
          // F-071: the page keeps its title when the first slide goes away.
          await expect(h1(page)).toHaveText("Sijôu, botanical cosmetics");
          await banner.getByRole("button", { name: "Pause the banner" }).click();
          await expect(banner.getByRole("button", { name: "Play the banner" })).toBeVisible();
          await page.mouse.move(0, 0);
          await expect(carousel(page)).toHaveAttribute("data-carousel-state", "stopped");
        });

        await test.step("the capsule jumps to any slide; arrow keys and swipes turn by one", async () => {
          const third = banner.getByRole("button", { name: "Go to slide 3" });
          await third.click();
          await expect(carousel(page)).toHaveAttribute("data-slide", "2");
          await expect(third).toHaveAttribute("aria-current", "true");
          // Only the slide on show is reachable; the others are inert.
          await expect(banner.getByRole("group", { name: "3 of 3" })).toBeVisible();
          await expect(banner.getByRole("group", { name: "1 of 3" })).toBeHidden();
          const stage = carousel(page).locator("[aria-live]");
          await stage.focus();
          await page.keyboard.press("ArrowRight");
          await expect(carousel(page)).toHaveAttribute("data-slide", "0");
          await page.keyboard.press("ArrowLeft");
          await expect(carousel(page)).toHaveAttribute("data-slide", "2");
          const box = (await stage.boundingBox())!;
          const y = box.y + box.height / 2;
          await page.mouse.move(box.x + box.width * 0.7, y);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width * 0.3, y, { steps: 5 });
          await page.mouse.up();
          await expect(carousel(page)).toHaveAttribute("data-slide", "0");
        });

        await test.step("WCAG 2.2.2: focus inside stops it; reduced motion never starts it", async () => {
          await visit(page, "/en");
          await banner.getByRole("button", { name: "Go to slide 2" }).focus();
          await expect(carousel(page)).toHaveAttribute("data-carousel-state", "stopped");
          await page.emulateMedia({ reducedMotion: "reduce" });
          await visit(page, "/en");
          await page.mouse.move(0, 0);
          await page.waitForTimeout(1000);
          await expect(carousel(page)).toHaveAttribute("data-carousel-state", "stopped");
          await expect(carousel(page)).toHaveAttribute("data-slide", "0");
        });
      } finally {
        await restoreHome(request, before);
      }
    });
  });

  test("HU-2, CA-3: the announcement bar shows on every page and respects its dates", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const request = page.request;
    const bar = (data: Record<string, unknown>, locale = "es") =>
      api(request, "post", `/api/globals/announcement?locale=${locale}&depth=0`, data);
    const notice = (p: Page) => p.getByRole("complementary", { name: /^(Aviso|Notice|Hinweis)$/ });

    await withLock("announcement", async () => {
      try {
        await bar({ text: "Envío gratis desde 60 CHF", active: false }, "es");
        await bar({ text: "Free shipping from CHF 60" }, "en");
        await bar({ text: "Gratisversand ab CHF 60" }, "de");
        await bar({
          active: true,
          startsAt: null,
          endsAt: null,
          link: { type: "page", page: "offers" },
        });

        await test.step("HU-2: above the header, in each language, with its link", async () => {
          await expect(async () => {
            await visit(page, "/de/produkte");
            await expect(notice(page)).toHaveText("Gratisversand ab CHF 60");
          }).toPass(PROPAGATION);
          await expect(notice(page).getByRole("link")).toHaveAttribute("href", "/de/angebote");
          await visit(page, "/en");
          await expect(notice(page)).toHaveText("Free shipping from CHF 60");
        });

        await test.step("CA-3: past its end date, the bar is gone", async () => {
          // Expiry at the end time with no save is the cache life (`timedCacheLife`, unit tests):
          // within 5 minutes of a change Next must not get a shorter cache, so it can lag that much.
          await bar({ endsAt: new Date(Date.now() - 60_000).toISOString() });
          await expect(async () => {
            await visit(page, "/en/products");
            await expect(notice(page)).toHaveCount(0);
          }).toPass(PROPAGATION);
        });
      } finally {
        await bar({ active: false, startsAt: null, endsAt: null, link: { type: null } });
      }
    });
  });
});
