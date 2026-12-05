import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { demoCatalog } from "@/domain/demo/catalog";
import config from "@/payload.config";

import { DEMO_SHIPPING_KEY, removeDemoShipping, writeDemoShipping } from "./demo";
import { quoteFor, readShippingRules, shippingCountries } from "./shipping";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-031 against a real, migrated Postgres, through the Local API. */
const url = process.env.DATABASE_URL;
const admin = { id: 1, email: "admin@example.test", collection: "users" };
let payload: Payload;
let original: Record<string, unknown>;

type Rules = Record<string, unknown>;

/** Saves the rules as an admin from the panel would (hooks, validation, audit). */
function save(data: Rules) {
  return payload.updateGlobal({
    slug: "shipping",
    data: data,
    depth: 0,
    overrideAccess: true,
    user: admin,
  });
}

/** The message of a rejected save (Payload puts the reason in each error's label too). */
async function rejection(data: Rules): Promise<string> {
  try {
    await save(data);
  } catch (error) {
    const errors = (error as { data?: { errors?: { message: string }[] } }).data?.errors ?? [];
    return errors.map((e) => e.message).join(" | ") || String(error);
  }
  return "saved";
}

const valid: Rules = {
  zones: [
    { name: "Suiza", countries: ["CH", "LI"], rate: 8.5 },
    { name: "Europa", countries: ["DE", "AT"], rate: 19, freeShippingThreshold: 150 },
  ],
  freeShippingThreshold: 80,
  blockedCountries: [],
};

describe.skipIf(!url)("shipping rules (F-031)", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
    original = (await payload.findGlobal({ slug: "shipping", depth: 0 })) as unknown as Rules;
  });

  afterAll(async () => {
    // A single row shared with the demo: put back what was there.
    const { id: _id, createdAt: _c, updatedAt: _u, globalType: _g, ...rest } = original;
    await payload.db.updateGlobal({ slug: "shipping", data: rest });
  });

  it("CA-2, CA-7: refuses a country in two zones, a missing or blocked Switzerland", async () => {
    expect(
      await rejection({
        ...valid,
        zones: [...(valid.zones as Rules[]), { name: "UE", countries: ["DE"], rate: 15 }],
      }),
    ).toContain("Alemania está en dos zonas: Europa y UE.");
    expect(await rejection({ ...valid, blockedCountries: ["CH"] })).toContain(
      "Suiza no se puede bloquear",
    );
    expect(
      await rejection({ ...valid, zones: [{ name: "Europa", countries: ["DE"], rate: 19 }] }),
    ).toContain("Suiza tiene que estar en una zona");
  });

  it("CA-1, CA-2, CA-3, CA-4, D-5: what the cart offers and charges follows the saved rules", async () => {
    await save(valid);

    const countries = await shippingCountries("de");
    expect(countries.map((c) => c.code)).toEqual(["CH", "DE", "LI", "AT"]);
    expect(countries[0]).toEqual({ code: "CH", name: "Schweiz" });

    expect(await quoteFor("CH", 5000)).toMatchObject({ charged: 850, remaining: 3000 });
    expect(await quoteFor("CH", 8000)).toMatchObject({ charged: 0 });
    expect(await quoteFor("AT", 10000)).toMatchObject({ charged: 1900, threshold: 15000 });
    expect(await quoteFor("FR", 5000)).toEqual({ kind: "unavailable" });

    // D-7: blocking a country takes it out at once, its zone stays.
    await save({ ...valid, blockedCountries: ["AT"] });
    expect((await shippingCountries("es")).map((c) => c.code)).toEqual(["CH", "DE", "LI"]);
    expect(await quoteFor("AT", 10000)).toEqual({ kind: "unavailable" });
    const rules = await readShippingRules(payload);
    expect(rules.zones[1]?.countries).toEqual(["DE", "AT"]);
  });

  it("F-018 CA-3: a save is audited as «Envíos»", async () => {
    await save({ ...valid, freeShippingThreshold: 90 });
    const { docs } = await payload.find({
      collection: "audit-log",
      where: { entity: { equals: "shipping" } },
      sort: "-at",
      limit: 1,
      overrideAccess: true,
    });
    expect(docs[0]?.entityLabel).toBe("Envíos");
  });

  it("D-6: the demo never overwrites the client's rules and removes only its own", async () => {
    const report = { created: [] as string[], updated: [] as string[] };
    const removal = { deleted: [] as string[], archived: [] as string[], hidden: [] as string[] };

    // The client's own rules (saved from the panel): left alone both ways.
    await save(valid);
    await writeDemoShipping(payload, demoCatalog.shipping!, report as never);
    await removeDemoShipping(payload, removal);
    expect(report.created).toEqual([]);
    expect(removal.deleted).toEqual([]);
    expect((await readShippingRules(payload)).zones[0]?.name).toBe("Suiza");

    // A fresh database: no zones yet, so the demo rules go in.
    await payload.db.updateGlobal({ slug: "shipping", data: { zones: [], demoKey: null } });
    await writeDemoShipping(payload, demoCatalog.shipping!, report as never);
    expect(report.created).toEqual(["shipping"]);
    const demo = (await payload.findGlobal({ slug: "shipping", depth: 0 })) as unknown as Rules;
    expect(demo.demoKey).toBe(DEMO_SHIPPING_KEY);
    expect((await quoteFor("CH", 1000)).kind).toBe("quote");

    // A rerun leaves it; removal puts back a fresh database's rules.
    await writeDemoShipping(payload, demoCatalog.shipping!, report as never);
    expect(report.created).toEqual(["shipping"]);
    await removeDemoShipping(payload, removal);
    expect(removal.deleted).toEqual(["shipping"]);
    expect(await shippingCountries("es")).toEqual([]);

    // Saving from the panel makes demo values the client's own.
    await writeDemoShipping(payload, demoCatalog.shipping!, report as never);
    await save(valid);
    const own = (await payload.findGlobal({ slug: "shipping", depth: 0 })) as unknown as Rules;
    expect(own.demoKey).toBeNull();
  });
});
