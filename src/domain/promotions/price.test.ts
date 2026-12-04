import { describe, expect, it } from "vitest";

import {
  discountedRappen,
  isLive,
  isValidPromotionRange,
  isValidPromotionValue,
  MAX_CACHE_SECONDS,
  MIN_CACHE_SECONDS,
  type Promotion,
  promotedPrice,
  reaches,
  secondsToNextChange,
} from "./price";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function promo(extra: Partial<Promotion> = {}): Promotion {
  return {
    id: 1,
    name: "Navidad",
    type: "percentage",
    value: 20,
    products: [],
    categories: [10],
    collections: [],
    startsAt: "2026-12-01T00:00:00Z",
    endsAt: "2026-12-31T00:00:00Z",
    active: true,
    ...extra,
  };
}

const target = { product: 7, categories: [10, 1], collections: [30] };

describe("promotion values and dates (F-017 CA-1, edge cases)", () => {
  it("CA-1: a percentage goes up to 100 and an amount is a positive price", () => {
    expect(isValidPromotionValue("percentage", 20)).toBe(true);
    expect(isValidPromotionValue("percentage", 100)).toBe(true);
    expect(isValidPromotionValue("percentage", 100.5)).toBe(false);
    expect(isValidPromotionValue("percentage", 0)).toBe(false);
    expect(isValidPromotionValue("fixed", 5.5)).toBe(true);
    expect(isValidPromotionValue("fixed", 1.234)).toBe(false);
    expect(isValidPromotionValue("other", 5)).toBe(false);
  });

  it("edge case: the end must come after the start", () => {
    expect(isValidPromotionRange("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z")).toBe(true);
    expect(isValidPromotionRange("2026-12-02T00:00:00Z", "2026-12-02T00:00:00Z")).toBe(false);
    expect(isValidPromotionRange("2026-12-02T00:00:00Z", "2026-12-01T00:00:00Z")).toBe(false);
    expect(isValidPromotionRange(null, "2026-12-01T00:00:00Z")).toBe(true);
    expect(isValidPromotionRange("2026-12-01T00:00:00Z", undefined)).toBe(true);
  });
});

describe("when a promotion applies (F-017 CA-2, D-2)", () => {
  it("CA-2: only while active, from its start (included) to its end (excluded)", () => {
    expect(isLive(promo(), NOW)).toBe(true);
    expect(isLive(promo({ active: false }), NOW)).toBe(false);
    expect(isLive(promo({ startsAt: "2026-12-10T12:00:00Z" }), NOW)).toBe(true);
    expect(isLive(promo({ startsAt: "2026-12-10T12:00:01Z" }), NOW)).toBe(false);
    expect(isLive(promo({ endsAt: "2026-12-10T12:00:00Z" }), NOW)).toBe(false);
  });

  it("CA-2: Zurich midnight across the daylight-saving change is an exact instant", () => {
    // 29-03-2026 00:00 in Zurich is still winter time (UTC+1).
    const p = promo({ startsAt: "2026-03-28T23:00:00Z", endsAt: "2026-03-29T22:00:00Z" });
    expect(isLive(p, Date.parse("2026-03-28T22:59:59Z"))).toBe(false);
    expect(isLive(p, Date.parse("2026-03-28T23:00:00Z"))).toBe(true);
    expect(isLive(p, Date.parse("2026-03-29T21:59:59Z"))).toBe(true);
  });

  it("D-2: reaches by product, by category or one of its ancestors, or by collection", () => {
    expect(reaches(promo({ categories: [1] }), target)).toBe(true);
    expect(reaches(promo({ categories: [99], products: [7] }), target)).toBe(true);
    expect(reaches(promo({ categories: [], collections: [30] }), target)).toBe(true);
    expect(reaches(promo({ categories: [99] }), target)).toBe(false);
  });

  it("edge case: an archived product in scope is ignored", () => {
    expect(reaches(promo(), { ...target, archived: true })).toBe(false);
  });
});

describe("price rules (F-017 CA-3, CA-4, CA-9, D-4)", () => {
  it("CA-4: rounds to 0.05 CHF and never goes below 0", () => {
    expect(discountedRappen(2990, promo())).toBe(2390); // 23.92 → 23.90
    expect(discountedRappen(2995, promo({ value: 10 }))).toBe(2695); // 26.955 → 26.95
    expect(discountedRappen(1000, promo({ type: "fixed", value: 3.33 }))).toBe(665);
    expect(discountedRappen(1000, promo({ type: "fixed", value: 15 }))).toBe(0);
    expect(discountedRappen(1000, promo({ value: 100 }))).toBe(0);
  });

  it("CA-3: the lowest price wins and promotions do not stack", () => {
    const result = promotedPrice(
      { price: 50 },
      target,
      [promo({ id: 1, value: 10 }), promo({ id: 2, type: "fixed", value: 8, name: "Ocho" })],
      NOW,
    );
    expect(result).toEqual({
      price: 42,
      compareAtPrice: 50,
      discountPercent: 16,
      original: 50,
      discount: 8,
      promotion: { id: 2, name: "Ocho", endsAt: "2026-12-31T00:00:00Z" },
    });
  });

  it("CA-3: a tie goes to the one ending first, then to the lower id", () => {
    const sooner = promo({ id: 5, endsAt: "2026-12-20T00:00:00Z", name: "Antes" });
    const later = promo({ id: 2, name: "Después" });
    expect(promotedPrice({ price: 10 }, target, [later, sooner], NOW).promotion?.name).toBe(
      "Antes",
    );
    const a = promo({ id: 3, name: "Tres" });
    const b = promo({ id: 4, name: "Cuatro" });
    expect(promotedPrice({ price: 10 }, target, [b, a], NOW).promotion?.name).toBe("Tres");
    expect(promotedPrice({ price: 10 }, target, [a, b], NOW).promotion?.name).toBe("Tres");
  });

  it("CA-2: promotions that are off, out of dates or out of scope change nothing", () => {
    const result = promotedPrice(
      { price: 10, compareAtPrice: 12 },
      target,
      [promo({ active: false }), promo({ categories: [99] })],
      NOW,
    );
    expect(result).toEqual({
      price: 10,
      compareAtPrice: 12,
      discountPercent: null,
      original: 10,
      discount: 0,
      promotion: null,
    });
  });

  it("without promotion, an invalid manual «before» price is not shown", () => {
    expect(promotedPrice({ price: 10, compareAtPrice: 9 }, target, [], NOW).compareAtPrice).toBe(
      null,
    );
    expect(promotedPrice({ price: 10 }, target, [], NOW).compareAtPrice).toBe(null);
  });

  it("a promotion that rounding leaves at the same price is no promotion", () => {
    const result = promotedPrice({ price: 2 }, target, [promo({ value: 1 })], NOW);
    expect(result.promotion).toBeNull();
    expect(result.price).toBe(2);
  });

  it("CA-9, D-4: the struck price is the higher one and the percentage is against it", () => {
    const result = promotedPrice(
      { price: 30, compareAtPrice: 40 },
      target,
      [promo({ value: 10 })],
      NOW,
    );
    expect(result).toMatchObject({
      price: 27,
      compareAtPrice: 40,
      discountPercent: 33,
      discount: 3,
    });
    const invalidManual = promotedPrice(
      { price: 30, compareAtPrice: 20 },
      target,
      [promo({ value: 10 })],
      NOW,
    );
    expect(invalidManual).toMatchObject({ compareAtPrice: 30, discountPercent: 10 });
  });
});

describe("cache lifetime (F-017 D-3)", () => {
  it("lasts until the next start or end of an active promotion", () => {
    const starts = promo({ startsAt: "2026-12-10T12:10:00Z", endsAt: "2026-12-10T12:40:00Z" });
    expect(secondsToNextChange([promo(), starts], NOW)).toBe(600);
    const ends = promo({ endsAt: "2026-12-10T12:05:00.500Z" });
    expect(secondsToNextChange([ends], NOW)).toBe(301);
  });

  it("is at least a minute and at most an hour; inactive promotions do not count", () => {
    expect(secondsToNextChange([promo({ endsAt: "2026-12-10T12:00:10Z" })], NOW)).toBe(
      MIN_CACHE_SECONDS,
    );
    expect(secondsToNextChange([], NOW)).toBe(MAX_CACHE_SECONDS);
    expect(
      secondsToNextChange([promo({ active: false, endsAt: "2026-12-10T12:05:00Z" })], NOW),
    ).toBe(MAX_CACHE_SECONDS);
  });
});
