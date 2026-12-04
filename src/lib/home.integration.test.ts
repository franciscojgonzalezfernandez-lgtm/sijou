import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { removeDemoHome, writeDemoHome } from "./demo";
import { getAnnouncement, getHome } from "./home";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
const draft = { isEnabled: false };
vi.mock("next/headers", () => ({ draftMode: () => Promise.resolve(draft) }));

/**
 * F-024 against a real, migrated Postgres. The home page and the bar are single rows, so this
 * file runs alone (integration files run one after another).
 */
const url = process.env.DATABASE_URL;
const tag = `home-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
// An admin's save: relationship choices are checked with the admin's access (fields.ts).
const user = { id: 1, email: "admin@example.test", collection: "users" } as never;
let payload: Payload;
let n = 0;

const all = (text: string) => ({ es: `${text} es`, en: `${text} en`, de: `${text} de` });

async function photo(): Promise<number> {
  const doc = (await payload.db.create({
    collection: "media",
    data: { filename: `${tag}-${n++}.webp`, mimeType: "image/webp", width: 800, height: 600 },
  })) as { id: number };
  for (const [locale, alt] of Object.entries(all("Foto"))) {
    await payload.update({
      collection: "media",
      id: doc.id,
      locale: locale as "es",
      data: { alt },
      overrideAccess: true,
    });
  }
  return doc.id;
}

const slugs = new Map<number, string>();

/**
 * A sellable shop product (published in es, en and de, one active variant), skipping the content
 * check. Its slug is `slugs.get(id)` in every language.
 */
async function product(kind: "standard" | "packaging" = "standard"): Promise<number> {
  const slug = `${tag}-${n++}`;
  const doc = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: slug, slug, kind, status: "draft" } as never,
    overrideAccess: true,
  });
  for (const locale of ["en", "de"] as const) {
    await payload.update({
      collection: "products",
      id: doc.id,
      locale,
      data: { name: slug, slug },
      overrideAccess: true,
      context: { skipPublishCheck: true },
    });
  }
  slugs.set(doc.id, slug);
  await payload.create({
    collection: "variants",
    data: { product: doc.id, sku: `${tag}-${n++}`, price: 10, active: true },
    overrideAccess: true,
  });
  await setStatus(doc.id, "published");
  return doc.id;
}

async function setStatus(id: number, status: string) {
  await payload.update({
    collection: "products",
    id,
    data: { status } as never,
    overrideAccess: true,
    context: { skipPublishCheck: true },
  });
}

type Block = Record<string, unknown>;

/**
 * Saves the home page one language at a time, as the admin does: es and en as drafts; de as a
 * draft too, or published when `publish`. `texts(locale)` gives the blocks in that language.
 */
async function saveHome(texts: (locale: "es" | "en" | "de") => Block[], publish: boolean) {
  let ids: string[][] = [];
  for (const locale of ["es", "en", "de"] as const) {
    const last = locale === "de";
    const blocks = texts(locale).map((block, i) => ({
      ...block,
      ...(ids[i]?.[0] ? { id: ids[i][0] } : {}),
      ...(Array.isArray(block.slides)
        ? {
            slides: (block.slides as Block[]).map((slide, s) => ({
              ...slide,
              ...(ids[i]?.[s + 1] ? { id: ids[i][s + 1] } : {}),
            })),
          }
        : {}),
    }));
    const saved = (await payload.updateGlobal({
      slug: "home",
      locale,
      draft: !(last && publish),
      overrideAccess: false,
      user,
      depth: 0,
      data: { blocks, _status: last && publish ? "published" : "draft" } as never,
    })) as unknown as { blocks: Block[] };
    ids = saved.blocks.map((b) => [
      String(b.id),
      ...((b.slides as Block[] | undefined) ?? []).map((s) => String(s.id)),
    ]);
  }
}

const heroIn = (image: number, title: (l: string) => string) => (l: "es" | "en" | "de") => [
  { blockType: "hero", slides: [{ image, title: title(l) }] },
];

async function refusal(save: Promise<unknown>): Promise<string> {
  try {
    await save;
  } catch (error) {
    const errors = (error as { data?: { errors?: { message: string }[] } }).data?.errors ?? [];
    return errors.map((e) => e.message).join(" ") || String(error);
  }
  throw new Error("the save was not refused");
}

async function home(preview = false) {
  draft.isEnabled = preview;
  try {
    return await getHome("en");
  } finally {
    draft.isEnabled = false;
  }
}

describe.runIf(url)("home page and announcement bar in Postgres (F-024)", () => {
  let image: number;

  beforeAll(async () => {
    payload = await getPayload({ config });
    image = await photo();
  });

  afterAll(async () => {
    // Leaves an empty home page (the «Brisa» hero) and an inactive bar; `pnpm demo` refills a
    // seeded database's demo home page.
    await payload.updateGlobal({
      slug: "home",
      overrideAccess: true,
      data: { blocks: [], demoKey: null, _status: "published" } as never,
    });
    await payload.updateGlobal({
      slug: "announcement",
      overrideAccess: true,
      data: { active: false, startsAt: null, endsAt: null },
    });
    await payload.db.destroy?.();
  });

  it("CA-2: publishing without German is refused; with the 3 languages it is accepted", async () => {
    const message = await refusal(
      saveHome(
        (l) => [{ blockType: "hero", slides: [{ image, title: l === "de" ? "" : `Hola ${l}` }] }],
        true,
      ),
    );
    expect(message).toContain("falta el título en alemán");
    await saveHome(
      heroIn(image, (l) => `Published ${l}`),
      true,
    );
    const page = await home();
    expect(page.sections).toMatchObject([
      { type: "hero", slides: [{ title: "Published en", image: { alt: "Foto en" } }] },
    ]);
  });

  it("CA-4: a draft does not change the published page; the preview shows it", async () => {
    await saveHome(
      heroIn(image, (l) => `Draft ${l}`),
      false,
    );
    expect((await home()).sections).toMatchObject([
      { type: "hero", slides: [{ title: "Published en" }] },
    ]);
    const preview = await home(true);
    expect(preview.preview).toBe(true);
    expect(preview.sections).toMatchObject([{ type: "hero", slides: [{ title: "Draft en" }] }]);
  });

  it("D-3: the main banner goes first, and only once", async () => {
    const message = await refusal(
      saveHome(
        (l) => [
          { blockType: "featuredCollection", collection: null },
          { blockType: "hero", slides: [{ image, title: `T ${l}` }] },
        ],
        true,
      ),
    );
    expect(message).toContain("tiene que ser el primer bloque");
  });

  it("edge case: an archived featured product leaves the block; an empty block goes", async () => {
    const [a, b] = [await product(), await product()];
    await saveHome(
      (l) => [
        { blockType: "hero", slides: [{ image, title: `Hero ${l}` }] },
        { blockType: "featuredProducts", title: `Picks ${l}`, products: [b, a] },
      ],
      true,
    );
    const before = (await home()).sections[1];
    expect(before?.type === "featuredProducts" && before.products.map((p) => p.id)).toEqual([b, a]);

    await setStatus(b, "archived");
    const after = (await home()).sections[1];
    expect(after?.type === "featuredProducts" && after.products.map((p) => p.id)).toEqual([a]);

    await setStatus(a, "archived");
    expect((await home()).sections.map((s) => s.type)).toEqual(["hero"]);
  });

  it("F-016: packaging cannot be featured", async () => {
    const box = await product("packaging");
    const message = await refusal(
      saveHome(
        (l) => [{ blockType: "featuredProducts", title: `Picks ${l}`, products: [box] }],
        true,
      ),
    );
    expect(message).toMatch(/inválid/);
  });

  it("D-4: a button follows its target and goes when the target is no longer visible", async () => {
    const target = await product();
    await saveHome(
      (l) => [
        {
          blockType: "hero",
          slides: [
            {
              image,
              title: `Linked ${l}`,
              buttonLabel: `Go ${l}`,
              link: { type: "product", product: target },
            },
          ],
        },
      ],
      true,
    );
    const linked = (await home()).sections[0];
    expect(linked?.type === "hero" && linked.slides[0]?.button).toEqual({
      label: "Go en",
      target: { kind: "product", slug: slugs.get(target) },
    });
    await setStatus(target, "archived");
    const gone = (await home()).sections[0];
    expect(gone?.type === "hero" && gone.slides[0]?.button).toBeNull();
  });

  it("CA-3: the bar shows only while active and inside its dates; switching it on needs 3 languages", async () => {
    const bar = (data: Record<string, unknown>, locale: "es" | "en" | "de" = "es") =>
      payload.updateGlobal({
        slug: "announcement",
        locale,
        overrideAccess: false,
        user,
        data: data,
      });
    await bar({ active: false, text: null }, "en");
    await bar({ text: null }, "de");
    await bar({ text: "Envío gratis" }, "es");
    expect(await refusal(bar({ active: true }))).toContain("falta el texto en inglés, alemán");
    await bar({ text: "Free shipping" }, "en");
    await bar({ text: "Gratisversand" }, "de");

    const hour = 3_600_000;
    await bar({ active: true, startsAt: null, endsAt: new Date(Date.now() + hour).toISOString() });
    expect(await getAnnouncement("de")).toEqual({ text: "Gratisversand", link: null });

    await bar({ endsAt: new Date(Date.now() - 1000).toISOString() });
    expect(await getAnnouncement("de")).toBeNull();

    await bar({ startsAt: new Date(Date.now() + hour).toISOString(), endsAt: null });
    expect(await getAnnouncement("de")).toBeNull();

    expect(
      await refusal(
        bar({
          startsAt: new Date(Date.now() + 2 * hour).toISOString(),
          endsAt: new Date(Date.now() + hour).toISOString(),
        }),
      ),
    ).toContain("posterior a la de inicio");
  });

  it("D-6: the demo fills an empty home page, never the admin's, and its removal empties only its own", async () => {
    const report = { created: [] as string[], updated: [], stock: 0 };
    const demo = (await import("@/domain/demo/catalog")).demoCatalog.home!;
    const media = new Map([
      ["jar-large", image],
      ["candle", image],
      ["bowl", image],
    ]);
    const featured = await product();
    const products = new Map([
      ["lavender-cream", featured],
      ["candle", featured],
    ]);

    // The admin's own page (published above) stays.
    await writeDemoHome(payload, demo, media, products, report);
    expect(report.created).toEqual([]);

    await payload.updateGlobal({
      slug: "home",
      overrideAccess: true,
      data: { blocks: [], _status: "published" } as never,
    });
    await writeDemoHome(payload, demo, media, products, report);
    expect(report.created).toEqual(["home"]);
    draft.isEnabled = false;
    const titles = async (locale: "es" | "de") => {
      const page = await getHome(locale);
      return page.sections[0]?.type === "hero" ? page.sections[0].slides.map((s) => s.title) : [];
    };
    expect(await titles("es")).toEqual(["Demo · Crema de lavanda", "Demo · Velas de soja"]);
    expect(await titles("de")).toEqual(["Demo · Lavendelcreme", "Demo · Sojakerzen"]);

    const removal = { deleted: [] as string[], archived: [], hidden: [] };
    await removeDemoHome(payload, removal);
    expect(removal.deleted).toEqual(["home"]);
    expect((await getHome("es")).sections).toEqual([]);
  });
});
