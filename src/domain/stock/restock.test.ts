import { describe, expect, it } from "vitest";

import { canSubscribe, restocked } from "./restock";

const soldOut = {
  status: "published",
  kind: "simple",
  restockType: "replenishable" as const,
  active: true,
  available: 0,
};

describe("restocked (F-063 CA-4)", () => {
  it("is true only from no units to some", () => {
    expect(restocked(0, 3)).toBe(true);
    expect(restocked(-1, 1)).toBe(true);
    expect(restocked(0, 0)).toBe(false);
    expect(restocked(2, 5)).toBe(false);
    expect(restocked(2, 0)).toBe(false);
  });
});

describe("canSubscribe (F-063 CA-1, D-2)", () => {
  it("accepts a sold-out variant of a visible product that comes back", () => {
    expect(canSubscribe(soldOut)).toBe(true);
    expect(canSubscribe({ ...soldOut, restockType: null })).toBe(true);
  });

  it("refuses stock, limited editions, packs, packaging, hidden products and inactive variants", () => {
    expect(canSubscribe({ ...soldOut, available: 2 })).toBe(false);
    expect(canSubscribe({ ...soldOut, restockType: "limited" })).toBe(false);
    expect(canSubscribe({ ...soldOut, kind: "pack" })).toBe(false);
    expect(canSubscribe({ ...soldOut, kind: "packaging" })).toBe(false);
    expect(canSubscribe({ ...soldOut, status: "draft" })).toBe(false);
    expect(canSubscribe({ ...soldOut, active: false })).toBe(false);
  });
});
