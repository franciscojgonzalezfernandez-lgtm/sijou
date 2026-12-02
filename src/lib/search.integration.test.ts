import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { rank } from "@/domain/search/search";
import type { Locale } from "@/i18n/locales";
import config from "@/payload.config";

import { searchIndex } from "./search";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-023 against a real, migrated Postgres: what the index reads, in the three languages. */
const url = process.env.DATABASE_URL;
const tag = `srch${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const SKIP_PUBLISH = { skipPublishCheck: true };
type Texts = Record<Locale, string>;
let payload: Payload;
let n = 0;

const paragraph = (text: string) => ({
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
});

async function category(names: Texts, parent: number | null = null): Promise<number> {
  const doc = await payload.create({
    collection: "categories",
    locale: "es",
    data: { name: names.es, slug: `${tag}-c${n++}`, parent, status: "draft" } as never,
    overrideAccess: true,
  });
  for (const locale of ["en", "de"] as const) {
    await payload.update({
      collection: "categories",
      id: doc.id,
      locale,
      data: { name: names[locale], slug: `${tag}-c${n++}` },
      overrideAccess: true,
    });
  }
  await payload.update({
    collection: "categories",
    id: doc.id,
    data: { status: "published" } as never,
    overrideAccess: true,
  });
  return doc.id;
}

interface ProductData {
  name: Texts;
  short?: Texts;
  description?: Texts;
  inci?: string;
  categories?: number[];
  status?: string;
  kind?: string;
  activeVariant?: boolean;
}

async function product(data: ProductData): Promise<number> {
  const fields = (locale: Locale) => ({
    name: data.name[locale],
    slug: `${tag}-p${n++}`,
    shortDescription: data.short?.[locale] ?? null,
    description: data.description ? paragraph(data.description[locale]) : null,
    inci: data.inci ?? null,
  });
  const doc = await payload.create({
    collection: "products",
    locale: "es",
    data: {
      ...fields("es"),
      status: "draft",
      ...(data.kind && { kind: data.kind }),
      categories: data.categories ?? [],
    } as never,
    overrideAccess: true,
  });
  for (const locale of ["en", "de"] as const) {
    await payload.update({
      collection: "products",
      id: doc.id,
      locale,
      data: fields(locale) as never,
      overrideAccess: true,
    });
  }
  await payload.create({
    collection: "variants",
    data: {
      product: doc.id,
      sku: `${tag}-${n++}`,
      price: 10,
      active: data.activeVariant ?? true,
    },
    overrideAccess: true,
  });
  await payload.update({
    collection: "products",
    id: doc.id,
    data: { status: data.status ?? "published" } as never,
    overrideAccess: true,
    context: SKIP_PUBLISH,
  });
  return doc.id;
}

describe.runIf(url)("search index in Postgres (F-023)", () => {
  const ids: Record<string, number> = {};
  let bath = 0;
  // A made-up word keeps other data in the database out of the results.
  const word = tag;
  const mine = () => new Set(Object.values(ids));
  const search = async (locale: Locale, query: string) =>
    rank(await searchIndex(locale), query, locale).filter((id) => mine().has(id));

  beforeAll(async () => {
    payload = await getPayload({ config });
    bath = await category({ es: "Baño", en: "Bath", de: "Bad" });
    const salts = await category({ es: "Sales", en: "Salts", de: "Salze" }, bath);
    ids.lavender = await product({
      name: {
        es: `Jabón de lavanda ${word}`,
        en: `Lavender soap ${word}`,
        de: `Lavendelseife ${word}`,
      },
      categories: [salts],
    });
    ids.aloe = await product({
      name: { es: `Gel ${word}`, en: `Gel ${word}`, de: `Gel ${word}` },
      short: { es: "Frescor diario", en: "Daily freshness", de: "Tägliche Frische" },
      description: {
        es: "Con lavanda de Provenza",
        en: "With lavender from Provence",
        de: "Mit Lavendel aus der Provence",
      },
      inci: "Aloe Barbadensis Leaf Juice, Aqua",
    });
    const same = {
      es: `Jabón de lavanda ${word}`,
      en: `Lavender soap ${word}`,
      de: `Lavendelseife ${word}`,
    };
    ids.draft = await product({ name: same, status: "draft" });
    ids.hidden = await product({ name: same, status: "hidden" });
    ids.packaging = await product({ name: same, kind: "packaging" });
    ids.inactive = await product({ name: same, activeVariant: false });
  });

  afterAll(async () => {
    await payload.db.destroy?.();
  });

  it("HU-1, CA-2, CA-3: a misspelled name in each language, name matches first", async () => {
    expect(await search("es", `lavnda ${word}`)).toEqual([ids.lavender, ids.aloe]);
    expect(await search("en", `lavendr ${word}`)).toEqual([ids.lavender, ids.aloe]);
    expect(await search("de", `LAVENDEL ${word}`)).toEqual([ids.lavender, ids.aloe]);
  });

  it("HU-2, CA-1: by ingredient (INCI) and short description", async () => {
    expect(await search("es", `aloe ${word}`)).toEqual([ids.aloe]);
    expect(await search("de", `frische ${word}`)).toEqual([ids.aloe]);
  });

  it("CA-1: by the name of the category and of its parent, in the active language", async () => {
    expect(await search("es", `bano ${word}`)).toEqual([ids.lavender]);
    expect(await search("en", `salts ${word}`)).toEqual([ids.lavender]);
    expect(await search("de", `bad ${word}`)).toEqual([ids.lavender]);
    expect(await search("de", `bath ${word}`)).toEqual([]);
  });

  it("a published product with photos takes text edits in one language (found by the index)", async () => {
    // Regression: the publish check's `locale: "all"` photo lookup left the save in "all", so a
    // published product with photos silently kept its old texts.
    const photo = (await payload.db.create({
      collection: "media",
      data: { filename: `${tag}.webp`, mimeType: "image/webp", width: 1, height: 1 },
    })) as { id: number };
    for (const locale of ["es", "en", "de"] as const) {
      await payload.update({
        collection: "media",
        id: photo.id,
        locale,
        data: { alt: `Tónico ${locale}` },
        overrideAccess: true,
      });
    }
    const texts = (es: string, en: string, de: string) => ({ es, en, de });
    const id = await product({
      name: texts(`Tónico ${word}`, `Toner ${word}`, `Tonikum ${word}`),
      short: texts("Calma", "Calms", "Beruhigt"),
      description: texts("Para cada día", "For every day", "Für jeden Tag"),
      categories: [bath],
    });
    await payload.update({
      collection: "products",
      id,
      data: { gallery: [{ image: photo.id }] },
      overrideAccess: true,
      context: SKIP_PUBLISH,
    });
    await payload.update({
      collection: "products",
      id,
      locale: "en",
      data: { inci: "Hamamelis Virginiana Water" },
      overrideAccess: true,
    });
    const stored = await payload.findByID({ collection: "products", id, locale: "all", depth: 0 });
    expect((stored.inci as unknown as Record<string, string | null>).en).toBe(
      "Hamamelis Virginiana Water",
    );
    ids.toner = id;
    expect(await search("en", `hamamelis ${word}`)).toEqual([id]);
  });

  it("CA-8: drafts, hidden products, packaging and products without an active variant stay out", async () => {
    const index = new Set((await searchIndex("es")).map((entry) => entry.id));
    expect(index.has(ids.lavender!)).toBe(true);
    for (const key of ["draft", "hidden", "packaging", "inactive"]) {
      expect(index.has(ids[key]!), key).toBe(false);
    }
  });
});
