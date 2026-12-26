import { describe, expect, it } from "vitest";

import { allocate, availableStock, inPool, type Lot } from "./lots";
import {
  DEFAULT_OFFER_DISCOUNT,
  digestIsEmpty,
  goesOnOffer,
  isValidOfferDiscount,
  lowStockChanges,
  mustRetire,
  offerPrice,
} from "./offers";

const TODAY = "2026-12-17";

const lot = (over: Partial<Lot> = {}): Lot => ({
  id: 1,
  code: "L1",
  quantityAvailable: 4,
  receivedAt: "2026-11-01T10:00:00.000Z",
  expiresAt: "2027-01-10",
  ...over,
});

describe("F-014 D-1 offer discount", () => {
  it("accepts whole percentages from 5 to 90", () => {
    expect(isValidOfferDiscount(5)).toBe(true);
    expect(isValidOfferDiscount(90)).toBe(true);
    expect(isValidOfferDiscount(4)).toBe(false);
    expect(isValidOfferDiscount(91)).toBe(false);
    expect(isValidOfferDiscount(12.5)).toBe(false);
    expect(isValidOfferDiscount("30")).toBe(false);
    expect(isValidOfferDiscount(null)).toBe(false);
  });

  it("CA-2: takes the percentage off and rounds to 5 Rappen", () => {
    expect(offerPrice(35, 30)).toBe(24.5);
    expect(offerPrice(19.9, 30)).toBe(13.95);
    expect(offerPrice(10, 33)).toBe(6.7);
    expect(offerPrice(12.34, 10)).toBe(11.1);
  });

  it("never goes under 0.05 CHF", () => {
    expect(offerPrice(0.05, 90)).toBe(0.05);
  });

  it("falls back to the default percentage", () => {
    expect(offerPrice(10, null)).toBe(offerPrice(10, DEFAULT_OFFER_DISCOUNT));
  });
});

describe("F-014 CA-1 lots going on offer", () => {
  it("takes a normal lot with units expiring within N days", () => {
    expect(goesOnOffer(lot({ expiresAt: "2027-01-16" }), TODAY, 30)).toBe(true);
    expect(goesOnOffer(lot({ expiresAt: TODAY }), TODAY, 30)).toBe(true);
  });

  it("leaves lots later than N days, without expiry, empty, expired or already on offer", () => {
    expect(goesOnOffer(lot({ expiresAt: "2027-01-17" }), TODAY, 30)).toBe(false);
    expect(goesOnOffer(lot({ expiresAt: null }), TODAY, 30)).toBe(false);
    expect(goesOnOffer(lot({ quantityAvailable: 0 }), TODAY, 30)).toBe(false);
    expect(goesOnOffer(lot({ expiresAt: "2026-12-16" }), TODAY, 30)).toBe(false);
    expect(goesOnOffer(lot({ onOffer: true }), TODAY, 30)).toBe(false);
  });

  it("with N = 0 only the lots expiring today", () => {
    expect(goesOnOffer(lot({ expiresAt: TODAY }), TODAY, 0)).toBe(true);
    expect(goesOnOffer(lot({ expiresAt: "2026-12-18" }), TODAY, 0)).toBe(false);
  });
});

describe("F-014 CA-4 retirement", () => {
  it("retires lots with units once their expiry day is over, on offer or not", () => {
    expect(mustRetire(lot({ expiresAt: "2026-12-16" }), TODAY)).toBe(true);
    expect(mustRetire(lot({ expiresAt: "2026-12-16", onOffer: true }), TODAY)).toBe(true);
  });

  it("keeps lots still in their last day, without expiry or empty", () => {
    expect(mustRetire(lot({ expiresAt: TODAY }), TODAY)).toBe(false);
    expect(mustRetire(lot({ expiresAt: null }), TODAY)).toBe(false);
    expect(mustRetire(lot({ expiresAt: "2026-12-16", quantityAvailable: 0 }), TODAY)).toBe(false);
  });
});

describe("F-014 CA-3, D-3 normal and offer pools", () => {
  const lots = [
    lot({ id: 1, code: "A", expiresAt: "2026-12-20", quantityAvailable: 2, onOffer: true }),
    lot({ id: 2, code: "B", expiresAt: "2027-06-01", quantityAvailable: 3 }),
    lot({ id: 3, code: "C", expiresAt: "2026-12-30", quantityAvailable: 1, onOffer: true }),
  ];

  it("tells the pool of a lot", () => {
    expect(inPool(lot(), "normal")).toBe(true);
    expect(inPool(lot({ onOffer: false }), "offer")).toBe(false);
    expect(inPool(lot({ onOffer: true }), "offer")).toBe(true);
  });

  it("counts normal stock without offer lots, and offer stock apart", () => {
    expect(availableStock(lots, TODAY)).toBe(3);
    expect(availableStock(lots, TODAY, "offer")).toBe(3);
  });

  it("normal sales take only normal lots, offer sales only offer lots, FEFO in each", () => {
    expect(allocate(lots, 3, TODAY)).toEqual({ ok: true, takes: [{ lotId: 2, quantity: 3 }] });
    expect(allocate(lots, 4, TODAY)).toEqual({ ok: false, missing: 1 });
    expect(allocate(lots, 3, TODAY, "offer")).toEqual({
      ok: true,
      takes: [
        { lotId: 1, quantity: 2 },
        { lotId: 3, quantity: 1 },
      ],
    });
  });
});

describe("F-014 CA-6 low stock once", () => {
  it("alerts variants at or under the threshold not alerted yet", () => {
    const changes = lowStockChanges(
      [
        { variantId: 1, available: 5 },
        { variantId: 2, available: 0 },
        { variantId: 3, available: 6 },
        { variantId: 4, available: 2 },
      ],
      new Set([4]),
      5,
    );
    expect(changes).toEqual({ alert: [1, 2], clear: [] });
  });

  it("forgets variants back over it and variants no longer watched", () => {
    const changes = lowStockChanges([{ variantId: 1, available: 9 }], new Set([1, 7]), 5);
    expect(changes).toEqual({ alert: [], clear: [1, 7] });
  });
});

describe("F-014 CA-5 digest", () => {
  const empty = { day: TODAY, offered: [], expiring: [], lowStock: [], atRisk: [], overdue: [] };
  const item = { product: "Crema", sku: "C-50", lot: "L1", units: 2, expiresAt: TODAY };

  it("is empty only when every list is", () => {
    expect(digestIsEmpty(empty)).toBe(true);
    expect(digestIsEmpty({ ...empty, offered: [item] })).toBe(false);
    expect(digestIsEmpty({ ...empty, expiring: [item] })).toBe(false);
    expect(
      digestIsEmpty({ ...empty, lowStock: [{ product: "Crema", sku: "C-50", units: 1 }] }),
    ).toBe(false);
    // F-061 CA-1, CA-2.
    const line = { number: "SJ-2027-000001", product: "Crema", units: 1, until: TODAY };
    expect(digestIsEmpty({ ...empty, atRisk: [line] })).toBe(false);
    expect(digestIsEmpty({ ...empty, overdue: [line] })).toBe(false);
  });
});
