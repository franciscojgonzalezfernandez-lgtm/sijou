import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { getLegalLinks, getPage, getPageLinks } from "./pages";
import { currentSlug, pageExists } from "./slug-gate";

const draft = vi.hoisted(() => ({ isEnabled: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/headers", () => ({ draftMode: () => Promise.resolve(draft) }));

/** F-050 against a real, migrated Postgres. */
const LOCALES = ["es", "en", "de"] as const;
const tag = `page${Date.now()}${Math.floor(Math.random() * 1e6)}`;
let payload: Payload;
const created: { collection: "pages" | "ingredients"; id: number }[] = [];

const paragraph = (...children: unknown[]) => ({
  root: {
    type: "root",
    format: "",
    indent: 0,
    version: 1,
    direction: "ltr",
    children: [{ type: "paragraph", format: "", indent: 0, version: 1, children }],
  },
});
const text = (value: string) => ({ type: "text", text: value, format: 0, version: 1 });
const linkTo = (relationTo: string, value: number) => ({
  type: "link",
  version: 3,
  format: "",
  indent: 0,
  fields: { linkType: "internal", newTab: false, doc: { relationTo, value } },
  children: [text("enlace")],
});

async function makePage(name: string, data: Record<string, unknown> = {}): Promise<number> {
  const doc = await payload.create({
    collection: "pages",
    locale: "es",
    data: {
      name: `${tag} ${name} es`,
      kind: "text",
      position: 0,
      status: "draft",
      ...data,
    } as never,
  });
  created.push({ collection: "pages", id: doc.id });
  return doc.id;
}

const save = (id: number, locale: "es" | "en" | "de", data: Record<string, unknown>) =>
  payload.update({ collection: "pages", id, locale, data });

async function complete(id: number, name: string, content: unknown = paragraph(text("Hola"))) {
  for (const locale of LOCALES) {
    await save(id, locale, { name: `${tag} ${name} ${locale}`, content });
  }
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  for (const { collection, id } of created.reverse()) {
    await payload.delete({ collection, id });
  }
  await payload.destroy();
});

describe("content pages (F-050)", () => {
  it("CA-1: a refused publication leaves the page as it was, and says what is missing", async () => {
    const id = await makePage("incompleta");
    await expect(save(id, "es", { status: "published", name: "Cambiado" })).rejects.toMatchObject({
      data: {
        errors: [{ path: "status", message: expect.stringContaining("Falta en alemán") as string }],
      },
    });
    const stored = await payload.findByID({ collection: "pages", id, locale: "es" });
    expect(stored).toMatchObject({ status: "draft", name: `${tag} incompleta es` });
  });

  it("CA-1, CA-7: complete in 3 languages it is published, linked and found by slug", async () => {
    const id = await makePage("completa", { showInMenu: true });
    await complete(id, "completa");
    expect(await pageExists("de", `${tag}-completa-de`)).toBe(false);
    await save(id, "es", { status: "published" });

    const page = await getPage("de", `${tag}-completa-de`);
    expect(page).toMatchObject({
      preview: false,
      name: `${tag} completa de`,
      slugs: { es: `${tag}-completa-es`, en: `${tag}-completa-en` },
      seoDescription: "Hola",
    });
    expect((await getPageLinks("en")).find((link) => link.id === id)).toMatchObject({
      slug: `${tag}-completa-en`,
      showInMenu: true,
      showInFooter: true,
    });
    expect(await pageExists("en", `${tag}-completa-en`)).toBe(true);
    // A published page cannot lose a language afterwards either.
    await expect(save(id, "de", { content: null })).rejects.toThrow();
  });

  it("CA-6: a draft is only served in draft mode", async () => {
    const id = await makePage("borrador");
    await complete(id, "borrador");
    expect(await getPage("es", `${tag}-borrador-es`)).toBeNull();
    draft.isEnabled = true;
    try {
      expect(await getPage("es", `${tag}-borrador-es`)).toMatchObject({ preview: true });
    } finally {
      draft.isEnabled = false;
    }
  });

  it("links to what the shop shows and leaves the rest without address", async () => {
    const hidden = await makePage("oculta");
    const shown = await makePage("visible");
    await complete(shown, "visible");
    await save(shown, "es", { status: "published" });
    const id = await makePage("con enlaces");
    await complete(
      id,
      "con enlaces",
      paragraph(text("Mira "), linkTo("pages", hidden), linkTo("pages", shown)),
    );
    await save(id, "es", { status: "published" });
    const page = await getPage("en", `${tag}-con-enlaces-en`);
    expect(page?.hrefs).toEqual({ [`pages:${shown}`]: `/en/pages/${tag}-visible-en` });
  });

  it("F-025 CA-8: an old slug leads to the current one", async () => {
    const id = await makePage("antes");
    await save(id, "es", { slug: `${tag}-despues` });
    expect(await currentSlug("page", "es", `${tag}-antes-es`)).toBe(`${tag}-despues`);
  });

  it("CA-5: the glossary lists the published ingredients by letter", async () => {
    const add = async (name: string, publish: boolean) => {
      const doc = await payload.create({
        collection: "ingredients",
        locale: "es",
        data: {
          name: `${name} ${tag}`,
          inci: " Butyrospermum ",
          properties: "Nutre.",
          status: "draft",
        },
      });
      created.push({ collection: "ingredients", id: doc.id });
      for (const locale of ["en", "de"] as const) {
        await payload.update({
          collection: "ingredients",
          id: doc.id,
          locale,
          data: { name: `${name} ${tag}`, properties: "Nutre." },
        });
      }
      if (publish) {
        await payload.update({
          collection: "ingredients",
          id: doc.id,
          data: { status: "published" },
        });
      }
    };
    await add("Öl", true);
    await add("Oculto", false);
    const id = await makePage("glosario", { kind: "glossary" });
    await complete(id, "glosario", null);
    await save(id, "es", { status: "published" });
    const page = await getPage("de", `${tag}-glosario-de`);
    const mine = page?.glossary
      .map((group) => ({ ...group, entries: group.entries.filter((e) => e.name.includes(tag)) }))
      .filter((group) => group.entries.length > 0);
    expect(mine).toMatchObject([
      { letter: "O", entries: [{ name: `Öl ${tag}`, inci: "Butyrospermum", products: [] }] },
    ]);
    expect(page?.seoDescription).toBeNull();
  });

  it("F-053 CA-4, D-2: a legal page needs a version, and only one of a kind is published", async () => {
    // Its own kind, so the seeded sample pages are not in the way.
    const legal = { kind: "legal", legal: "shipping" };
    const first = await makePage("envios", legal);
    await complete(first, "envios");
    await expect(save(first, "es", { status: "published" })).rejects.toMatchObject({
      data: {
        errors: [{ message: expect.stringContaining("Falta la versión.") as string }],
      },
    });
    await save(first, "es", { legalVersion: "2027-1", legalDate: "2027-01-15T00:00:00.000Z" });
    await save(first, "es", { status: "published" });

    const page = await getPage("en", `${tag}-envios-en`);
    expect(page?.legal).toEqual({ kind: "shipping", version: "2027-1", date: "2027-01-15" });
    const links = await getLegalLinks("de");
    expect(links.filter((link) => link.legal === "shipping").map((link) => link.id)).toEqual([
      first,
    ]);

    const second = await makePage("envios2", {
      ...legal,
      legalVersion: "2027-2",
      legalDate: "2027-02-01T00:00:00.000Z",
    });
    await complete(second, "envios2");
    await expect(save(second, "es", { status: "published" })).rejects.toMatchObject({
      data: {
        errors: [{ message: expect.stringContaining("Ya está publicada") as string }],
      },
    });
  });

  it("a page of questions without text is described by its first answer", async () => {
    const id = await makePage("preguntas", { kind: "faq" });
    let row: string | null | undefined;
    for (const locale of LOCALES) {
      const doc = await save(id, locale, {
        name: `${tag} preguntas ${locale}`,
        content: null,
        questions: [{ id: row, question: "¿Dura?", answer: paragraph(text(`Un año ${locale}.`)) }],
      });
      row = doc.questions?.[0]?.id;
    }
    await save(id, "es", { status: "published" });
    const page = await getPage("en", `${tag}-preguntas-en`);
    expect(page?.seoDescription).toBe("Un año en.");
  });
});
