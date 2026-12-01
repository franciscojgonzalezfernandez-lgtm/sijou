import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DEMO_CODE, demoCatalog } from "@/domain/demo/catalog";
import config from "@/payload.config";

import { DEMO_ADJUSTMENT, removeDemo, seedDemo } from "./demo";
import { adjustLot, lotsOf } from "./stock";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

/** F-008 against a real, migrated Postgres, through Payload's Local API like the build step. */
const url = process.env.DATABASE_URL;
let payload: Payload;
let realProduct: number;

const demoProduct = async (key: string) =>
  (
    await payload.find({
      collection: "products",
      where: { demoKey: { equals: key } },
      locale: "es",
      depth: 0,
      limit: 1,
    })
  ).docs[0]!;

const demoVariant = async (key: string) =>
  (
    await payload.find({
      collection: "variants",
      where: { demoKey: { equals: key } },
      depth: 0,
      limit: 1,
    })
  ).docs[0]!;

const available = async (variantKey: string) =>
  (await lotsOf(payload, (await demoVariant(variantKey)).id)).reduce(
    (sum, lot) => sum + lot.quantityAvailable,
    0,
  );

/** Movements of demo variants only: other integration files write stock at the same time. */
const movements = async () =>
  (
    await payload.count({
      collection: "stock-movements",
      where: { variantSku: { like: DEMO_CODE } },
    })
  ).totalDocs;

describe.runIf(url)("demo data in Postgres (F-008)", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
    // CA-9: a real product whose name looks like demo data.
    realProduct = (
      await payload.create({
        collection: "products",
        locale: "es",
        data: { name: "Demo · Hecho a mano", status: "draft", restockType: "limited" },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    await payload.delete({ collection: "products", id: realProduct });
    await payload.destroy();
  });

  it("CA-1, CA-3…CA-8, CA-11: loads the catalogue, with stock through lots and no users", async () => {
    const users = (await payload.count({ collection: "users" })).totalDocs;
    await seedDemo(payload, demoCatalog);

    const statuses = await Promise.all(
      demoCatalog.products.map(async (p) => [p.status, (await demoProduct(p.key)).status]),
    );
    for (const [wanted, stored] of statuses) expect(stored).toBe(wanted);
    expect(await available("lip-balm/default")).toBe(3);
    expect(await available("limited-soap/default")).toBe(0);
    expect(await available("lavender-cream/50-ml")).toBe(25);
    expect(await available("candle/cedro-gris")).toBe(8);
    expect(await available("candle/lavanda-blanco")).toBe(0);
    expect((await payload.count({ collection: "users" })).totalDocs).toBe(users);
  }, 120_000);

  it("CA-2: a second run changes nothing", async () => {
    const before = await movements();
    expect(await seedDemo(payload, demoCatalog)).toEqual({ created: [], updated: [], stock: 0 });
    expect(await movements()).toBe(before);
  }, 120_000);

  it("CA-2, D-b, CA-8: puts back edited texts, status and stock, with a movement", async () => {
    const product = await demoProduct("lip-balm");
    await payload.update({
      collection: "products",
      id: product.id,
      locale: "en",
      data: { name: "Changed by hand", status: "hidden" },
    });
    const [lot] = await lotsOf(payload, (await demoVariant("lip-balm/default")).id);
    await adjustLot(payload, null, { lotId: lot!.id, delta: -2, reason: "breakage" });
    const before = await movements();

    const report = await seedDemo(payload, demoCatalog);

    expect(report.updated).toEqual(["product lip-balm", "product lip-balm status"]);
    expect(report.stock).toBe(1);
    const restored = await payload.findByID({
      collection: "products",
      id: product.id,
      locale: "en",
      depth: 0,
    });
    expect(restored.name).toBe("Demo · Lip balm");
    expect(restored.status).toBe("published");
    expect(await available("lip-balm/default")).toBe(3);
    expect(await movements()).toBe(before + 1);
    const { docs } = await payload.find({
      collection: "stock-movements",
      sort: "-createdAt",
      limit: 1,
    });
    expect(docs[0]?.comment).toBe(DEMO_ADJUSTMENT);
  }, 120_000);

  it("D-6: a photo drawn by an older version is replaced in place on the next run", async () => {
    const { docs } = await payload.find({
      collection: "media",
      where: { demoKey: { equals: "jar" } },
      depth: 0,
      limit: 1,
    });
    const photo = docs[0]!;
    // Pretend the stored file came from an earlier drawing.
    await payload.db.updateOne({
      collection: "media",
      id: photo.id,
      data: { filename: "demo-jar.webp" },
    });

    const report = await seedDemo(payload, demoCatalog);

    expect(report.created).toEqual([]);
    expect(report.updated).toEqual(["media jar"]);
    const replaced = await payload.findByID({ collection: "media", id: photo.id, depth: 0 });
    expect(replaced.filename).toMatch(/^demo-jar-[0-9a-f]{8}/);
    expect(await seedDemo(payload, demoCatalog)).toEqual({ created: [], updated: [], stock: 0 });
  }, 120_000);

  it("CA-10, D-5: removal empties lots, archives what has history and deletes the rest", async () => {
    const before = await movements();
    const report = await removeDemo(payload);

    // Products with stock history stay, archived; the others go.
    expect((await demoProduct("lip-balm")).status).toBe("archived");
    expect(report.deleted).toContain("product draft-mask");
    expect(report.deleted).toContain("collection favourites");
    expect(await available("lavender-cream/50-ml")).toBe(0);
    expect(await movements()).toBeGreaterThan(before);
    const published = await payload.count({
      collection: "products",
      where: { and: [{ demoKey: { exists: true } }, { status: { equals: "published" } }] },
    });
    expect(published.totalDocs).toBe(0);
    const visible = await payload.count({
      collection: "categories",
      where: { and: [{ demoKey: { exists: true } }, { status: { equals: "published" } }] },
    });
    expect(visible.totalDocs).toBe(0);
  }, 120_000);

  it("CA-9: never touches real data", async () => {
    const real = await payload.findByID({ collection: "products", id: realProduct, depth: 0 });
    expect(real.status).toBe("draft");
    expect(real.name).toBe("Demo · Hecho a mano");
  });

  it("CA-1: switching back on restores the whole catalogue", async () => {
    await seedDemo(payload, demoCatalog);
    expect((await demoProduct("draft-mask")).status).toBe("draft");
    expect((await demoProduct("lip-balm")).status).toBe("published");
    expect(await available("lavender-cream/50-ml")).toBe(25);
  }, 120_000);
});
