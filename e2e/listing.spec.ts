import { readFile } from "node:fs/promises";
import path from "node:path";

import type { APIRequestContext, APIResponse, Page } from "@playwright/test";

import { adminSession } from "./admin-session";
import { expect, test, visit } from "./fixtures";

// F-021: category and collection listings. Needs the seeded test admin (previews and local only).
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);

const LOCALES = ["es", "en", "de"] as const;
type Locale = (typeof LOCALES)[number];
type Texts = Record<Locale, string>;

let token = "";
const auth = () => ({ Authorization: `JWT ${token}` });

function call(
  request: APIRequestContext,
  method: "post" | "patch" | "get" | "delete",
  url: string,
  data?: unknown,
): Promise<APIResponse> {
  return request[method](url, { headers: auth(), ...(data === undefined ? {} : { data }) });
}

async function api<T>(
  request: APIRequestContext,
  method: "post" | "patch" | "get" | "delete",
  url: string,
  data?: unknown,
): Promise<T> {
  const response = await call(request, method, url, data);
  expect(
    response.ok(),
    `${method.toUpperCase()} ${url} → ${response.status()} ${response.ok() ? "" : await response.text()}`,
  ).toBe(true);
  return (await response.json()) as T;
}

/** Shop checks after a write reload until they see the change (other Vercel instances). */
const PROPAGATION = { timeout: 30_000, intervals: [1_000, 2_000, 5_000] };

async function expectInStore(page: Page, url: string, check: () => Promise<void>) {
  await expect(async () => {
    await visit(page, url);
    await check();
  }).toPass(PROPAGATION);
}

/** A page that must end up a 404 (streamed: its very first hit can answer 200 + noindex). */
async function expectNotFound(page: Page, url: string) {
  await expect(async () => {
    const response = await page.request.get(url);
    expect(response.status()).toBe(404);
  }).toPass(PROPAGATION);
}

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

/** A category or collection complete in the three languages, then published. */
async function createTaxonomy(
  request: APIRequestContext,
  collection: "categories" | "product-collections",
  t: { name: Texts; slug: Texts },
  extra: Record<string, unknown> = {},
): Promise<number> {
  const { doc } = await api<{ doc: { id: number } }>(
    request,
    "post",
    `/api/${collection}?locale=es`,
    { name: t.name.es, slug: t.slug.es, ...extra },
  );
  for (const locale of ["en", "de"] as const) {
    await api(request, "patch", `/api/${collection}/${doc.id}?locale=${locale}`, {
      name: t.name[locale],
      slug: t.slug[locale],
    });
  }
  await api(request, "patch", `/api/${collection}/${doc.id}?locale=es`, { status: "published" });
  return doc.id;
}

async function uploadPhoto(request: APIRequestContext, alt: string): Promise<number> {
  const file = await readFile(path.join(import.meta.dirname, "fixtures/sample-product.jpg"));
  const upload = await request.post("/api/media?locale=es", {
    headers: auth(),
    multipart: {
      // A name of its own: parallel uploads of one file name collide.
      file: {
        name: `listing-${Date.now()}-${Math.floor(Math.random() * 1e6)}.jpg`,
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
  /** Size label ("50 ml"); several variants need a size each. */
  size?: string;
  price: number;
  compareAtPrice?: number;
  netQuantity?: number;
  netUnit?: "ml" | "g";
}

/** A published product in `categories`, with its variants (each gets its id back). */
async function createProduct(
  request: APIRequestContext,
  t: { name: Texts; slug: Texts },
  categories: number[],
  media: number,
  variants: VariantData[],
): Promise<{ id: number; variants: number[] }> {
  const sizes = variants.flatMap((v) => (v.size ? [v.size] : []));
  const { doc } = await api<{ doc: { id: number } }>(request, "post", "/api/products?locale=es", {
    name: t.name.es,
    slug: t.slug.es,
    categories,
    gallery: [{ image: media }],
    shortDescription: `${t.name.es}.`,
    description: richText(`${t.name.es}.`),
    ...(sizes.length && {
      options: [{ attribute: "size", values: sizes.map((label) => ({ label })) }],
    }),
  });
  // Option values are localized: the same labels in English and German.
  const { options } = await api<{ options?: { values: Record<string, unknown>[] }[] }>(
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
  const ids: number[] = [];
  for (const [index, variant] of variants.entries()) {
    const { size, ...fields } = variant;
    const { doc: created } = await api<{ doc: { id: number } }>(request, "post", "/api/variants", {
      product: doc.id,
      sku: `LST-${doc.id}-${index}-${Math.floor(Math.random() * 1e6)}`,
      active: true,
      ...(size && { size: slugOf(size) }),
      ...fields,
    });
    ids.push(created.id);
  }
  await api(request, "patch", `/api/products/${doc.id}?locale=es`, { status: "published" });
  return { id: doc.id, variants: ids };
}

const grid = (page: Page, name: string) => page.getByRole("list", { name, exact: true });
const cards = (page: Page, name: string) => grid(page, name).getByRole("listitem");
const card = (page: Page, list: string, product: string) =>
  cards(page, list).filter({ has: page.getByRole("link", { name: product, exact: true }) });

test.describe("F-021 listings", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1…CA-5, CA-7, CA-8: category with its subcategories, cards, order and stock", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const parent = texts({ es: "Cuerpo", en: "Body", de: "Körper" }, tag);
    const child = texts({ es: "Bálsamos", en: "Balms", de: "Balsame" }, tag);
    const empty = texts({ es: "Vacía", en: "Empty", de: "Leer" }, tag);
    const older = texts(
      { es: "Bálsamo de caléndula", en: "Calendula balm", de: "Ringelblumenbalsam" },
      tag,
    );
    const newer = texts({ es: "Aceite de rosa", en: "Rose oil", de: "Rosenöl" }, tag);
    const collection = texts({ es: "Selección", en: "Selection", de: "Auswahl" }, tag);

    const parentId = await createTaxonomy(request, "categories", parent, {
      description: richText(`Texto de ${parent.name.es}`),
    });
    const childId = await createTaxonomy(request, "categories", child, { parent: parentId });
    await createTaxonomy(request, "categories", empty, { parent: parentId });
    const media = await uploadPhoto(request, `Foto ${tag}`);

    // CA-3: in the subcategory only. Two sizes: «desde», «before» price, unit price, and stock in
    // only one of them (D-3: each variant has its own stock).
    const balm = await createProduct(request, older, [childId], media, [
      { size: "100 ml", price: 39.9, netQuantity: 100, netUnit: "ml" },
      { size: "50 ml", price: 24.9, compareAtPrice: 29.9, netQuantity: 50, netUnit: "ml" },
    ]);
    await api(request, "post", "/api/lots/receive", {
      variant: balm.variants[1],
      code: `L-${tag}`,
      quantity: 3,
    });
    // Published later, directly in the parent, without any stock.
    const oil = await createProduct(request, newer, [parentId], media, [{ price: 18 }]);
    await createTaxonomy(request, "product-collections", collection, {
      products: [balm.id, oil.id],
    });

    const parentUrl = `/es/${parent.slug.es}`;
    await test.step("CA-1/CA-3/CA-5: the parent lists its subcategory's product, newest first", async () => {
      await expectInStore(page, parentUrl, async () => {
        await expect(cards(page, parent.name.es)).toHaveCount(2);
      });
      await expect(grid(page, parent.name.es).getByRole("heading", { level: 3 })).toHaveText([
        newer.name.es,
        older.name.es,
      ]);
    });

    await test.step("CA-2: breadcrumbs, title, text, subcategories and grid", async () => {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(parent.name.es);
      await expect(page.getByText(`Texto de ${parent.name.es}`)).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Subcategorías" }).getByRole("link"),
      ).toHaveText([child.name.es, empty.name.es]);
      await expect(page.getByRole("navigation", { name: "Estás aquí" })).toContainText(
        parent.name.es,
      );
    });

    await test.step("CA-4: price «desde», struck «before» price, unit price, stock per variant", async () => {
      const balmCard = card(page, parent.name.es, older.name.es);
      await expect(balmCard.getByText("Antes 29,90 CHF, ahora desde 24,90 CHF")).toBeAttached();
      await expect(balmCard.locator("s")).toHaveText("29,90 CHF");
      await expect(balmCard).toContainText("Desde 24,90 CHF");
      await expect(balmCard).toContainText("49,80 CHF / 100 ml");
      // Only one size has stock: its own 3, never a sum.
      await expect(balmCard).toContainText("Solo 3 disponibles");
      await expect(balmCard.getByRole("img")).toHaveAttribute("alt", `Foto ${tag}`);
      const oilCard = card(page, parent.name.es, newer.name.es);
      await expect(oilCard).toContainText("Agotado");
      await expect(oilCard).not.toContainText("Desde");
      await oilCard.getByRole("link", { name: newer.name.es }).click();
      await expect(page).toHaveURL(new RegExp(`/es/productos/${newer.slug.es}$`));
    });

    await test.step("CA-1: translated path in German and English", async () => {
      await visit(page, `/de/${parent.slug.de}/${child.slug.de}`);
      await expect(cards(page, child.name.de)).toHaveCount(1);
      await expect(card(page, child.name.de, older.name.de)).toContainText("Nur noch 3");
      await visit(page, `/en/${parent.slug.en}`);
      await expect(card(page, parent.name.en, newer.name.en)).toContainText("Sold out");
    });

    await test.step("CA-8: new stock clears the product's «Agotado» on the next visit", async () => {
      const [variant] = oil.variants;
      await api(request, "post", "/api/lots/receive", {
        variant,
        code: `O-${tag}`,
        quantity: 10,
      });
      await expectInStore(page, parentUrl, async () => {
        await expect(card(page, parent.name.es, newer.name.es)).not.toContainText("Agotado");
      });
      await expect(card(page, parent.name.es, newer.name.es)).not.toContainText("Solo");
    });

    await test.step("CA-5: a collection keeps its hand-made order", async () => {
      await expectInStore(page, `/es/colecciones/${collection.slug.es}`, async () => {
        await expect(grid(page, collection.name.es).getByRole("heading", { level: 3 })).toHaveText([
          older.name.es,
          newer.name.es,
        ]);
      });
    });

    await test.step("CA-7: an empty category says so, links on and is noindex", async () => {
      await visit(page, `/es/${parent.slug.es}/${empty.slug.es}`);
      const main = page.getByRole("main");
      await expect(main).toContainText("Todavía no hay productos en esta categoría.");
      await expect(main.getByRole("link", { name: `Volver a ${parent.name.es}` })).toBeVisible();
      await expect(main.getByRole("link", { name: "Ver todos los productos" })).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    });

    await test.step("CA-5b: «Todos los productos» lists them, newest first", async () => {
      await expectInStore(page, "/es/productos", async () => {
        const names = await grid(page, "Todos los productos")
          .getByRole("heading", { level: 3 })
          .allTextContents();
        expect(names.indexOf(newer.name.es)).toBeGreaterThanOrEqual(0);
        expect(names.indexOf(newer.name.es)).toBeLessThan(names.indexOf(older.name.es));
      });
    });
  });

  test("CA-6: 24 per page with real links, a canonical per page and 404s outside", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "data-heavy: one project is enough");
    test.setTimeout(300_000);
    token = await adminSession(page);
    const request = page.request;
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const category = texts({ es: "Muchos", en: "Many", de: "Viele" }, tag);
    const id = await createTaxonomy(request, "categories", category);
    const media = await uploadPhoto(request, `Foto ${tag}`);
    for (let n = 1; n <= 25; n++) {
      const name = String(n).padStart(2, "0");
      await createProduct(
        request,
        texts({ es: `Jabón ${name}`, en: `Soap ${name}`, de: `Seife ${name}` }, tag),
        [id],
        media,
        [{ price: 5 }],
      );
    }

    const base = `/es/${category.slug.es}`;
    await expectInStore(page, base, async () => {
      await expect(cards(page, category.name.es)).toHaveCount(24);
    });
    const pages = page.getByRole("navigation", { name: "Páginas" });
    await expect(pages.getByRole("link", { name: "Página 1" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${base}$`),
    );

    await pages.getByRole("link", { name: "Siguiente" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/pagina/2$`));
    await expect(cards(page, category.name.es)).toHaveCount(1);
    // The oldest product is the last one.
    await expect(cards(page, category.name.es)).toContainText(`Jabón 01 ${tag}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `${category.name.es} – Página 2`,
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${base}/pagina/2$`),
    );
    await expect(page.locator('link[rel="alternate"][hreflang="de"]')).toHaveAttribute(
      "href",
      new RegExp(`/de/${category.slug.de}/seite/2$`),
    );
    await visit(page, `${base}/pagina/2`);

    await expectNotFound(page, `${base}/pagina/1`);
    await expectNotFound(page, `${base}/pagina/3`);
  });
});
