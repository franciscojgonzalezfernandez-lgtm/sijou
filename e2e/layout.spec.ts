import type { APIRequestContext, APIResponse, Page } from "@playwright/test";

import { seedProduct, seedTaxonomy } from "../scripts/seed-data";
import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";

// F-020: the shop frame (header, menu, footer, error pages), on phones and desktop.
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
// Production has neither the sample data nor the test admin (F-002 CA-7).
const hasSampleData = process.env.DEPLOY_ENV !== "Production";
const hasTestAdmin = hasSampleData && Boolean(email && password);

const LOCALES = ["es", "en", "de"] as const;
type Locale = (typeof LOCALES)[number];

const TEXT = {
  es: {
    home: "Sijôu, inicio",
    menu: "Menú",
    nav: "Principal",
    fixed: ["Todos los productos", "Destacados", "Ofertas"],
    search: "Buscar",
    searchLabel: "Buscar en la tienda",
    account: "Mi cuenta",
    cart: (n: number) => `Carrito, ${n} ${n === 1 ? "artículo" : "artículos"}`,
    contact: "Contacto",
    language: "Idioma",
  },
  en: {
    home: "Sijôu, home",
    menu: "Menu",
    nav: "Main",
    fixed: ["All products", "Featured", "Offers"],
    search: "Search",
    searchLabel: "Search the shop",
    account: "My account",
    cart: (n: number) => `Cart, ${n} ${n === 1 ? "item" : "items"}`,
    contact: "Contact",
    language: "Language",
  },
  de: {
    home: "Sijôu, Startseite",
    menu: "Menü",
    nav: "Hauptmenü",
    fixed: ["Alle Produkte", "Highlights", "Angebote"],
    search: "Suchen",
    searchLabel: "Im Shop suchen",
    account: "Mein Konto",
    cart: (n: number) => `Warenkorb, ${n} Artikel`,
    contact: "Kontakt",
    language: "Sprache",
  },
} satisfies Record<Locale, unknown>;

const banner = (page: Page) => page.getByRole("banner");
const dialog = (page: Page) => page.getByRole("dialog");

/** The main menu as the visitor sees it: in the panel on phones, in the bar on desktop. */
async function openMenu(page: Page, locale: Locale, isMobile: boolean) {
  if (isMobile) {
    await banner(page).getByRole("button", { name: TEXT[locale].menu }).click();
    await expect(dialog(page)).toBeVisible();
    return dialog(page).getByRole("navigation", { name: TEXT[locale].nav });
  }
  return banner(page).getByRole("navigation", { name: TEXT[locale].nav });
}

test.describe("F-020 header, menu and footer", () => {
  for (const locale of LOCALES) {
    test(`CA-1, CA-4, CA-6: header, landmarks and footer in ${locale}`, async ({
      page,
      isMobile,
    }) => {
      const t = TEXT[locale];
      await visit(page, `/${locale}`);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.locator("main#main")).toHaveCount(1);
      await expect(banner(page).getByRole("link", { name: t.home })).toBeVisible();
      await expect(banner(page).getByRole("link", { name: t.account })).toBeVisible();
      await expect(banner(page).getByRole("link", { name: t.cart(0) })).toBeVisible();
      if (isMobile) {
        await expect(banner(page).getByRole("button", { name: t.menu })).toBeVisible();
        await expect(banner(page).getByRole("link", { name: t.search })).toBeVisible();
      } else {
        await expect(banner(page).getByRole("navigation", { name: t.nav })).toBeVisible();
        await expect(banner(page).getByRole("combobox", { name: t.searchLabel })).toBeVisible();
        await expect(banner(page).getByRole("navigation", { name: t.language })).toBeVisible();
      }
      const footer = page.getByRole("contentinfo");
      await expect(footer.getByRole("heading", { name: t.contact })).toBeVisible();
      await expect(footer.getByText("Sijôu").first()).toBeVisible();
      await expect(footer.getByText(String(new Date().getFullYear()))).toBeVisible();
      await expect(
        footer.getByRole("navigation", { name: t.language }).getByRole("link"),
      ).toHaveCount(3);
    });
  }

  test.describe("with the sample category", () => {
    test.skip(!hasSampleData, "needs the seeded sample data (previews and local only)");

    for (const locale of LOCALES) {
      test(`CA-3, HU-1: fixed links and the category tree in ${locale}`, async ({
        page,
        isMobile,
      }) => {
        const t = TEXT[locale];
        await visit(page, `/${locale}`);
        const nav = await openMenu(page, locale, isMobile);
        for (const name of t.fixed) {
          await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
        }
        const category = seedProduct.category[locale];
        const sub = seedTaxonomy.subcategory.name[locale];
        if (isMobile) {
          await expect(nav.getByRole("link", { name: category, exact: true })).toBeVisible();
          await expectAccessible(page);
        } else {
          await nav.getByRole("button", { name: category }).click();
          await expect(nav.getByRole("link", { name: sub, exact: true })).toBeVisible();
          await expectAccessible(page);
        }
        // HU-1: the subcategory is the second tap (the first opened the menu).
        await nav.getByRole("link", { name: sub, exact: true }).click();
        await expect(page).toHaveURL(
          new RegExp(
            `/${locale}/${seedTaxonomy.category.slug[locale]}/${seedTaxonomy.subcategory.slug[locale]}$`,
          ),
        );
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(sub);
        await expect(dialog(page)).toBeHidden();
      });
    }
  });

  test("CA-8: the cart count follows the cookie and the cart:change event", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "cart_count", value: "2", url: baseURL ?? "" }]);
    await visit(page, "/es");
    await expect(banner(page).getByRole("link", { name: TEXT.es.cart(2) })).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("cart:change", { detail: { count: 3 } })),
    );
    await expect(banner(page).getByRole("link", { name: TEXT.es.cart(3) })).toBeVisible();
    await expect(banner(page).getByRole("status")).toHaveText("Carrito: 3 artículos");
  });
});

test.describe("F-020 keyboard", () => {
  // Touch devices have no Tab key; the desktop project covers keyboard use.
  test.skip(({ isMobile }) => isMobile, "keyboard only on desktop");

  test("CA-6: «Saltar al contenido» is the first stop and moves focus to main", async ({
    page,
  }) => {
    await visit(page, "/es");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Saltar al contenido" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("CA-2: the phone menu keeps focus inside, Esc closes and focus goes back", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await visit(page, "/es");
    await page.keyboard.press("Tab"); // skip link
    await page.keyboard.press("Tab");
    const button = banner(page).getByRole("button", { name: "Menú" });
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "Menú" })).toBeVisible();
    await expectAccessible(page);
    // After the last item a modal dialog lets focus leave the page for the browser's own UI
    // (`document.body` is then the active element), never for the page behind it. Checked after
    // every key, so it holds whatever the number of menu items (other specs add categories).
    const focusTrapped = () =>
      page.evaluate(
        () =>
          document.activeElement === document.body ||
          Boolean(document.activeElement?.closest("dialog[open]")),
      );
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press(key);
        expect(await focusTrapped(), `${key} #${i + 1}`).toBe(true);
      }
    }
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(button).toBeFocused();
  });

  test.describe("with the sample category", () => {
    test.skip(!hasSampleData, "needs the seeded sample data (previews and local only)");

    test("CA-3: a desktop dropdown opens with Enter; Esc closes it and focus goes back", async ({
      page,
    }) => {
      await visit(page, "/es");
      const nav = banner(page).getByRole("navigation", { name: "Principal" });
      const button = nav.getByRole("button", { name: seedProduct.category.es });
      await button.focus();
      await page.keyboard.press("Enter");
      const all = nav.getByRole("link", { name: `Todo en ${seedProduct.category.es}` });
      await expect(all).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(all).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(all).toBeHidden();
      await expect(button).toBeFocused();
    });
  });
});

test.describe("F-020 error pages", () => {
  test("CA-5: /de/no-existe answers 404 in German, with a way home and search", async ({
    page,
  }) => {
    const response = await page.goto("/de/no-existe"); // eslint-disable-line no-restricted-syntax -- a 404 page must not fail visit()
    expect(response?.status()).toBe(404);
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Seite nicht gefunden");
    await expect(page.getByRole("main").getByRole("link", { name: /Startseite/ })).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("combobox", { name: "Oder suchen Sie, was Sie brauchen:" }),
    ).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expectAccessible(page);
  });

  // Lighthouse refuses to audit a page that answers 404, so it is covered here.
  test("F-071 CA-1: the 404 page is accessible in every language", async ({ page }) => {
    for (const locale of ["es", "en", "de"]) {
      const response = await page.goto(`/${locale}/f-071-missing`); // eslint-disable-line no-restricted-syntax -- a 404 page must not fail visit()
      expect(response?.status()).toBe(404);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page);
    }
  });

  test("CA-5: a failing page shows the error page in Spanish with «Intentar de nuevo»", async ({
    page,
  }) => {
    await visit(page, "/es/catalogo/error", {
      ready: (p) => p.getByRole("heading", { name: "Algo ha fallado" }),
    });
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("button", { name: "Intentar de nuevo" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Volver a la página de inicio" })).toBeVisible();
  });
});

test.describe("F-020 minimal pages (D-1, D-4)", () => {
  test("search, account and cart exist, are not indexed and link onwards", async ({ page }) => {
    for (const path of ["/es/buscar", "/es/cuenta", "/es/carrito"]) {
      await visit(page, path);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    }
    await expect(
      page.getByRole("main").getByRole("link", { name: "Ver todos los productos" }),
    ).toBeVisible();
    await visit(page, "/es/buscar?q=crema");
    await expect(page.getByRole("heading", { name: "Resultados para «crema»" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("combobox")).toHaveValue("crema");
  });

  test("offers and featured pages answer in every language", async ({ page }) => {
    await visit(page, "/en/offers");
    // F-014: empty or with the demo's lots near their expiry.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Offers");
    await visit(page, "/de/highlights");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Highlights");
  });

  test.describe("with the sample product", () => {
    test.skip(!hasSampleData, "needs the seeded sample data (previews and local only)");

    test("«Todos los productos» lists the published products", async ({ page }) => {
      // F-021: newest first, 24 per page; products made by other specs can push it to a later page.
      await visit(page, "/es/productos");
      await expect(
        page.getByRole("list", { name: "Todos los productos" }).getByRole("listitem").first(),
      ).toBeVisible();
    });
  });
});

// ---- Admin: «Mostrar en el menú» (D-2) -------------------------------------------------------

let token = "";
const auth = () => ({ Authorization: `JWT ${token}` });

async function api<T>(
  request: APIRequestContext,
  method: "post" | "patch" | "delete",
  url: string,
  data?: unknown,
): Promise<T> {
  const response: APIResponse = await request[method](url, {
    headers: auth(),
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${url} → ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

const PROPAGATION = { timeout: 30_000, intervals: [1_000, 2_000, 5_000] };

test.describe("F-020 menu collections", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");
  // One project is enough for an admin round trip.
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("CA-3, D-2: a collection with «Mostrar en el menú» is in the menu; without it, it is not", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const names = { es: `Menú ${tag}`, en: `Menu ${tag}`, de: `Menü ${tag}` };
    const { doc } = await api<{ doc: { id: number } }>(
      request,
      "post",
      "/api/product-collections?locale=es",
      { name: names.es, slug: `menu-es-${tag}`, showInMenu: true },
    );
    try {
      for (const locale of ["en", "de"] as const) {
        await api(request, "patch", `/api/product-collections/${doc.id}?locale=${locale}`, {
          name: names[locale],
          slug: `menu-${locale}-${tag}`,
        });
      }
      await api(request, "patch", `/api/product-collections/${doc.id}?locale=es`, {
        status: "published",
      });
      const nav = banner(page).getByRole("navigation", { name: "Principal" });
      await expect(async () => {
        await visit(page, "/es");
        await nav.getByRole("button", { name: "Colecciones" }).click({ timeout: 2_000 });
        await expect(nav.getByRole("link", { name: names.es })).toBeVisible({ timeout: 2_000 });
      }).toPass(PROPAGATION);
      await expectAccessible(page);

      await api(request, "patch", `/api/product-collections/${doc.id}?locale=es`, {
        showInMenu: false,
      });
      await expect(async () => {
        await visit(page, "/es");
        await expect(nav.getByRole("link", { name: names.es })).toHaveCount(0, { timeout: 2_000 });
      }).toPass(PROPAGATION);
    } finally {
      await request.delete(`/api/product-collections/${doc.id}`, { headers: auth() });
    }
  });
});
