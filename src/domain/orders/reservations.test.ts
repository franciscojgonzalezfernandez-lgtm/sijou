import { describe, expect, it } from "vitest";

import {
  canReserve,
  reservationReady,
  reserveUntil,
  serveQueue,
  type ReservationTarget,
} from "./reservations";

const TODAY = "2027-03-10";
const target = (over: Partial<ReservationTarget> = {}): ReservationTarget => ({
  status: "published",
  kind: "standard",
  restockType: "replenishable",
  active: true,
  available: 0,
  restockBy: "2027-04-01",
  ...over,
});

describe("CA-1: what can be reserved (plan D-1)", () => {
  it("a sold-out variant that comes back, with its latest date ahead or today", () => {
    expect(canReserve(target(), TODAY)).toBe(true);
    expect(canReserve(target({ restockBy: TODAY }), TODAY)).toBe(true);
    // Products from before the field have no restock type: they come back.
    expect(canReserve(target({ restockType: null }), TODAY)).toBe(true);
  });

  it("CA-2: says until when, only while it can be reserved", () => {
    expect(reserveUntil(target(), TODAY)).toBe("2027-04-01");
    expect(reserveUntil(target({ available: 1 }), TODAY)).toBeNull();
  });

  it.each([
    ["with stock", { available: 1 }],
    ["without a date", { restockBy: null }],
    ["with its date gone", { restockBy: "2027-03-09" }],
    ["a limited edition", { restockType: "limited" }],
    ["a pack", { kind: "pack" }],
    ["packaging", { kind: "packaging" }],
    ["an unpublished product", { status: "hidden" }],
    ["an inactive variant", { active: false }],
  ] as [string, Partial<ReservationTarget>][])("not %s", (_name, over) => {
    expect(canReserve(target(over), TODAY)).toBe(false);
  });
});

describe("CA-9, CA-10: who gets the units", () => {
  const queue = (...units: number[]) => units.map((quantity) => ({ quantity }));

  it("the oldest first, whole lines only", () => {
    expect(serveQueue(3, queue(2, 2))).toEqual([0]);
    expect(serveQueue(4, queue(2, 2))).toEqual([0, 1]);
  });

  it("skips a line that does not fit and serves the next that does", () => {
    expect(serveQueue(3, queue(5, 2, 2, 1))).toEqual([1, 3]);
  });

  it("nobody without units or without a queue", () => {
    expect(serveQueue(0, queue(1))).toEqual([]);
    expect(serveQueue(9, [])).toEqual([]);
  });
});

describe("CA-11: when it can be prepared (plan D-10)", () => {
  const product = (status: string) => ({ kind: "product" as const, status });
  const box = { kind: "packaging" as const, status: "allocated" };

  it("with no line waiting and a product to send", () => {
    expect(reservationReady([product("allocated"), product("refunded"), box])).toBe(true);
    expect(reservationReady([product("allocated"), product("reserved")])).toBe(false);
    expect(reservationReady([product("refunded"), box])).toBe(false);
  });
});
