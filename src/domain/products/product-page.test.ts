import { describe, expect, it } from "vitest";

import {
  buttonState,
  maxUnits,
  checkQuantity,
  defaultVariant,
  type PageOption,
  type PageVariant,
  photosShown,
  soldOutValues,
  sortByOptions,
  valueKey,
  variantBySku,
  variantFor,
} from "./product-page";

const options: PageOption[] = [
  {
    attribute: "size",
    values: [
      { code: "50ml", label: "50 ml" },
      { code: "100ml", label: "100 ml" },
    ],
  },
  {
    attribute: "scent",
    values: [
      { code: "lavanda", label: "Lavanda" },
      { code: "rosa", label: "Rosa" },
    ],
  },
];

const v = (id: number, size: string, scent: string, available: number): PageVariant => ({
  id,
  sku: `SKU-${id}`,
  values: { size, scent },
  available,
});

// Created out of order on purpose.
const variants = [
  v(4, "100ml", "rosa", 2),
  v(1, "50ml", "lavanda", 0),
  v(2, "50ml", "rosa", 9),
  v(3, "100ml", "lavanda", 1),
];

describe("sortByOptions", () => {
  it("orders variants as the options list their values", () => {
    expect(sortByOptions(variants, options).map((x) => x.id)).toEqual([1, 2, 3, 4]);
  });

  it("puts unknown values last and ties by id", () => {
    const odd = { ...v(9, "200ml", "rosa", 1) };
    const twin = { ...v(8, "50ml", "lavanda", 1) };
    expect(sortByOptions([odd, ...variants, twin], options).map((x) => x.id)).toEqual([
      1, 8, 2, 3, 4, 9,
    ]);
  });

  it("keeps id order for products without options", () => {
    expect(
      sortByOptions(
        [
          { ...v(2, "", "", 1), values: {} },
          { ...v(1, "", "", 1), values: {} },
        ],
        [],
      ).map((x) => x.id),
    ).toEqual([1, 2]);
  });
});

describe("defaultVariant (D-6)", () => {
  const sorted = sortByOptions(variants, options);

  it("opens on the first variant with stock", () => {
    expect(defaultVariant(sorted)?.id).toBe(2);
  });

  it("falls back to the first one when all are sold out", () => {
    expect(defaultVariant(sorted.map((x) => ({ ...x, available: 0 })))?.id).toBe(1);
  });

  it("has none without variants", () => {
    expect(defaultVariant([])).toBeNull();
  });
});

describe("variantBySku (?v=)", () => {
  const fallback = variants[0] as PageVariant;

  it("finds the variant of a known SKU", () => {
    expect(variantBySku(variants, "SKU-3", fallback)?.id).toBe(3);
  });

  it("falls back when the SKU is unknown, empty or missing", () => {
    expect(variantBySku(variants, "NOPE", fallback)).toBe(fallback);
    expect(variantBySku(variants, "", fallback)).toBe(fallback);
    expect(variantBySku(variants, null, null)).toBeNull();
  });
});

describe("variantFor", () => {
  const sorted = sortByOptions(variants, options);

  it("finds the exact combination", () => {
    expect(variantFor(sorted, { size: "100ml", scent: "rosa" })?.id).toBe(4);
  });

  it("keeps the changed value when the combination does not exist", () => {
    const partial = sorted.filter((x) => x.id !== 4);
    expect(variantFor(partial, { size: "100ml", scent: "rosa" }, "size")?.id).toBe(3);
    expect(variantFor(partial, { size: "100ml", scent: "rosa" })).toBeNull();
    expect(variantFor(partial, { size: "200ml", scent: "rosa" }, "size")).toBeNull();
  });

  it("finds the single variant of a product without options", () => {
    expect(variantFor([{ ...v(7, "", "", 1), values: {} }], {})?.id).toBe(7);
  });
});

describe("soldOutValues", () => {
  it("marks the values that lead to a variant without stock, keeping the other choices", () => {
    // 50 ml + Lavanda (id 1) is the only variant without stock.
    expect([...soldOutValues(variants, options, { size: "50ml", scent: "rosa" })]).toEqual([
      valueKey("scent", "lavanda"),
    ]);
    expect([...soldOutValues(variants, options, { size: "100ml", scent: "lavanda" })]).toEqual([
      valueKey("size", "50ml"),
    ]);
    expect([...soldOutValues(variants, options, { size: "100ml", scent: "rosa" })]).toEqual([]);
  });

  it("does not mark combinations that do not exist", () => {
    const partial = variants.filter((x) => x.id !== 1);
    expect([...soldOutValues(partial, options, { size: "50ml", scent: "rosa" })]).toEqual([]);
  });
});

describe("buttonState (CA-5)", () => {
  it("adds to the cart with stock", () => {
    expect(buttonState(3, "limited")).toBe("add");
  });

  it("is sold out for a limited edition and coming back for a replenishable product", () => {
    expect(buttonState(0, "limited")).toBe("soldOut");
    expect(buttonState(0, "replenishable")).toBe("comingBack");
    expect(buttonState(0, "replenishable", null)).toBe("comingBack");
  });

  it("F-060 CA-2: reserves only without stock", () => {
    expect(buttonState(0, "replenishable", "2027-04-01")).toBe("reserve");
    expect(buttonState(1, "replenishable", "2027-04-01")).toBe("add");
  });

  it("F-060 CA-3: a reservation has the cart's limit, a sale its stock", () => {
    expect(maxUnits({ available: 3, reserveUntil: null })).toBe(3);
    expect(maxUnits({ available: 0, reserveUntil: "2027-04-01" })).toBe(99);
    expect(maxUnits({ available: 0 })).toBe(1);
  });
});

describe("photosShown (CA-7)", () => {
  it("shows the variant's own photos and those of the whole product", () => {
    expect(photosShown([[], [1], [2], [1, 2]], 1)).toEqual([true, true, false, true]);
  });

  it("shows every photo for a variant without photos of its own", () => {
    expect(photosShown([[], [2]], 3)).toEqual([true, true]);
    expect(photosShown([], 3)).toEqual([]);
  });
});

describe("checkQuantity", () => {
  it("accepts whole quantities up to the stock", () => {
    expect(checkQuantity("2", 3)).toEqual({ ok: true, quantity: 2 });
    expect(checkQuantity(" 3 ", 3)).toEqual({ ok: true, quantity: 3 });
  });

  it("refuses invalid quantities, sold-out variants and more than the stock", () => {
    expect(checkQuantity("0", 3)).toEqual({ ok: false, reason: "invalid", available: 3 });
    expect(checkQuantity("1.5", 3)).toMatchObject({ reason: "invalid" });
    expect(checkQuantity(null, 3)).toMatchObject({ reason: "invalid" });
    expect(checkQuantity("1", 0)).toMatchObject({ reason: "soldOut" });
    expect(checkQuantity("4", 3)).toEqual({ ok: false, reason: "tooMany", available: 3 });
  });
});
