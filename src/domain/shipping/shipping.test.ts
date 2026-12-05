import { describe, expect, it } from "vitest";

import {
  quoteShipping,
  type RawShipping,
  resolveCountry,
  resolveShippingRules,
  shippableCountries,
  shippingRulesErrors,
  zoneOf,
} from "./shipping";

const raw: RawShipping = {
  zones: [
    { name: "Suiza", countries: ["CH", "LI"], rate: 8.5 },
    { name: "Europa", countries: ["DE", "AT", "FR"], rate: 19, freeShippingThreshold: 150 },
    { name: "Gratis", countries: ["MC"], rate: 0 },
  ],
  freeShippingThreshold: 80,
  blockedCountries: ["FR"],
};
const rules = resolveShippingRules(raw);

describe("resolveShippingRules", () => {
  it("CA-2, CA-3: amounts in Rappen, codes normalized", () => {
    expect(rules.zones[1]).toEqual({
      name: "Europa",
      countries: ["DE", "AT", "FR"],
      rate: 1900,
      threshold: 15000,
    });
    expect(rules.zones[0]?.threshold).toBeNull();
    expect(rules.threshold).toBe(8000);
    expect([...rules.blocked]).toEqual(["FR"]);
  });

  it("never fails on broken data", () => {
    const broken = resolveShippingRules({
      zones: [
        { name: null, countries: ["ch", "xx", null, "CH"], rate: 5 },
        { name: "Sin tarifa", countries: ["DE"], rate: null },
        { name: "Repetido", countries: ["CH", "AT"], rate: 9, freeShippingThreshold: -1 },
      ],
      freeShippingThreshold: 1.234,
      blockedCountries: ["CH", "IT", "nope"],
    });
    expect(broken.zones).toEqual([
      { name: "", countries: ["CH"], rate: 500, threshold: null },
      { name: "Repetido", countries: ["AT"], rate: 900, threshold: null },
    ]);
    expect(broken.threshold).toBeNull();
    // CA-7: Switzerland is never blocked, even by bad data.
    expect([...broken.blocked]).toEqual(["IT"]);
  });

  it("nothing saved yet: no zones, no country", () => {
    for (const empty of [null, undefined, {}, { zones: null, blockedCountries: null }]) {
      const resolved = resolveShippingRules(empty);
      expect(resolved.zones).toEqual([]);
      expect(resolved.threshold).toBeNull();
      expect(shippableCountries(resolved)).toEqual([]);
    }
  });
});

describe("zones and countries", () => {
  it("CA-2: a country's zone", () => {
    expect(zoneOf("LI", rules)?.name).toBe("Suiza");
    expect(zoneOf("AT", rules)?.name).toBe("Europa");
  });

  it("CA-4, D-7: blocked or without a zone means no shipping", () => {
    expect(zoneOf("FR", rules)).toBeNull();
    expect(zoneOf("US", rules)).toBeNull();
    expect(shippableCountries(rules)).toEqual(["CH", "LI", "DE", "AT", "MC"]);
  });
});

describe("quoteShipping", () => {
  it("CA-2: the zone's flat rate below the threshold, and what is left", () => {
    expect(quoteShipping("CH", 5000, rules)).toEqual({
      kind: "quote",
      zone: "Suiza",
      rate: 850,
      charged: 850,
      threshold: 8000,
      remaining: 3000,
    });
  });

  it("CA-3, D-3: free from the threshold on, exact amount included", () => {
    expect(quoteShipping("CH", 7999, rules)).toMatchObject({ charged: 850, remaining: 1 });
    expect(quoteShipping("CH", 8000, rules)).toMatchObject({ charged: 0, remaining: null });
    expect(quoteShipping("CH", 12000, rules)).toMatchObject({ charged: 0, remaining: null });
  });

  it("CA-3, D-4: a zone's own threshold replaces the general one", () => {
    expect(quoteShipping("DE", 10000, rules)).toMatchObject({
      charged: 1900,
      threshold: 15000,
      remaining: 5000,
    });
    expect(quoteShipping("DE", 15000, rules)).toMatchObject({ charged: 0 });
  });

  it("CA-3: without any threshold, shipping is never free", () => {
    const noFree = resolveShippingRules({ zones: [{ name: "Suiza", countries: ["CH"], rate: 7 }] });
    expect(quoteShipping("CH", 1_000_000, noFree)).toMatchObject({
      charged: 700,
      threshold: null,
      remaining: null,
    });
  });

  it("CA-2: a zone with rate 0 always ships free", () => {
    expect(quoteShipping("MC", 100, rules)).toMatchObject({ rate: 0, charged: 0, remaining: null });
  });

  it("CA-4: blocked or without a zone cannot be quoted", () => {
    expect(quoteShipping("FR", 5000, rules)).toEqual({ kind: "unavailable" });
    expect(quoteShipping("US", 5000, rules)).toEqual({ kind: "unavailable" });
  });

  it("CA-5, CA-6: paid by the shop, the customer pays nothing and the cost is kept", () => {
    expect(quoteShipping("DE", 1000, rules, { paidBy: "store" })).toMatchObject({
      rate: 1900,
      charged: 0,
      remaining: null,
    });
    expect(quoteShipping("DE", 1000, rules, { paidBy: "customer" })).toMatchObject({
      charged: 1900,
    });
  });
});

describe("resolveCountry", () => {
  it("no country chosen yet", () => {
    for (const chosen of [null, undefined, ""]) {
      expect(resolveCountry(chosen, rules)).toEqual({ kind: "none" });
    }
  });

  it("CA-4: a country with shipping is kept, normalized", () => {
    expect(resolveCountry("de", rules)).toEqual({ kind: "ok", country: "DE" });
  });

  it("edge case: a country blocked later, without a zone, or invalid asks for another", () => {
    expect(resolveCountry("FR", rules)).toEqual({ kind: "removed" });
    expect(resolveCountry("US", rules)).toEqual({ kind: "removed" });
    expect(resolveCountry("XX", rules)).toEqual({ kind: "removed" });
    expect(resolveCountry(41, rules)).toEqual({ kind: "removed" });
  });
});

describe("shippingRulesErrors", () => {
  it("valid rules save", () => {
    expect(shippingRulesErrors(raw)).toEqual([]);
  });

  it("CA-2: a country belongs to one zone at most", () => {
    expect(
      shippingRulesErrors({
        zones: [
          { name: "Suiza", countries: ["CH"], rate: 8 },
          { name: "UE", countries: ["DE", "DE"], rate: 15 },
          { name: "Europa", countries: ["de"], rate: 19 },
        ],
      }),
    ).toEqual([{ path: "zones", message: "Alemania está en dos zonas: UE y Europa." }]);
  });

  it("CA-7: Switzerland must be in a zone and can never be blocked", () => {
    expect(
      shippingRulesErrors({
        zones: [{ name: "UE", countries: ["DE"], rate: 15 }],
        blockedCountries: ["ch"],
      }),
    ).toEqual([
      { path: "zones", message: "Suiza tiene que estar en una zona: es necesaria para TWINT." },
      { path: "blockedCountries", message: "Suiza no se puede bloquear: es necesaria para TWINT." },
    ]);
    expect(shippingRulesErrors(null)).toEqual([
      { path: "zones", message: "Suiza tiene que estar en una zona: es necesaria para TWINT." },
    ]);
  });

  it("CA-2: names, countries and rates are checked", () => {
    expect(
      shippingRulesErrors({
        zones: [
          { name: "Suiza", countries: ["CH", "XX"], rate: 8 },
          { name: " suiza ", countries: [null, " "], rate: -1 },
          { name: null, countries: null, rate: 1.234 },
        ],
        blockedCountries: ["DE", "nope", "", null],
      }),
    ).toEqual([
      { path: "zones", message: "«XX» no es un código de país." },
      { path: "zones", message: "Hay dos zonas «suiza»." },
      { path: "zones", message: "La zona «suiza» no tiene países." },
      {
        path: "zones",
        message: "La tarifa de «suiza» tiene que ser un importe en CHF, 0 o mayor.",
      },
      { path: "zones", message: "La zona «Zona 3» no tiene países." },
      {
        path: "zones",
        message: "La tarifa de «Zona 3» tiene que ser un importe en CHF, 0 o mayor.",
      },
      { path: "blockedCountries", message: "«nope» no es un código de país." },
    ]);
  });
});
