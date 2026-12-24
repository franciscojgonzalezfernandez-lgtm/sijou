import { describe, expect, it } from "vitest";

import {
  addLine,
  type Cart,
  cartCount,
  cartTotals,
  type CatalogEntry,
  EMPTY_CART,
  isLine,
  lineKey,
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
  cartKind,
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
        offer: false,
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

describe("F-014 D-10, D-11: lines of «Ofertas»", () => {
  const offerLine = (variantId: number, quantity: number, seenPrice: number) => ({
    variantId,
    quantity,
    seenPrice,
    offer: true,
  });
  const entry = (available: number, price: number, original = price): CatalogEntry => ({
    sellable: true,
    available,
    price,
    original,
  });

  it("keeps a variant twice, once of each pool, through the cookie", () => {
    const normal = cart([[3, 2, 1000]]);
    const both: Cart = { ...normal, lines: [...normal.lines, offerLine(3, 1, 700)] };
    expect(parseCart(serializeCart(both))).toEqual(both);
  });

  it("reads a line without a fourth value as normal and any other value as normal too", () => {
    const parsed = parseCart(
      b64({
        v: 1,
        l: [
          [1, 1, 100],
          [2, 1, 100, 0],
          [3, 1, 100, 1],
          [3, 2, 100, 1],
        ],
      }),
    );
    expect(parsed.lines).toEqual([
      { variantId: 1, quantity: 1, seenPrice: 100 },
      { variantId: 2, quantity: 1, seenPrice: 100 },
      offerLine(3, 1, 100),
    ]);
  });

  it("names each line by variant and pool", () => {
    expect(lineKey({ variantId: 4 })).toBe("4");
    expect(lineKey({ variantId: 4, offer: true })).toBe("4-offer");
    expect(isLine(offerLine(4, 1, 1), 4, "offer")).toBe(true);
    expect(isLine(offerLine(4, 1, 1), 4)).toBe(false);
  });

  it("adds, changes and removes the offer line apart from the normal one", () => {
    const added = addLine(cart([[5, 2, 1000]]), 5, 1, 700, 3, "offer");
    expect(added).toEqual({
      ok: true,
      cart: {
        ...cart([[5, 2, 1000]]),
        lines: [...cart([[5, 2, 1000]]).lines, offerLine(5, 1, 700)],
      },
    });
    if (!added.ok) return;
    const grown = addLine(added.cart, 5, 2, 700, 3, "offer");
    expect(grown.ok && grown.cart.lines).toEqual([
      { variantId: 5, quantity: 2, seenPrice: 1000 },
      offerLine(5, 3, 700),
    ]);
    // The offer's own units: two more do not fit in a pool of three.
    expect(addLine(grown.ok ? grown.cart : EMPTY_CART, 5, 1, 700, 3, "offer")).toEqual({
      ok: false,
      reason: "tooMany",
      available: 0,
    });
    const changed = setQuantity(added.cart, 5, 2, 3, "offer");
    expect(changed.ok && changed.cart.lines).toEqual([
      { variantId: 5, quantity: 2, seenPrice: 1000 },
      offerLine(5, 2, 700),
    ]);
    expect(setQuantity(cart([[5, 2, 1000]]), 5, 1, 3, "offer")).toEqual({
      ok: false,
      reason: "missing",
      available: 0,
    });
    expect(removeLine(added.cart, 5, "offer").lines).toEqual([
      { variantId: 5, quantity: 2, seenPrice: 1000 },
    ]);
    const emptied = setQuantity(added.cart, 5, 0, 3, "offer");
    expect(emptied.ok && emptied.cart.lines).toEqual([
      { variantId: 5, quantity: 2, seenPrice: 1000 },
    ]);
  });

  it("merges carts by variant and pool", () => {
    const account: Cart = { ...EMPTY_CART, lines: [offerLine(6, 1, 500)] };
    const guest: Cart = {
      ...EMPTY_CART,
      lines: [{ variantId: 6, quantity: 2, seenPrice: 900 }, offerLine(6, 2, 500)],
    };
    expect(mergeCarts(account, guest).lines).toEqual([
      offerLine(6, 3, 500),
      { variantId: 6, quantity: 2, seenPrice: 900 },
    ]);
  });

  it("prices and limits an offer line from the offer pool, and a line without it is unavailable", () => {
    const start: Cart = {
      ...EMPTY_CART,
      lines: [
        { variantId: 7, quantity: 1, seenPrice: 1000 },
        offerLine(7, 4, 700),
        offerLine(8, 1, 1),
      ],
    };
    const result = reconcile(
      start,
      new Map([
        [7, entry(10, 1000)],
        [8, entry(10, 1000)],
      ]),
      new Map([[7, entry(2, 650, 1000)]]),
    );
    expect(
      result.lines.map((line) => [line.offer, line.status, line.quantity, line.price]),
    ).toEqual([
      [false, "ok", 1, 1000],
      [true, "clamped", 2, 650],
      [true, "unavailable", 1, 0],
    ]);
    expect(result.lines[1]?.previousPrice).toBe(700);
    expect(result.cart.lines).toEqual([
      { variantId: 7, quantity: 1, seenPrice: 1000 },
      offerLine(7, 2, 650),
      offerLine(8, 1, 1),
    ]);
    // The saving shows as a discount, as a promotion's does.
    expect(merchandise(result.lines)).toEqual({ subtotal: 3000, discounts: 700 });
    // Without an offers map every offer line is unavailable.
    expect(reconcile(start, new Map([[7, entry(10, 1000)]])).lines[1]?.status).toBe("unavailable");
  });
});

describe("reservations in the cart (F-060 D-2)", () => {
  const reserve = (quantity: number, seenPrice = 1000) => ({
    variantId: 5,
    quantity,
    seenPrice,
    reserve: true,
  });
  const entry = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({
    sellable: true,
    available: 0,
    price: 1000,
    original: 1000,
    reserveUntil: "2027-04-01",
    ...over,
  });
  const read = (lines: Cart["lines"], over: Partial<CatalogEntry> = {}) =>
    reconcile({ ...EMPTY_CART, lines }, new Map([[5, entry(over)]]));

  it("keeps its pool in the cookie, apart from the normal line and the offer", () => {
    const lines = [
      { variantId: 5, quantity: 1, seenPrice: 1000 },
      { variantId: 5, quantity: 1, seenPrice: 700, offer: true },
      reserve(3),
    ];
    const saved = { ...EMPTY_CART, lines };
    expect(parseCart(serializeCart(saved))).toEqual(saved);
    expect(lines.map(lineKey)).toEqual(["5", "5-offer", "5-reserve"]);
  });

  it("CA-3: has no limit but the technical one", () => {
    const added = addLine(EMPTY_CART, 5, 60, 1000, MAX_QUANTITY, "reserve");
    expect(added).toEqual({ ok: true, cart: { ...EMPTY_CART, lines: [reserve(60)] } });
    expect(read([reserve(99)]).lines[0]).toMatchObject({
      status: "ok",
      quantity: 99,
      limit: 99,
      reserve: true,
      reservedUntil: "2027-04-01",
    });
  });

  it("does not count once it cannot be reserved", () => {
    for (const reserveUntil of [null, undefined]) {
      const [line] = read([reserve(2)], { reserveUntil }).lines;
      expect(line).toMatchObject({ status: "soldOut", limit: 0, reserve: true });
      expect(line).not.toHaveProperty("reservedUntil");
    }
    expect(read([reserve(2)], { sellable: false }).lines[0]).toMatchObject({
      status: "unavailable",
      reserve: true,
    });
  });

  it("is unavailable when its variant is gone", () => {
    const back = reconcile({ ...EMPTY_CART, lines: [reserve(1)] }, new Map());
    expect(back.lines[0]).toMatchObject({ status: "unavailable", reserve: true });
  });

  it("becomes a normal line when there is stock again, within that stock", () => {
    const back = read([reserve(4)], { available: 3, reserveUntil: null });
    expect(back.changed).toBe(true);
    expect(back.lines).toHaveLength(1);
    expect(back.lines[0]).toMatchObject({ status: "clamped", quantity: 3, restocked: true });
    expect(back.lines[0]).not.toHaveProperty("reserve");
    expect(back.cart.lines).toEqual([{ variantId: 5, quantity: 3, seenPrice: 1000 }]);
  });

  it("joins the normal line the cart already has, in either order", () => {
    const own = { variantId: 5, quantity: 1, seenPrice: 1000 };
    for (const lines of [
      [own, reserve(2)],
      [reserve(2), own],
    ]) {
      const back = read(lines, { available: 9, reserveUntil: null });
      expect(back.cart.lines).toEqual([{ ...own, quantity: 3 }]);
      expect(back.lines[0]).toMatchObject({ status: "ok", restocked: true });
    }
  });

  it("CA-6: says which orders the cart becomes, from the lines that count", () => {
    const [normal] = read([{ variantId: 5, quantity: 1, seenPrice: 1000 }], { available: 1 }).lines;
    const [waiting] = read([reserve(1)]).lines;
    const [gone] = read([reserve(1)], { reserveUntil: null }).lines;
    expect(cartKind([normal!])).toBe("sale");
    expect(cartKind([waiting!])).toBe("reservation");
    expect(cartKind([normal!, waiting!])).toBe("mixed");
    expect(cartKind([normal!, gone!])).toBe("sale");
    expect(cartKind([])).toBe("sale");
  });
});
