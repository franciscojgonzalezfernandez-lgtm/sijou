import { adminSession } from "./admin-session";
import {
  api,
  createProduct,
  createTaxonomy,
  texts,
  uploadPhoto,
  useToken,
} from "./catalog-helpers";
import { expect, expectAccessible, test, visit } from "./fixtures";

const email = process.env.SEED_ADMIN_EMAIL ?? "";
const password = process.env.SEED_ADMIN_PASSWORD ?? "";
// Production has no test admin (F-002 CA-7): previews and local only.
const hasTestAdmin = process.env.DEPLOY_ENV !== "Production" && Boolean(email && password);
const cronSecret = process.env.CRON_SECRET ?? "";

function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test.describe("F-014 stock automations: public endpoint", () => {
  test("D-5: the daily stock route refuses calls without the schedule's secret", async ({
    page,
  }) => {
    expect((await page.request.get("/api/stock/daily")).status()).toBe(401);
    const wrong = await page.request.get("/api/stock/daily", {
      headers: { Authorization: "Bearer not-the-secret-at-all" },
    });
    expect(wrong.status()).toBe(401);
  });
});

test.describe("F-014 «Ofertas»", () => {
  test.skip(!hasTestAdmin, "needs the seeded test admin (previews and local only)");

  test("CA-1, CA-2, CA-3, CA-8: a lot near its expiry sells in «Ofertas», not in the catalogue", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const tag = `${testInfo.project.name}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const t = texts(
      { es: "Crema de caléndula", en: "Calendula cream", de: "Ringelblumencreme" },
      tag,
    );
    const media = await uploadPhoto(page.request, `Foto ${tag}`);
    const category = await createTaxonomy(
      page.request,
      "categories",
      texts({ es: "Ofertas", en: "Offers", de: "Angebote" }, tag),
    );
    const cream = await createProduct(page.request, t, [category], media, [
      { price: 10, netQuantity: 50, netUnit: "ml" },
    ]);
    // D-1: the product's own discount.
    await api(page.request, "patch", `/api/products/${cream.id}?locale=es`, { offerDiscount: 40 });

    // D-6: entered within the offer window, the lot goes straight to «Ofertas».
    const expiresAt = day(5);
    const entered = await api<{ onOffer: boolean }>(page.request, "post", "/api/lots/receive", {
      variant: cream.variants[0],
      code: `OF-${tag}`,
      quantity: 3,
      expiresAt,
    });
    expect(entered.onOffer).toBe(true);

    // CA-2: the offer price, the normal price struck through and the expiry date.
    const offer = page
      .getByRole("list", { name: "Productos en oferta" })
      .getByRole("listitem")
      .filter({
        has: page.getByRole("link", { name: t.name.es, exact: true }),
      });
    await expect(async () => {
      await visit(page, "/es/ofertas");
      await expect(offer).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(offer).toContainText("6,00 CHF");
    await expect(offer).toContainText("10,00 CHF");
    await expect(offer).toContainText("Caduca el");
    await expect(offer).toContainText("Unidades en oferta: 3");
    await expectAccessible(page);

    // CA-3, CA-8: the normal catalogue does not count the offer units.
    await visit(page, `/es/productos/${t.slug.es}`);
    await expect(page.locator("#product").getByText("Agotado").first()).toBeVisible();

    // Phase 2, D-10…D-14: bought from «Ofertas», at the offer price, marked in the cart.
    await visit(page, "/es/ofertas");
    await offer.getByRole("button", { name: `Añadir al carrito: ${t.name.es}` }).click();
    await expect(page).toHaveURL(/\/es\/carrito$/);
    const line = page.locator("[data-offer-line]").filter({
      has: page.getByRole("heading", { name: t.name.es }),
    });
    await expect(line).toBeVisible();
    await expect(line).toContainText("Oferta · caduca el");
    await expect(line).toContainText("6,00 CHF");
    await expect(line).toContainText("10,00 CHF");
    await expectAccessible(page);
    await line.getByRole("button", { name: "Eliminar" }).click();
    await expect(line).toHaveCount(0);
  });

  test("CA-4, CA-5, CA-7: the daily pass retires an expired lot once and queues the digest", async ({
    page,
  }, testInfo) => {
    test.skip(!cronSecret, "needs CRON_SECRET (local runs)");
    test.setTimeout(180_000);
    useToken(await adminSession(page));
    const tag = `${testInfo.project.name}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const t = texts({ es: "Jabón caducado", en: "Expired soap", de: "Abgelaufene Seife" }, tag);
    const media = await uploadPhoto(page.request, `Foto ${tag}`);
    const category = await createTaxonomy(
      page.request,
      "categories",
      texts({ es: "Caducados", en: "Expired", de: "Abgelaufen" }, tag),
    );
    const soap = await createProduct(page.request, t, [category], media, [{ price: 8 }]);
    const { lot } = await api<{ lot: { id: number } }>(page.request, "post", "/api/lots/receive", {
      variant: soap.variants[0],
      code: `EX-${tag}`,
      quantity: 2,
      expiresAt: day(-2),
    });

    const run = () =>
      page.request.get("/api/stock/daily", { headers: { Authorization: `Bearer ${cronSecret}` } });
    expect((await run()).status()).toBe(200);
    expect((await run()).status()).toBe(200);

    const after = await api<{ quantityAvailable: number }>(
      page.request,
      "get",
      `/api/lots/${lot.id}?depth=0`,
    );
    expect(after.quantityAvailable).toBe(0);
    const { docs: moves } = await api<{ docs: { reason: string }[] }>(
      page.request,
      "get",
      `/api/stock-movements?where[lotId][equals]=${lot.id}&where[reason][equals]=expiry&depth=0`,
    );
    expect(moves).toHaveLength(1);
    const { docs: digests } = await api<{ docs: unknown[] }>(
      page.request,
      "get",
      `/api/emails?depth=0&where[template][equals]=stock-digest&where[createdAt][greater_than_equal]=${day(0)}T00:00:00.000Z`,
    );
    expect(digests.length).toBeGreaterThan(0);
  });
});
