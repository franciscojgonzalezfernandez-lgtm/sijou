import type { APIRequestContext } from "@playwright/test";

import { adminSession } from "./admin-session";
import {
  api,
  call,
  expectInStore,
  expectNotFound,
  LOCALES,
  type Locale,
  richText,
  slugOf,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";

const hasTestAdmin =
  process.env.DEPLOY_ENV !== "Production" &&
  Boolean(process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD);

const SEGMENT: Record<Locale, string> = { es: "paginas", en: "pages", de: "seiten" };
const urlOf = (locale: Locale, name: string) => `/${locale}/${SEGMENT[locale]}/${slugOf(name)}`;

/** A document saved in the three languages, still a draft. */
async function createDraft(
  request: APIRequestContext,
  collection: "pages" | "ingredients",
  data: (locale: Locale) => Record<string, unknown>,
): Promise<number> {
  const { doc } = await api<{ doc: { id: number } }>(
    request,
    "post",
    `/api/${collection}?locale=es`,
    { status: "draft", ...data("es") },
  );
  for (const locale of ["en", "de"] as const) {
    await api(request, "patch", `/api/${collection}/${doc.id}?locale=${locale}`, data(locale));
  }
  return doc.id;
}

const publish = (request: APIRequestContext, collection: "pages" | "ingredients", id: number) =>
  api(request, "patch", `/api/${collection}/${id}?locale=es`, { status: "published" });

test.describe("F-050 content pages", () => {
  test.skip(!hasTestAdmin, "needs the test admin");

  const created: { collection: "pages" | "ingredients"; id: number }[] = [];
  let tag = "";

  test.beforeEach(async ({ page }, info) => {
    tag = `${info.project.name.replace(/[^a-z]/g, "")}${Date.now()}`;
    useToken(await adminSession(page));
  });

  test.afterEach(async ({ request }) => {
    for (const { collection, id } of created.splice(0)) {
      await call(request, "delete", `/api/${collection}/${id}`);
    }
  });

  test("HU-1, CA-1, CA-2, CA-6, CA-7: write, preview, publish, find it in the footer and menu", async ({
    page,
    request,
    browserName,
    baseURL,
  }) => {
    // Three languages, each polled until the shop shows the change.
    test.slow();
    const name = (locale: Locale) => `Nosotros ${tag} ${locale}`;
    const { doc } = await api<{ doc: { id: number } }>(request, "post", "/api/pages?locale=es", {
      status: "draft",
      name: name("es"),
      content: richText("Hecho a mano."),
      showInMenu: true,
    });
    created.push({ collection: "pages", id: doc.id });

    await test.step("CA-1: the panel says what is missing, and refuses to publish", async () => {
      await visit(page, `/admin/collections/pages/${doc.id}?locale=es`, {
        ready: (p) => p.getByRole("textbox", { name: /^Título \*/, disabled: false }),
      });
      await expect(page.getByText("Falta en alemán: título, slug, contenido.")).toBeVisible();
      const refused = await call(request, "patch", `/api/pages/${doc.id}?locale=es`, {
        status: "published",
      });
      expect(refused.status()).toBe(400);
    });

    for (const locale of ["en", "de"] as const) {
      await api(request, "patch", `/api/pages/${doc.id}?locale=${locale}`, {
        name: name(locale),
        content: richText("Hecho a mano."),
      });
    }

    await test.step("CA-6: only a signed-in admin previews the draft", async () => {
      await expectNotFound(page, urlOf("es", name("es")));
      // Next marks the draft-mode cookie Secure outside `next dev`; WebKit drops Secure cookies
      // on plain http, so the preview is only checked where it can be (as on the home page).
      if (browserName === "webkit" && baseURL?.startsWith("http:")) return;
      await visit(page, `/api/page-preview?id=${doc.id}&locale=es`);
      await expect(page).toHaveURL(new RegExp(`${slugOf(name("es"))}$`));
      await expect(page.getByRole("heading", { level: 1, name: name("es") })).toBeVisible();
      await page.locator("[data-preview=on]").getByRole("button").click();
      await expect(page.locator("[data-preview=on]")).toHaveCount(0);
      await expectNotFound(page, urlOf("es", name("es")));
    });

    await publish(request, "pages", doc.id);
    for (const locale of LOCALES) {
      // The menu and footer lists refresh in the background after a save: reload until both
      // the page and its footer link are there.
      await expectInStore(page, urlOf(locale, name(locale)), async () => {
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(name(locale), {
          timeout: 2_000,
        });
        // CA-7: marked as the current page in the footer.
        await expect(
          page.getByRole("contentinfo").getByRole("link", { name: name(locale) }),
        ).toHaveAttribute("aria-current", "page", { timeout: 2_000 });
      });
      await expect(page).toHaveTitle(/ · Sijôu$/);
      await expect(page.locator('link[rel="alternate"]')).toHaveCount(4);
    }
    // CA-7: and in the menu (also refreshed in the background).
    await expectInStore(page, urlOf("de", name("de")), async () => {
      await expect(
        page
          .getByRole("banner")
          .getByRole("link", { name: name("de"), includeHidden: true })
          .first(),
      ).toHaveAttribute("href", urlOf("de", name("de")), { timeout: 2_000 });
    });
  });

  test("HU-2, CA-4: questions fold out with the keyboard and carry FAQPage", async ({
    page,
    request,
  }) => {
    const name = (locale: Locale) => `Preguntas ${tag} ${locale}`;
    const { doc } = await api<{ doc: { id: number; questions: { id: string }[] } }>(
      request,
      "post",
      "/api/pages?locale=es",
      {
        status: "draft",
        kind: "faq",
        name: name("es"),
        questions: [
          { question: "¿Es vegano? es", answer: richText("Sí, todo. es") },
          { question: "¿Caduca? es", answer: richText("A los 12 meses. es") },
        ],
      },
    );
    created.push({ collection: "pages", id: doc.id });
    for (const locale of ["en", "de"] as const) {
      await api(request, "patch", `/api/pages/${doc.id}?locale=${locale}`, {
        name: name(locale),
        questions: [
          {
            id: doc.questions[0]?.id,
            question: `¿Es vegano? ${locale}`,
            answer: richText(`Sí, todo. ${locale}`),
          },
          {
            id: doc.questions[1]?.id,
            question: `¿Caduca? ${locale}`,
            answer: richText(`A los 12 meses. ${locale}`),
          },
        ],
      });
    }
    await publish(request, "pages", doc.id);

    await expectInStore(page, urlOf("en", name("en")), async () => {
      await expect(page.getByText("¿Es vegano? en")).toBeVisible({ timeout: 2_000 });
    });
    const answer = page.getByText("Sí, todo. en", { exact: true });
    await expect(answer).toBeHidden();
    await page.locator("summary", { hasText: "¿Es vegano? en" }).focus();
    await page.keyboard.press("Enter");
    await expect(answer).toBeVisible();
    await expectAccessible(page);

    const data = await page.locator('script[type="application/ld+json"]').allTextContents();
    const faq = data
      .map((json) => JSON.parse(json) as { "@type"?: string; mainEntity?: { name: string }[] })
      .find((thing) => thing["@type"] === "FAQPage");
    expect(faq?.mainEntity?.map((question) => question.name)).toEqual([
      "¿Es vegano? en",
      "¿Caduca? en",
    ]);
  });

  test("HU-2, CA-5: the glossary jumps to a letter", async ({ page, request }) => {
    const glossary = (locale: Locale) => `Glosario ${tag} ${locale}`;
    const ingredient = (locale: Locale) => `Zinc ${tag} ${locale}`;
    const entry = await createDraft(request, "ingredients", (locale) => ({
      name: ingredient(locale),
      inci: "Zinc Oxide",
      properties: "Calma la piel.",
    }));
    created.push({ collection: "ingredients", id: entry });
    await publish(request, "ingredients", entry);
    const id = await createDraft(request, "pages", (locale) => ({
      kind: "glossary",
      name: glossary(locale),
    }));
    created.push({ collection: "pages", id });
    await publish(request, "pages", id);

    await expectInStore(page, urlOf("es", glossary("es")), async () => {
      await expect(page.getByRole("heading", { level: 3, name: ingredient("es") })).toBeVisible({
        timeout: 2_000,
      });
    });
    await page
      .getByRole("navigation", { name: "Índice por letra" })
      .getByRole("link", { name: "Z", exact: true })
      .click();
    await expect(page).toHaveURL(/#letter-z$/);
    await expect(page.getByRole("heading", { level: 2, name: "Z", exact: true })).toBeInViewport();
  });
});
