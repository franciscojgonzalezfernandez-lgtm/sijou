import { describe, expect, it } from "vitest";

import { EMPTY_CART, MAX_LINES, type Cart, type CatalogEntry } from "@/domain/cart/cart";

import {
  anonymizeOrder,
  confirmsDeletion,
  EXPORT_VERSION,
  exportDocument,
  repeatLines,
  wishStatus,
} from "./account";

const entry = (available: number, sellable = true, price = 2490): CatalogEntry => ({
  sellable,
  available,
  price,
  original: price,
});
const line = (variantId: number, quantity: number, kind = "product") => ({
  variantId,
  quantity,
  name: `Product ${variantId}`,
  kind,
});

describe("repeatLines (F-034 CA-4)", () => {
  it("adds what is available at today's price and names what is not", () => {
    const catalog = new Map([
      [1, entry(10, true, 1990)],
      [2, entry(1)],
      [3, entry(0)],
      [4, entry(5, false)],
    ]);
    const result = repeatLines(
      EMPTY_CART,
      [line(1, 2), line(2, 3), line(3, 1), line(4, 1), line(5, 1), line(6, 1, "packaging")],
      catalog,
    );
    expect(result.added).toEqual(["Product 1"]);
    expect(result.short).toEqual(["Product 2"]);
    expect(result.missing).toEqual(["Product 3", "Product 4", "Product 5"]);
    expect(result.cart.lines).toEqual([
      { variantId: 1, quantity: 2, seenPrice: 1990 },
      { variantId: 2, quantity: 1, seenPrice: 2490 },
    ]);
  });

  it("counts what the cart already holds and skips empty lines", () => {
    const cart: Cart = { ...EMPTY_CART, lines: [{ variantId: 1, quantity: 3, seenPrice: 2490 }] };
    const result = repeatLines(cart, [line(1, 2), line(2, 0)], new Map([[1, entry(3)]]));
    // Still sold: the cart already holds all of today's stock.
    expect(result.short).toEqual(["Product 1"]);
    expect(result.missing).toEqual([]);
    expect(result.cart).toBe(cart);
  });

  it("names the lines a full cart cannot take", () => {
    const cart: Cart = {
      ...EMPTY_CART,
      lines: Array.from({ length: MAX_LINES }, (_, index) => ({
        variantId: 100 + index,
        quantity: 1,
        seenPrice: 100,
      })),
    };
    expect(repeatLines(cart, [line(1, 1)], new Map([[1, entry(5)]])).missing).toEqual([
      "Product 1",
    ]);
  });

  it("names a line that cannot fit even partly in a full cart", () => {
    const cart: Cart = {
      ...EMPTY_CART,
      lines: Array.from({ length: MAX_LINES }, (_, index) => ({
        variantId: 100 + index,
        quantity: 1,
        seenPrice: 100,
      })),
    };
    expect(repeatLines(cart, [line(1, 9)], new Map([[1, entry(5)]])).missing).toEqual([
      "Product 1",
    ]);
  });
});

describe("anonymizeOrder (F-034 CA-8)", () => {
  it("drops the personal data and keeps nothing that reaches a person", () => {
    expect(anonymizeOrder(42)).toEqual({
      email: "borrado-42@invalid",
      shippingName: "—",
      addressLine1: "—",
      addressLine2: null,
      city: "—",
      state: null,
      phone: null,
      company: null,
      vatId: null,
    });
  });

  it("asks for the account's own email to confirm", () => {
    expect(confirmsDeletion("  Ana@Example.com ", "ana@example.com")).toBe(true);
    expect(confirmsDeletion("other@example.com", "ana@example.com")).toBe(false);
    expect(confirmsDeletion(null, "ana@example.com")).toBe(false);
  });
});

describe("exportDocument (F-034 CA-7)", () => {
  it("stamps the version and the moment", () => {
    const profile = { name: "Ana", email: "a@example.com", locale: "de", createdAt: "x" };
    const wishlist = [{ name: "Soap", savedAt: "y" }];
    expect(exportDocument(profile, [], wishlist, new Date("2026-12-16T10:00:00Z"))).toEqual({
      version: EXPORT_VERSION,
      exportedAt: "2026-12-16T10:00:00.000Z",
      profile,
      addresses: [],
      orders: [],
      wishlist,
      notices: [],
    });
  });
});

describe("wishStatus (F-034 CA-3)", () => {
  it("marks what is hidden, without variants or sold out", () => {
    expect(wishStatus(false, [3])).toBe("unavailable");
    expect(wishStatus(true, [])).toBe("unavailable");
    expect(wishStatus(true, [0, 0])).toBe("soldOut");
    expect(wishStatus(true, [0, 2])).toBe("available");
  });
});
