import { readFile } from "node:fs/promises";
import path from "node:path";

import type { APIRequestContext, Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, expectAccessible, test, visit } from "./fixtures";

// F-022: the product page. Needs the seeded test admin (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const LOCALES = ["es", "en", "de"] as const;
type Locale = (typeof LOCALES)[number];
type Texts = Record<Locale, string>;

let token = "";

async function api<T>(
  request: APIRequestContext,
  method: "post" | "patch" | "get",
  url: string,
  data?: unknown,
): Promise<T> {
  const response = await request[method](url, {
    headers: { Authorization: `JWT ${token}` },
    ...(data === undefined ? {} : { data }),
  });
  expect(
    response.ok(),
    `${method.toUpperCase()} ${url} → ${response.status()} ${response.ok() ? "" : await response.text()}`,
  ).toBe(true);
  return (await response.json()) as T;
}

/** Shop checks after a write retry until they see the change (other Vercel instances). */
const PROPAGATION = { timeout: 30_000, intervals: [1_000, 2_000, 5_000] };

const slugOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function texts(base: Texts, tag: string): { name: Texts; slug: Texts } {
  const name = Object.fromEntries(LOCALES.map((l) => [l, `${base[l]} ${tag}`])) as Texts;
  const slug = Object.fromEntries(LOCALES.map((l) => [l, slugOf(name[l])])) as Texts;
  return { name, slug };
}

function richText(text: string) {
  return {
    root: {
      type: "root",
      format: "",
      indent: 0,
      version: 1,
      direction: "ltr",
      children: [
        {
          type: "paragraph",
          format: "",
          indent: 0,
          version: 1,
          direction: "ltr",
          textFormat: 0,
          children: [
            { type: "text", text, format: 0, detail: 0, mode: "normal", style: "", version: 1 },
          ],
        },
      ],
    },
  };
}

/** A published category complete in the three languages. */
async function createCategory(
  request: APIRequestContext,
  t: { name: Texts; slug: Texts },
): Promise<number> {
  const { doc } = await api<{ doc: { id: number } }>(request, "post", "/api/categories?locale=es", {
    name: t.name.es,
    slug: t.slug.es,
  });
  for (const locale of ["en", "de"] as const) {
    await api(request, "patch", `/api/categories/${doc.id}?locale=${locale}`, {
      name: t.name[locale],
      slug: t.slug[locale],
    });
  }
  await api(request, "patch", `/api/categories/${doc.id}?locale=es`, { status: "published" });
  return doc.id;
}

async function uploadPhoto(request: APIRequestContext, alt: string): Promise<number> {
  const file = await readFile(path.join(import.meta.dirname, "fixtures/sample-product.jpg"));
  const upload = await request.post("/api/media?locale=es", {
    headers: { Authorization: `JWT ${token}` },
    multipart: {
      // A name of its own: parallel uploads of one file name collide.
      file: {
        name: `page-${Date.now()}-${Math.floor(Math.random() * 1e6)}.jpg`,
        mimeType: "image/jpeg",
        buffer: file,
      },
      _payload: JSON.stringify({ alt }),
    },
  });
  expect(upload.ok(), `upload → ${upload.status()} ${await upload.text()}`).toBe(true);
  const media = ((await upload.json()) as { doc: { id: number } }).doc.id;
  for (const locale of ["en", "de"] as const) {
    await api(request, "patch", `/api/media/${media}?locale=${locale}`, { alt });
  }
  return media;
}

interface VariantData {
  size?: string;
  price: number;
  compareAtPrice?: number;
  netQuantity?: number;
  netUnit?: "ml" | "g";
  /** Units of one lot received for it. */
  stock?: number;
}

/** A product complete in the three languages, in `category` with `photo`, with its variants. */
async function createProduct(
  request: APIRequestContext,
  t: { name: Texts; slug: Texts },
  base: { category: number; photo: number },
  variants: VariantData[],
  extra: Record<string, unknown> = {},
): Promise<{ id: number; variants: { id: number; sku: string }[] }> {
  const sizes = variants.flatMap((v) => (v.size ? [v.size] : []));
  const { doc } = await api<{ doc: { id: number } }>(request, "post", "/api/products?locale=es", {
    name: t.name.es,
    slug: t.slug.es,
    shortDescription: `${t.name.es}.`,
    description: richText(`${t.name.es}.`),
    categories: [base.category],
    gallery: [{ image: base.photo }],
    ...(sizes.length && {
      options: [{ attribute: "size", values: sizes.map((label) => ({ label })) }],
    }),
    ...extra,
  });
  const { options } = await api<{ options?: unknown }>(
    request,
    "get",
    `/api/products/${doc.id}?locale=es&depth=0`,
  );
  for (const locale of ["en", "de"] as const) {
    await api(request, "patch", `/api/products/${doc.id}?locale=${locale}`, {
      name: t.name[locale],
      slug: t.slug[locale],
      shortDescription: `${t.name[locale]}.`,
      description: richText(`${t.name[locale]}.`),
      ...(sizes.length && { options }),
    });
  }
  const created: { id: number; sku: string }[] = [];
  for (const [index, variant] of variants.entries()) {
    const { size, stock, ...fields } = variant;
    const sku = `PDP-${doc.id}-${index}`;
    const { doc: row } = await api<{ doc: { id: number } }>(request, "post", "/api/variants", {
      product: doc.id,
      sku,
      active: true,
      ...(size && { size: slugOf(size) }),
      ...fields,
    });
    if (stock) {
      await api(request, "post", "/api/lots/receive", {
        variant: row.id,
        code: `L-${sku}`,
        quantity: stock,
      });
    }
    created.push({ id: row.id, sku });
  }
  return { id: doc.id, variants: created };
}

const publish = (request: APIRequestContext, id: number, status = "published") =>
  api(request, "patch", `/api/products/${id}?locale=es`, { status });

/** The product page once it shows `name` (the cache may still hold an older copy). */
async function openProduct(page: Page, url: string, name: string) {
  await expect(async () => {
    await visit(page, url, { ready: (p) => p.locator("#product[data-enhanced]") });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  }).toPass(PROPAGATION);
}

const status = (page: Page) => page.locator("#product").getByRole("status");
test.describe("F-022 product page", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-2…CA-7: variants, price, stock, photos, zoom, details and the button", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const t = texts({ es: "Sérum de rosa", en: "Rose serum", de: "Rosenserum" }, tag);
    const category = await createCategory(
      request,
      texts({ es: "Rostro", en: "Face", de: "Gesicht" }, tag),
    );
    const [all, large] = [
      await uploadPhoto(request, `Frasco ${tag}`),
      await uploadPhoto(request, `Frasco grande ${tag}`),
    ];
    const product = await createProduct(
      request,
      t,
      { category, photo: all },
      [
        {
          size: "50 ml",
          price: 24.9,
          compareAtPrice: 29.9,
          netQuantity: 50,
          netUnit: "ml",
          stock: 3,
        },
        { size: "100 ml", price: 39.9, netQuantity: 100, netUnit: "ml", stock: 10 },
      ],
      { inci: "Aqua, Rosa damascena", allergens: "Geraniol" },
    );
    const [small, big] = product.variants as [
      { id: number; sku: string },
      { id: number; sku: string },
    ];
    // F-011 CA-5: one photo per size.
    await api(request, "patch", `/api/products/${product.id}?locale=es`, {
      gallery: [
        { image: all, variants: [small.id] },
        { image: large, variants: [big.id] },
      ],
    });
    await publish(request, product.id);
    const url = `/es/productos/${t.slug.es}`;

    await test.step("CA-2/CA-6/D-6: opens on the first size with stock, its price and stock", async () => {
      await openProduct(page, url, t.name.es);
      await expect(page.getByRole("radio", { name: "50 ml" })).toBeChecked();
      await expect(page.getByText("Antes 29,90 CHF, ahora 24,90 CHF")).toBeAttached();
      await expect(page.getByText("Solo 3 disponibles")).toBeVisible();
      await expect(page.getByText(`Ref. ${small.sku}`)).toBeVisible();
      await expect(page.getByText("49,80 CHF / 100 ml")).toBeVisible();
      await expect(page.getByRole("img", { name: `Frasco grande ${tag}` })).toBeHidden();
      await expect(page.getByRole("button", { name: "Añadir al carrito" })).toBeEnabled();
    });

    await test.step("CA-3: only the details with text, folded, open with the keyboard", async () => {
      const details = page.locator("#product summary");
      await expect(details).toHaveText(["Ingredientes (INCI)", "Alérgenos"]);
      await expect(page.getByText("Aqua, Rosa damascena")).toBeHidden();
      await details.first().focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText("Aqua, Rosa damascena")).toBeVisible();
    });

    await test.step("CA-4: another size with the keyboard changes price, photos and URL", async () => {
      await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
      await page.getByRole("radio", { name: "50 ml" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("radio", { name: "100 ml" })).toBeChecked();
      await expect(page.getByText(`Ref. ${big.sku}`)).toBeVisible();
      await expect(
        page.locator("[data-panel]:not([hidden])").getByText("Precio: 39,90 CHF"),
      ).toBeAttached();
      await expect(page.getByRole("img", { name: `Frasco grande ${tag}` })).toBeVisible();
      await expect(page.getByRole("img", { name: `Frasco ${tag}` })).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`\\?v=${big.sku}$`));
      await expect(status(page)).toContainText("100 ml: Precio: 39,90 CHF");
      // No reload: the page's own state is still there.
      expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
      await expectAccessible(page);
    });

    await test.step("CA-4: a size picked before the page is interactive is kept", async () => {
      // Hold the JavaScript so the click lands on the server HTML, as on a slow phone.
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/_next/static/**/*.js", async (route) => {
        await held;
        await route.continue();
      });
      // eslint-disable-next-line no-restricted-syntax -- visit() waits for the held scripts; axe runs below
      await page.goto(url, { waitUntil: "commit" });
      await page.locator("label", { hasText: "100 ml" }).click();
      release();
      await expect(page.locator("#product[data-enhanced]")).toBeAttached();
      await page.unroute("**/_next/static/**/*.js");
      await expect(page.getByRole("radio", { name: "100 ml" })).toBeChecked();
      await expect(page.getByText(`Ref. ${big.sku}`)).toBeVisible();
      await expect(page.getByText(`Ref. ${small.sku}`)).toBeHidden();
      await expectAccessible(page);
    });

    await test.step("CA-4: ?v= opens that variant; an unknown SKU keeps the default", async () => {
      await visit(page, `${url}?v=${big.sku}`, {
        ready: (p) => p.locator("#product[data-enhanced]"),
      });
      await expect(page.getByRole("radio", { name: "100 ml" })).toBeChecked();
      await expect(page.getByText(`Ref. ${big.sku}`)).toBeVisible();
      await visit(page, `${url}?v=NO-EXISTE`, {
        ready: (p) => p.locator("#product[data-enhanced]"),
      });
      await expect(page.getByRole("radio", { name: "50 ml" })).toBeChecked();
    });

    await test.step("CA-7: zoom opens with the keyboard, keeps focus inside and gives it back", async () => {
      const zoom = page.getByRole("button", { name: "Ampliar foto 1" });
      await zoom.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("img", { name: `Frasco ${tag}` })).toBeVisible();
      await expectAccessible(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(zoom).toBeFocused();
    });

    await test.step("CA-5/D-3: the button checks on the server and adds to the cart (F-030)", async () => {
      await page.getByRole("spinbutton", { name: "Cantidad" }).fill("2");
      await page.getByRole("button", { name: "Añadir al carrito" }).click();
      await expect(status(page)).toHaveText("Añadido al carrito.");
    });

    await test.step("CA-4: a size chosen right after adding to the cart is kept", async () => {
      await visit(page, `${url}?v=${big.sku}`, {
        ready: (p) => p.locator("#product[data-enhanced]"),
      });
      // In the page itself, so that the choice lands before Next.js renders the new cart: it
      // used to bring back the `?v=` of when the button was pressed.
      const kept = await page.evaluate(async (other) => {
        const root = document.querySelector("#product")!;
        const live = root.querySelector("[data-live]")!;
        const added = new Promise<void>((resolve) =>
          new MutationObserver(() => live.textContent && resolve()).observe(live, {
            childList: true,
          }),
        );
        root
          .querySelector<HTMLButtonElement>("[data-panel]:not([hidden]) button[type=submit]")!
          .click();
        await added;
        const radio = root.querySelector<HTMLInputElement>("input[type=radio]:not(:checked)")!;
        radio.click();
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return radio.checked && location.search === `?v=${other}`;
      }, small.sku);
      expect(kept).toBe(true);
      await expect(page.getByText(`Ref. ${small.sku}`)).toBeVisible();
    });

    await test.step("CA-1: the same page in English and German", async () => {
      await openProduct(page, `/en/products/${t.slug.en}`, t.name.en);
      await expect(page.getByText("Only 3 left")).toBeVisible();
      await openProduct(page, `/de/produkte/${t.slug.de}`, t.name.de);
      await expect(page.getByRole("button", { name: "In den Warenkorb" })).toBeVisible();
    });
  });

  test("CA-5: sold out, limited and replenishable; hidden is a 404, archived moves", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const limited = texts(
      { es: "Edición limitada", en: "Limited edition", de: "Limitierte Edition" },
      tag,
    );
    const replenish = texts({ es: "Jabón", en: "Soap", de: "Seife" }, tag);
    const category = texts({ es: "Baño", en: "Bath", de: "Bad" }, tag);

    const categoryId = await createCategory(request, category);
    const photo = await uploadPhoto(request, `Foto ${tag}`);
    const base = { category: categoryId, photo };
    const one = await createProduct(request, limited, base, [{ price: 30 }], {
      restockType: "limited",
    });
    const two = await createProduct(request, replenish, base, [{ price: 8 }]);
    await publish(request, one.id);
    await publish(request, two.id);

    await test.step("limited edition without stock: «Agotado», disabled", async () => {
      await openProduct(page, `/es/productos/${limited.slug.es}`, limited.name.es);
      await expect(page.getByRole("button", { name: "Agotado" })).toBeDisabled();
      await expect(page.getByText("Vuelve pronto")).toHaveCount(0);
    });

    await test.step("replenishable without stock: «Agotado» and «Vuelve pronto»", async () => {
      await openProduct(page, `/es/productos/${replenish.slug.es}`, replenish.name.es);
      await expect(page.getByRole("button", { name: "Agotado" })).toBeDisabled();
      await expect(page.getByText("Agotado. Vuelve pronto")).toBeVisible();
    });

    await test.step("a hidden product answers a real 404 at once", async () => {
      await publish(request, two.id, "hidden");
      await expect(async () => {
        const response = await page.request.get(`/es/productos/${replenish.slug.es}`);
        expect(response.status()).toBe(404);
      }).toPass(PROPAGATION);
    });

    await test.step("an archived product moves (301) to its main category", async () => {
      await publish(request, one.id, "archived");
      await expect(async () => {
        const response = await page.request.get(`/en/products/${limited.slug.en}`, {
          maxRedirects: 0,
        });
        expect(response.status()).toBe(301);
        expect(new URL(response.headers().location ?? "", "https://x").pathname).toBe(
          `/en/${category.slug.en}`,
        );
      }).toPass(PROPAGATION);
    });
  });
});
