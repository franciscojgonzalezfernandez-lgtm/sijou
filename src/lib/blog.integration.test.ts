import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { getBlogIndex, getBlogList, getPost } from "./blog";
import { postExists, topicExists } from "./slug-gate";

const draft = vi.hoisted(() => ({ isEnabled: false }));
const life = vi.hoisted(() => [] as unknown[]);
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  cacheTag: vi.fn(),
  cacheLife: (value: unknown) => life.push(value),
}));
vi.mock("next/headers", () => ({ draftMode: () => Promise.resolve(draft) }));
vi.mock("next/server", () => ({ after: vi.fn() }));

/** F-051 against a real, migrated Postgres. */
const LOCALES = ["es", "en", "de"] as const;
const tag = `blog${Date.now()}${Math.floor(Math.random() * 1e6)}`;
let payload: Payload;
let image = 0;
const created: { collection: "posts" | "post-topics"; id: number }[] = [];

const richText = (text: string) => ({
  root: {
    type: "root",
    format: "",
    indent: 0,
    version: 1,
    direction: "ltr" as const,
    children: [
      {
        type: "paragraph",
        format: "",
        indent: 0,
        version: 1,
        children: [{ type: "text", text, format: 0, version: 1 }],
      },
    ],
  },
});

async function makeTopic(name: string): Promise<number> {
  const doc = await payload.create({
    collection: "post-topics",
    locale: "es",
    data: { name: `${tag} ${name} es`, status: "draft", position: 0 },
  });
  created.push({ collection: "post-topics", id: doc.id });
  for (const locale of LOCALES) {
    await payload.update({
      collection: "post-topics",
      id: doc.id,
      locale,
      data: { name: `${tag} ${name} ${locale}` },
    });
  }
  await payload.update({ collection: "post-topics", id: doc.id, data: { status: "published" } });
  return doc.id;
}

async function makePost(name: string, data: Record<string, unknown> = {}): Promise<number> {
  const doc = await payload.create({
    collection: "posts",
    locale: "es",
    data: { name: `${tag} ${name} es`, status: "draft", image },
  });
  created.push({ collection: "posts", id: doc.id });
  for (const locale of LOCALES) {
    await payload.update({
      collection: "posts",
      id: doc.id,
      locale,
      data: {
        name: `${tag} ${name} ${locale}`,
        excerpt: "Extracto.",
        content: richText("Unas palabras sobre la lavanda.") as never,
      },
    });
  }
  await payload.update({ collection: "posts", id: doc.id, data: { status: "published", ...data } });
  return doc.id;
}

beforeAll(async () => {
  payload = await getPayload({ config });
  const media = await payload.find({
    collection: "media",
    where: { alt: { exists: true } },
    limit: 1,
    depth: 0,
  });
  image = media.docs[0]?.id ?? 0;
});

afterAll(async () => {
  for (const { collection, id } of created.reverse()) {
    await payload.delete({ collection, id });
  }
  await payload.destroy();
});

describe("blog (F-051)", () => {
  it("CA-2: refuses to publish without every language and the image", async () => {
    const doc = await payload.create({
      collection: "posts",
      locale: "es",
      data: { name: `${tag} incompleto`, status: "draft" },
    });
    created.push({ collection: "posts", id: doc.id });
    await expect(
      payload.update({ collection: "posts", id: doc.id, data: { status: "published" } }),
    ).rejects.toMatchObject({
      data: {
        errors: [{ message: expect.stringContaining("Falta la imagen destacada.") as string }],
      },
    });
  });

  it("refuses slugs that are routes of the blog", async () => {
    await expect(
      payload.create({
        collection: "posts",
        locale: "es",
        data: { name: `${tag} reservado`, slug: "tema", status: "draft" },
      }),
    ).rejects.toThrow();
  });

  it("CA-1, CA-4: lists published articles, newest first, by topic", async () => {
    const topic = await makeTopic("rituales");
    const older = await makePost("viejo", { publishedAt: "2026-01-01T08:00:00Z", topics: [topic] });
    const newer = await makePost("nuevo", { publishedAt: "2026-02-01T08:00:00Z" });
    expect(await topicExists("en", `${tag}-rituales-en`)).toBe(true);

    const all = await getBlogList("en", null, 1);
    const mine = all?.posts.filter((post) => post.name.startsWith(tag)).map((post) => post.id);
    expect(mine).toEqual([newer, older]);
    const byTopic = await getBlogList("de", `${tag}-rituales-de`, 1);
    expect(byTopic?.topic).toMatchObject({ name: `${tag} rituales de` });
    expect(byTopic?.posts.map((post) => post.id)).toEqual([older]);
    expect(await getBlogList("de", "no-such-topic", 1)).toBeNull();

    const post = await getPost("es", `${tag}-viejo-es`);
    expect(post).toMatchObject({
      author: "Sijôu",
      minutes: 1,
      slugs: { en: `${tag}-viejo-en`, de: `${tag}-viejo-de` },
      topics: [{ id: topic, slug: `${tag}-rituales-es` }],
      seoDescription: "Extracto.",
    });
  });

  it("CA-3: a scheduled article stays hidden until its time, and the cache knows when", async () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    await makePost("programado", { publishedAt: at });
    expect(await postExists("es", `${tag}-programado-es`)).toBe(false);
    expect(await getPost("es", `${tag}-programado-es`)).toBeNull();
    expect((await getBlogIndex("es")).posts).not.toContainEqual({ slug: `${tag}-programado-es` });
    // The answer is cached for an hour at most: until the article is due.
    expect(life.at(-1)).toMatchObject({ revalidate: expect.any(Number) as number });
    expect((life.at(-1) as { revalidate: number }).revalidate).toBeLessThanOrEqual(3600);

    draft.isEnabled = true;
    try {
      expect(await getPost("es", `${tag}-programado-es`)).toMatchObject({ preview: true });
    } finally {
      draft.isEnabled = false;
    }
  });

  it("dates an article published without a date", async () => {
    const id = await makePost("sin-fecha");
    const stored = await payload.findByID({ collection: "posts", id, depth: 0 });
    expect(stored.publishedAt).toEqual(expect.any(String));
  });
});
