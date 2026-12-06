import { describe, expect, it } from "vitest";

import {
  addLine,
  type Cart,
  cartCount,
  cartTotals,
  type CatalogEntry,
  EMPTY_CART,
  lineTotal,
  MAX_LINES,
  MAX_QUANTITY,
  merchandise,
  mergeCarts,
  parseCart,
  reconcile,
  removeLine,
  serializeCart,
  setCountry,
  setPackaging,
  setQuantity,
} from "./cart";

const cart = (lines: [number, number, number][], extra: Partial<Cart> = {}): Cart => ({
  ...EMPTY_CART,
  lines: lines.map(([variantId, quantity, seenPrice]) => ({ variantId, quantity, seenPrice })),
  ...extra,
});

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("parseCart / serializeCart", () => {
  it("round-trips a cart, country and packaging", () => {
    const value = cart(
      [
        [1, 2, 2490],
        [7, 1, 0],
      ],
      { country: "CH", packaging: 9 },
    );
    const raw = serializeCart(value);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(parseCart(raw)).toEqual(value);
  });

  it("round-trips bytes outside ASCII", () => {
    // A cookie that someone edited by hand may carry anything: it still parses or empties.
    expect(parseCart(b64({ v: 1, l: [], c: "ÄÖ", p: null }))).toEqual(EMPTY_CART);
  });

  it("treats a missing, broken or other-version cookie as an empty cart", () => {
    expect(parseCart(undefined)).toEqual(EMPTY_CART);
    expect(parseCart(null)).toEqual(EMPTY_CART);
    expect(parseCart("")).toEqual(EMPTY_CART);
    expect(parseCart("%%%")).toEqual(EMPTY_CART);
    expect(parseCart(b64("text"))).toEqual(EMPTY_CART);
    expect(parseCart(b64(null))).toEqual(EMPTY_CART);
    expect(parseCart(b64({ l: [] }))).toEqual(EMPTY_CART);
    expect(parseCart(b64({ v: 2, l: [[1, 1, 100]] }))).toEqual(EMPTY_CART);
  });

  it("drops lines that do not fit, repeated variants and a bad country or packaging", () => {
    const parsed = parseCart(
      b64({
        v: 1,
        l: [
          [1, 2, 100],
          [1, 5, 100],
          "line",
          [0, 1, 100],
          [2, 0, 100],
          [3, MAX_QUANTITY + 1, 100],
          [4, 1.5, 100],
          [5, 1, -1],
          [6, 1, 1.5],
          [8, 3, 250],
        ],
        c: "ch",
        p: -2,
      }),
    );
    expect(parsed).toEqual(
      cart([
        [1, 2, 100],
        [8, 3, 250],
      ]),
    );
    expect(parseCart(b64({ v: 1, l: "x", c: 5, p: "9" }))).toEqual(EMPTY_CART);
  });

  it("keeps at most 50 lines", () => {
    const lines = Array.from({ length: MAX_LINES + 5 }, (_, i) => [i + 1, 1, 100]);
    expect(parseCart(b64({ v: 1, l: lines })).lines).toHaveLength(MAX_LINES);
  });
});

describe("cartCount", () => {
  it("adds the units of every line (F-020 CA-8)", () => {
    expect(cartCount(EMPTY_CART)).toBe(0);
    expect(
      cartCount(
        cart([
          [1, 2, 100],
          [2, 3, 100],
        ]),
      ),
    ).toBe(5);
  });
});

describe("addLine (CA-1, CA-3)", () => {
  it("adds a new line at the current price", () => {
    expect(addLine(EMPTY_CART, 4, 2, 2490, 10)).toEqual({ ok: true, cart: cart([[4, 2, 2490]]) });
  });

  it("adds to an existing line and updates its price seen", () => {
    const start = cart([
      [4, 2, 2490],
      [5, 1, 100],
    ]);
    expect(addLine(start, 4, 3, 1990, 10)).toEqual({
      ok: true,
      cart: cart([
        [4, 5, 1990],
        [5, 1, 100],
      ]),
    });
  });

  it("counts what is already in the cart against the stock", () => {
    expect(addLine(cart([[4, 3, 100]]), 4, 3, 100, 5)).toEqual({
      ok: false,
      reason: "tooMany",
      available: 2,
    });
    expect(addLine(cart([[4, 6, 100]]), 4, 1, 100, 5)).toEqual({
      ok: false,
      reason: "tooMany",
      available: 0,
    });
  });

  it("refuses a sold-out variant", () => {
    expect(addLine(EMPTY_CART, 4, 1, 100, 0)).toEqual({
      ok: false,
      reason: "soldOut",
      available: 0,
    });
  });

  it("never goes over 99 units a line", () => {
    expect(addLine(cart([[4, 98, 100]]), 4, 2, 100, 500)).toEqual({
      ok: false,
      reason: "tooMany",
      available: 1,
    });
  });

  it("refuses a 51st line but still grows an existing one", () => {
    const full = cart(Array.from({ length: MAX_LINES }, (_, i) => [i + 1, 1, 100]));
    expect(addLine(full, 999, 1, 100, 5)).toEqual({ ok: false, reason: "full", available: 0 });
    expect(addLine(full, 1, 1, 100, 5).ok).toBe(true);
  });
});

describe("setQuantity / removeLine (CA-2, CA-3)", () => {
  const start = cart([
    [4, 2, 100],
    [5, 1, 100],
  ]);

  it("sets a quantity within the stock", () => {
    expect(setQuantity(start, 4, 5, 10)).toEqual({
      ok: true,
      cart: cart([
        [4, 5, 100],
        [5, 1, 100],
      ]),
    });
  });

  it("removes the line at 0", () => {
    expect(setQuantity(start, 4, 0, 10)).toEqual({ ok: true, cart: cart([[5, 1, 100]]) });
    expect(removeLine(start, 5)).toEqual(cart([[4, 2, 100]]));
  });

  it("refuses more than the stock or 99, and a sold-out line", () => {
    expect(setQuantity(start, 4, 11, 10)).toEqual({ ok: false, reason: "tooMany", available: 10 });
    expect(setQuantity(start, 4, 100, 500)).toEqual({
      ok: false,
      reason: "tooMany",
      available: MAX_QUANTITY,
    });
    expect(setQuantity(start, 4, 1, -3)).toEqual({ ok: false, reason: "soldOut", available: 0 });
  });

  it("says when the line is not in the cart", () => {
    expect(setQuantity(start, 9, 1, 10)).toEqual({ ok: false, reason: "missing", available: 0 });
  });
});

describe("setCountry / setPackaging", () => {
  it("replace the country and the packaging (CA-4, F-016 CA-2)", () => {
    expect(setCountry(EMPTY_CART, "DE").country).toBe("DE");
    expect(setPackaging(EMPTY_CART, 3).packaging).toBe(3);
    expect(setPackaging(setPackaging(EMPTY_CART, 3), null).packaging).toBeNull();
  });
});

describe("mergeCarts (CA-1, D-2)", () => {
  it("adds quantities by variant, capped at 99, and keeps new lines", () => {
    const account = cart(
      [
        [1, 2, 100],
        [2, 90, 100],
      ],
      { country: "CH", packaging: 7 },
    );
    const guest = cart(
      [
        [1, 3, 120],
        [2, 20, 100],
        [3, 1, 500],
      ],
      { country: "DE", packaging: 8 },
    );
    expect(mergeCarts(account, guest)).toEqual(
      cart(
        [
          [1, 5, 100],
          [2, MAX_QUANTITY, 100],
          [3, 1, 500],
        ],
        { country: "CH", packaging: 7 },
      ),
    );
    // The account's cart is left as it was.
    expect(account.lines[0]?.quantity).toBe(2);
  });

  it("takes the guest's country and packaging when the account has none", () => {
    const merged = mergeCarts(EMPTY_CART, cart([], { country: "AT", packaging: 4 }));
    expect(merged).toMatchObject({ country: "AT", packaging: 4 });
  });

  it("keeps at most 50 lines", () => {
    const account = cart(Array.from({ length: MAX_LINES }, (_, i) => [i + 1, 1, 100]));
    const merged = mergeCarts(account, cart([[999, 1, 100]]));
    expect(merged.lines).toHaveLength(MAX_LINES);
  });
});

describe("reconcile (CA-3, CA-6, edge case)", () => {
  const entry = (available: number, price = 1000, original = price): CatalogEntry => ({
    sellable: true,
    available,
    price,
    original,
  });

  it("leaves a line in stock at the same price as it is", () => {
    const start = cart([[1, 2, 1000]], { country: "CH", packaging: 4 });
    const result = reconcile(start, new Map([[1, entry(10)]]));
    expect(result.changed).toBe(false);
    expect(result.cart).toEqual(start);
    expect(result.lines).toEqual([
      {
        variantId: 1,
        status: "ok",
        quantity: 2,
        requested: 2,
        limit: 10,
        price: 1000,
        original: 1000,
        previousPrice: null,
      },
    ]);
  });

  it("clamps a line to the stock left", () => {
    const result = reconcile(cart([[1, 5, 1000]]), new Map([[1, entry(3)]]));
    expect(result.lines[0]).toMatchObject({
      status: "clamped",
      quantity: 3,
      requested: 5,
      limit: 3,
    });
    expect(result.cart.lines[0]?.quantity).toBe(3);
    expect(result.changed).toBe(true);
  });

  it("marks a sold-out line and keeps it in the cookie", () => {
    const result = reconcile(cart([[1, 2, 1000]]), new Map([[1, entry(0)]]));
    expect(result.lines[0]).toMatchObject({ status: "soldOut", quantity: 2 });
    expect(result.cart.lines).toEqual([{ variantId: 1, quantity: 2, seenPrice: 1000 }]);
    expect(result.changed).toBe(false);
  });

  it("marks unpublished, deactivated or deleted variants unavailable", () => {
    const start = cart([
      [1, 2, 1000],
      [2, 1, 500],
    ]);
    const result = reconcile(
      start,
      new Map([[1, { sellable: false, available: 5, price: 1000, original: 1000 }]]),
    );
    expect(result.lines.map((line) => [line.status, line.price])).toEqual([
      ["unavailable", 0],
      ["unavailable", 0],
    ]);
    expect(result.cart).toEqual(start);
    expect(result.changed).toBe(false);
  });

  it("says the price changed and stores the new one", () => {
    const result = reconcile(cart([[1, 1, 1200]]), new Map([[1, entry(5, 900, 1000)]]));
    expect(result.lines[0]).toMatchObject({ price: 900, original: 1000, previousPrice: 1200 });
    expect(result.cart.lines[0]?.seenPrice).toBe(900);
    expect(result.changed).toBe(true);
  });
});

describe("totals (CA-4, CA-5)", () => {
  const lines = reconcile(
    cart([
      [1, 2, 900],
      [2, 1, 500],
      [3, 4, 100],
      [4, 1, 700],
    ]),
    new Map<number, CatalogEntry>([
      [1, { sellable: true, available: 10, price: 900, original: 1000 }],
      [2, { sellable: true, available: 10, price: 500, original: 500 }],
      [3, { sellable: true, available: 0, price: 100, original: 100 }],
    ]),
  ).lines;

  it("counts lines in stock with their promotion; sold-out and unavailable ones do not", () => {
    expect(lines.map(lineTotal)).toEqual([1800, 500, 0, 0]);
    expect(merchandise(lines)).toEqual({ subtotal: 2500, discounts: 200 });
  });

  it("adds packaging and shipping to the total", () => {
    const goods = merchandise(lines);
    expect(cartTotals(goods, 350, 850)).toEqual({
      subtotal: 2500,
      discounts: 200,
      packaging: 350,
      shipping: 850,
      total: 3500,
    });
    expect(cartTotals(goods, 0, 0).total).toBe(2300);
    expect(cartTotals(goods, 0, null)).toMatchObject({ shipping: null, total: 2300 });
  });

  it("is zero for an empty cart", () => {
    expect(cartTotals(merchandise([]), 0, null).total).toBe(0);
  });
});
