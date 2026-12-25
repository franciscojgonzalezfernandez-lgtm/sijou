import { describe, expect, it } from "vitest";

import {
  canReserve,
  type Demand,
  demandSort,
  reservationDue,
  reservationReady,
  reserveUntil,
  serveQueue,
  sortDemand,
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

describe("F-062 CA-4: overdue and at risk", () => {
  it("overdue from the day after, at risk from 7 days before, the day itself included", () => {
    expect(reservationDue("2027-03-09", TODAY, 7)).toBe("overdue");
    expect(reservationDue("2027-03-10", TODAY, 7)).toBe("atRisk");
    expect(reservationDue("2027-03-17", TODAY, 7)).toBe("atRisk");
    expect(reservationDue("2027-03-18", TODAY, 7)).toBe("onTime");
    expect(reservationDue(null, TODAY, 7)).toBe("onTime");
  });

  it("counts calendar days across the clock change, with other limits too", () => {
    expect(reservationDue("2027-03-29", "2027-03-27", 2)).toBe("atRisk");
    expect(reservationDue("2027-03-30", "2027-03-27", 2)).toBe("onTime");
  });
});

describe("F-062 CA-2: the panel's order", () => {
  const row = (variantId: number, over: Partial<Demand> = {}): Demand => ({
    variantId,
    reservations: 1,
    units: 1,
    oldest: "2027-01-02T10:00:00.000Z",
    notices: 0,
    ...over,
  });
  const ids = (rows: Demand[]) => rows.map((one) => one.variantId);

  it("reads the order from the URL, most reservations first by default", () => {
    expect(demandSort("antiguedad")).toBe("antiguedad");
    expect(demandSort("unidades")).toBe("unidades");
    expect(demandSort(["reservas", "x"])).toBe("reservas");
    expect(demandSort(undefined)).toBe("reservas");
  });

  it("by reservations, by units and by the longest wait; notices alone go last", () => {
    const rows = [
      row(1, { reservations: 0, units: 0, oldest: null, notices: 9 }),
      row(2, { reservations: 3, units: 3 }),
      row(3, { reservations: 2, units: 8, oldest: "2027-01-01T10:00:00.000Z" }),
    ];
    expect(ids(sortDemand(rows, "reservas"))).toEqual([2, 3, 1]);
    expect(ids(sortDemand(rows, "unidades"))).toEqual([3, 2, 1]);
    expect(ids(sortDemand(rows, "antiguedad"))).toEqual([3, 2, 1]);
    expect(ids(sortDemand(rows.toReversed(), "antiguedad"))).toEqual([3, 2, 1]);
    expect(ids(rows)).toEqual([1, 2, 3]);
  });

  it("breaks ties by units, wait, notices and variant, always the same way", () => {
    const rows = [
      row(9),
      row(8),
      row(7, { notices: 2 }),
      row(6, { oldest: "2027-01-01T10:00:00.000Z" }),
      row(5, { units: 4 }),
    ];
    expect(ids(sortDemand(rows, "reservas"))).toEqual([5, 6, 7, 8, 9]);
    expect(ids(sortDemand(rows.toReversed(), "reservas"))).toEqual([5, 6, 7, 8, 9]);
  });
});
