import type { APIRequestContext } from "@playwright/test";

import { seedBlog, seedProduct } from "../scripts/seed-data";

import { adminSession } from "./admin-session";
import {
  api,
  call,
  expectInStore,
  expectNotFound,
  type Locale,
  richText,
  slugOf,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";

const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

test.describe("F-051 blog: the sample article", () => {
  // The sample article exists only where the seed runs (previews and CI), never in production.
  test.skip(process.env.DEPLOY_ENV === "Production", "needs the seeded sample article");
  test("CA-4, CA-5, CA-6: index, topic and article with its product and structured data", async ({
    page,
  }) => {
    const post = seedBlog.post;
    await visit(page, "/en/blog");
    await expect(page.getByRole("heading", { level: 1, name: "Blog" })).toBeVisible();
    await page
      .getByRole("navigation", { name: "Topics" })
      .getByRole("link", { name: "How to use" })
      .click();
    await expect(page).toHaveURL(/\/en\/blog\/topic\/how-to-use$/);
    await page.getByRole("link", { name: post.name.en }).click();
    await expect(page).toHaveURL(new RegExp(`/en/blog/${post.slug.en}$`));

    const article = page.getByRole("article");
    await expect(article.getByRole("heading", { level: 1, name: post.name.en })).toBeVisible();
    await expect(article.getByText("1 minute read")).toBeVisible();
    await expect(article.getByRole("time")).toHaveAttribute("datetime", /^2026-12-01/);
    const related = page.getByRole("list", { name: "Products in this article" });
    await expect(related.getByRole("link", { name: seedProduct.name.en })).toBeVisible();
    await expectAccessible(page);

    const data = await page.locator('script[type="application/ld+json"]').allTextContents();
    const types = data.map((json) => (JSON.parse(json) as { "@type"?: string })["@type"]);
    expect(types).toEqual(expect.arrayContaining(["Article", "BreadcrumbList"]));
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "article");
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(4);
  });

  test("the menu leads to the blog once there is an article", async ({ page }) => {
    await visit(page, "/es");
    await expect(
      page.getByRole("banner").getByRole("link", { name: "Blog", includeHidden: true }).first(),
    ).toHaveAttribute("href", "/es/blog");
  });
});

test.describe("F-051 blog: scheduling", () => {
  test.skip(!hasTestAdmin, "needs the test admin");

  const created: { collection: string; id: number }[] = [];
  test.afterEach(async ({ request }) => {
    for (const { collection, id } of created.splice(0).reverse()) {
      await call(request, "delete", `/api/${collection}/${id}`);
    }
  });

  async function schedule(request: APIRequestContext, name: (l: Locale) => string, at: Date) {
    const image = await uploadPhoto(request, `Lavanda ${name("es")}`);
    created.push({ collection: "media", id: image });
    const { doc } = await api<{ doc: { id: number } }>(request, "post", "/api/posts?locale=es", {
      status: "draft",
      name: name("es"),
      image,
    });
    created.push({ collection: "posts", id: doc.id });
    for (const locale of ["es", "en", "de"] as const) {
      await api(request, "patch", `/api/posts/${doc.id}?locale=${locale}`, {
        name: name(locale),
        excerpt: "Extracto.",
        content: richText("Unas palabras."),
      });
    }
    await api(request, "patch", `/api/posts/${doc.id}?locale=es`, {
      status: "published",
      publishedAt: at.toISOString(),
    });
    return doc.id;
  }

  test("CA-3: a scheduled article appears on its own at its time", async ({
    page,
    request,
  }, info) => {
    // It waits 20 seconds for the article: the default 30 leave no room on a slow runner.
    test.setTimeout(90_000);
    useToken(await adminSession(page));
    const tag = `${info.project.name.replace(/[^a-z]/g, "")}${Date.now()}`;
    const name = (locale: Locale) => `Programado ${tag} ${locale}`;
    const at = new Date(Date.now() + 20_000);
    await schedule(request, name, at);

    // Seconds before the article is due, the blog still answers (`visit` fails on a 500).
    await visit(page, "/es/blog");
    await expect(page.getByRole("link", { name: name("es") })).toHaveCount(0);
    await expectNotFound(page, `/es/blog/${slugOf(name("es"))}`);
    await page.waitForFunction((due) => Date.now() > due, at.getTime(), { timeout: 30_000 });
    await expectInStore(page, `/es/blog/${slugOf(name("es"))}`, async () => {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name("es"), {
        timeout: 2_000,
      });
    });
    await expectInStore(page, "/es/blog", async () => {
      await expect(page.getByRole("link", { name: name("es") })).toBeVisible({ timeout: 2_000 });
    });
  });
});
