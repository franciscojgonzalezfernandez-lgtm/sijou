import { readFile } from "node:fs/promises";
import path from "node:path";

import type { APIRequestContext, APIResponse, Page } from "@playwright/test";

import { expect, visit } from "./fixtures";

/** Catalogue builders shared by the shop specs (F-021, F-017): REST calls as the test admin. */
export const LOCALES = ["es", "en", "de"] as const;
export type Locale = (typeof LOCALES)[number];
export type Texts = Record<Locale, string>;

let token = "";

/** The admin token every call below sends (from `adminSession`). */
export function useToken(value: string): void {
  token = value;
}
const auth = () => ({ Authorization: `JWT ${token}` });

export function call(
  request: APIRequestContext,
  method: "post" | "patch" | "get" | "delete",
  url: string,
  data?: unknown,
): Promise<APIResponse> {
  return request[method](url, { headers: auth(), ...(data === undefined ? {} : { data }) });
}

export async function api<T>(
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
export const PROPAGATION = { timeout: 30_000, intervals: [1_000, 2_000, 5_000] };

export async function expectInStore(page: Page, url: string, check: () => Promise<void>) {
  await expect(async () => {
    await visit(page, url);
    await check();
  }).toPass(PROPAGATION);
}

/** A page that must end up a 404 (streamed: its very first hit can answer 200 + noindex). */
export async function expectNotFound(page: Page, url: string) {
  await expect(async () => {
    const response = await page.request.get(url);
    expect(response.status()).toBe(404);
  }).toPass(PROPAGATION);
}

export const slugOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function texts(base: Texts, tag: string): { name: Texts; slug: Texts } {
  const name = Object.fromEntries(LOCALES.map((l) => [l, `${base[l]} ${tag}`])) as Texts;
  const slug = Object.fromEntries(LOCALES.map((l) => [l, slugOf(name[l])])) as Texts;
  return { name, slug };
}

export function richText(text: string) {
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
export async function createTaxonomy(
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

export async function uploadPhoto(request: APIRequestContext, alt: string): Promise<number> {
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

export interface VariantData {
  /** Size label ("50 ml"); several variants need a size each. */
  size?: string;
  price: number;
  compareAtPrice?: number;
  netQuantity?: number;
  netUnit?: "ml" | "g";
}

/** A published product in `categories`, with its variants (each gets its id back). */
export async function createProduct(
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

export const grid = (page: Page, name: string) => page.getByRole("list", { name, exact: true });
export const cards = (page: Page, name: string) => grid(page, name).getByRole("listitem");
export const card = (page: Page, list: string, product: string) =>
  cards(page, list).filter({ has: page.getByRole("link", { name: product, exact: true }) });
