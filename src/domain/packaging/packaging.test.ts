import { describe, expect, it } from "vitest";

import { packagingAmount, resolvePackaging, sortPackaging, totalWithPackaging } from "./packaging";

const bag = { variantId: 1, price: 0, name: "Bolsa" };
const box = { variantId: 2, price: 6.9, name: "Caja" };
const offered = [bag, box];

describe("resolvePackaging", () => {
  it("CA-2: no packaging by default", () => {
    expect(resolvePackaging(offered, null)).toEqual({ kind: "none" });
    expect(resolvePackaging(offered, undefined)).toEqual({ kind: "none" });
  });

  it("CA-6: one option for the whole order", () => {
    expect(resolvePackaging(offered, 2)).toEqual({ kind: "chosen", option: box });
  });

  it("edge case: an option switched off or sold out is removed", () => {
    expect(resolvePackaging([bag], 2)).toEqual({ kind: "removed" });
    expect(resolvePackaging([], 1)).toEqual({ kind: "removed" });
  });
});

describe("packaging amount and total", () => {
  it("CA-3: adds the packaging price in Rappen", () => {
    expect(packagingAmount({ kind: "chosen", option: box })).toBe(690);
    expect(totalWithPackaging(4590, { kind: "chosen", option: box })).toBe(5280);
  });

  it("CA-1: a free option adds nothing", () => {
    expect(totalWithPackaging(4590, { kind: "chosen", option: bag })).toBe(4590);
  });

  it("CA-2: no packaging, or a removed one, adds nothing", () => {
    expect(totalWithPackaging(4590, { kind: "none" })).toBe(4590);
    expect(packagingAmount({ kind: "removed" })).toBe(0);
  });

  it("CA-3: no floating-point drift", () => {
    expect(
      totalWithPackaging(10, { kind: "chosen", option: { variantId: 3, price: 0.1 + 0.2 } }),
    ).toBe(40);
  });
});

describe("sortPackaging", () => {
  it("D-4: cheapest first, then by name", () => {
    const basket = { variantId: 4, price: 6.9, name: "Cesta" };
    expect(sortPackaging([basket, box, bag], "es").map((o) => o.variantId)).toEqual([1, 2, 4]);
  });
});
