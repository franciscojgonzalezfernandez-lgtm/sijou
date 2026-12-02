import { describe, expect, it } from "vitest";

import {
  componentErrors,
  isPack,
  isPackaging,
  isSellableComponent,
  mergeComponents,
  packStock,
  packUnits,
  packTakes,
} from "./packs";

describe("pack components (F-015 CA-2, edge cases)", () => {
  it("edge case: the same variant twice becomes one line with the sum", () => {
    expect(
      mergeComponents([
        { variant: 5, quantity: 1 },
        { variant: 3, quantity: 2 },
        { variant: 5, quantity: 2 },
      ]),
    ).toEqual([
      { variant: 5, quantity: 3 },
      { variant: 3, quantity: 2 },
    ]);
  });

  it("CA-2: units count only valid quantities (publishing needs 2)", () => {
    expect(packUnits([{ variant: 1, quantity: 1 }])).toBe(1);
    expect(packUnits([])).toBe(0);
    expect(
      packUnits([
        { variant: 1, quantity: 2 },
        { variant: 2, quantity: 0 },
        { variant: 3, quantity: 1.5 },
      ]),
    ).toBe(2);
    expect(componentErrors([{ variant: 1, quantity: 1 }], new Set())).toEqual([]);
  });

  it("CA-2: a pack cannot contain another pack", () => {
    expect(
      componentErrors(
        [
          { variant: 1, quantity: 1 },
          { variant: 9, quantity: 1 },
        ],
        new Set([9]),
      ),
    ).toEqual(["Un pack no puede contener otro pack."]);
  });

  it("CA-2: quantities are whole numbers, 1 or more", () => {
    expect(
      componentErrors(
        [
          { variant: 1, quantity: 0 },
          { variant: 2, quantity: 1.5 },
          { variant: 3, quantity: -4 },
        ],
        new Set(),
      ),
    ).toEqual(["Cada componente necesita una cantidad entera, 1 o más."]);
  });

  it("CA-7: only kind `pack` is a pack", () => {
    expect(isPack("pack")).toBe(true);
    expect(isPack("standard")).toBe(false);
    expect(isPack(null)).toBe(false);
    expect(isPack(undefined)).toBe(false);
  });
});

describe("pack stock (F-015 CA-3, CA-6)", () => {
  it("CA-6, D-3: switched-off variants and archived products block; hidden and draft do not", () => {
    expect(isSellableComponent(true, "published")).toBe(true);
    expect(isSellableComponent(true, "hidden")).toBe(true);
    expect(isSellableComponent(true, "draft")).toBe(true);
    expect(isSellableComponent(null, "published")).toBe(true);
    expect(isSellableComponent(false, "published")).toBe(false);
    expect(isSellableComponent(true, "archived")).toBe(false);
  });

  it("CA-3: the smallest of stock ÷ quantity, rounded down", () => {
    expect(
      packStock([
        { quantity: 2, available: 7, sellable: true },
        { quantity: 1, available: 5, sellable: true },
        { quantity: 3, available: 12, sellable: true },
      ]),
    ).toBe(3);
  });

  it("CA-3: one component short leaves the pack sold out", () => {
    expect(
      packStock([
        { quantity: 2, available: 1, sellable: true },
        { quantity: 1, available: 50, sellable: true },
      ]),
    ).toBe(0);
    expect(packStock([{ quantity: 1, available: -3, sellable: true }])).toBe(0);
  });

  it("CA-6: a component that cannot be sold leaves the pack unavailable", () => {
    expect(
      packStock([
        { quantity: 1, available: 10, sellable: true },
        { quantity: 1, available: 10, sellable: false },
      ]),
    ).toBe(0);
  });

  it("no components, or a broken quantity, is no stock", () => {
    expect(packStock([])).toBe(0);
    expect(packStock([{ quantity: 0, available: 10, sellable: true }])).toBe(0);
  });
});

describe("selling a pack (F-015 CA-4, D-4)", () => {
  it("CA-4: multiplies by the packs sold, merged and ordered by variant id", () => {
    expect(
      packTakes(
        [
          { variant: 8, quantity: 1 },
          { variant: 2, quantity: 2 },
          { variant: 8, quantity: 1 },
        ],
        3,
      ),
    ).toEqual([
      { variant: 2, quantity: 6 },
      { variant: 8, quantity: 6 },
    ]);
  });

  it("refuses a quantity that is not a positive integer", () => {
    expect(() => packTakes([{ variant: 1, quantity: 2 }], 0)).toThrow(RangeError);
    expect(() => packTakes([{ variant: 1, quantity: 2 }], 1.5)).toThrow(RangeError);
  });
});

describe("packaging inside packs (F-016)", () => {
  it("a pack cannot contain a packaging option", () => {
    expect(componentErrors([{ variant: 7, quantity: 1 }], new Set(), new Set([7]))).toEqual([
      "Un pack solo puede contener productos.",
    ]);
  });

  it("tells packaging apart from packs and products", () => {
    expect([isPackaging("packaging"), isPackaging("pack"), isPackaging(null)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
