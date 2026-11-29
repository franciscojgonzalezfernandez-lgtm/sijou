import { describe, expect, it } from "vitest";

import { addDays, changedFields, lotCode, lotPlan, plainText, type StoredLot } from "./diff";

const today = "2026-11-29";
const lot = (over: Partial<StoredLot> & { id: number; code: string }): StoredLot => ({
  quantityAvailable: 5,
  expiresAt: null,
  ...over,
});

describe("dates and lot codes", () => {
  it("adds days across months and years", () => {
    expect(addDays(today, 3)).toBe("2026-12-02");
    expect(addDays(today, 33)).toBe("2027-01-01");
  });

  it("codes carry the kind and the day", () => {
    expect(lotCode("soon", today)).toBe("DEMO-SOON-20261129");
    expect(lotCode("far", today)).toBe("DEMO-FAR-20261129");
    expect(lotCode("none", today)).toBe("DEMO-STD-20261129");
  });
});

describe("lotPlan (F-008 D-3, D-4)", () => {
  it("CA-8: receives every missing lot, with its expiry", () => {
    expect(
      lotPlan(
        [],
        [
          { kind: "soon", quantity: 10 },
          { kind: "far", quantity: 15 },
          { kind: "none", quantity: 3 },
          { kind: "none", quantity: 0 },
        ],
        today,
      ),
    ).toEqual({
      receive: [
        { code: "DEMO-SOON-20261129", quantity: 10, expiresAt: "2026-12-29" },
        { code: "DEMO-FAR-20261129", quantity: 15, expiresAt: "2028-11-28" },
        { code: "DEMO-STD-20261129", quantity: 3, expiresAt: null },
      ],
      adjust: [],
    });
  });

  it("CA-2: changes nothing when the lots already match", () => {
    const stored = [
      lot({ id: 1, code: "DEMO-SOON-20261120", quantityAvailable: 10, expiresAt: "2026-12-20" }),
      lot({ id: 2, code: "DEMO-STD-20261101", quantityAvailable: 3 }),
    ];
    expect(
      lotPlan(
        stored,
        [
          { kind: "soon", quantity: 10 },
          { kind: "none", quantity: 3 },
        ],
        today,
      ),
    ).toEqual({ receive: [], adjust: [] });
  });

  it("D-b: puts a changed quantity back with an adjustment", () => {
    const stored = [lot({ id: 1, code: "DEMO-STD-20261101", quantityAvailable: 1 })];
    expect(lotPlan(stored, [{ kind: "none", quantity: 3 }], today).adjust).toEqual([
      { lotId: 1, delta: 2 },
    ]);
  });

  it("D-4: replaces a soon lot that left its window, and empties it instead of deleting it", () => {
    const stored = [
      lot({ id: 1, code: "DEMO-SOON-20261020", quantityAvailable: 10, expiresAt: "2026-12-05" }),
    ];
    expect(lotPlan(stored, [{ kind: "soon", quantity: 10 }], today)).toEqual({
      receive: [{ code: "DEMO-SOON-20261129", quantity: 10, expiresAt: "2026-12-29" }],
      adjust: [{ lotId: 1, delta: -10 }],
    });
  });

  it("D-4: a far lot under a year away, or one without expiry, no longer fits", () => {
    const stored = [
      lot({ id: 1, code: "DEMO-FAR-20251129", quantityAvailable: 15, expiresAt: "2027-06-01" }),
      lot({ id: 2, code: "DEMO-FAR-20261129", quantityAvailable: 0, expiresAt: null }),
    ];
    expect(lotPlan(stored, [{ kind: "far", quantity: 15 }], today)).toEqual({
      receive: [{ code: "DEMO-FAR-20261129-2", quantity: 15, expiresAt: "2028-11-28" }],
      adjust: [{ lotId: 1, delta: -15 }],
    });
  });

  it("a none lot with an expiry and lots of no demo kind are emptied", () => {
    const stored = [
      lot({ id: 1, code: "DEMO-STD-20261101", quantityAvailable: 4, expiresAt: "2027-01-01" }),
      lot({ id: 2, code: "HAND-MADE", quantityAvailable: 2 }),
      lot({ id: 3, code: "DEMO-STD-20261102", quantityAvailable: 0 }),
    ];
    expect(lotPlan(stored, [{ kind: "none", quantity: 0 }], today)).toEqual({
      receive: [],
      adjust: [
        { lotId: 1, delta: -4 },
        { lotId: 2, delta: -2 },
      ],
    });
  });
});

describe("changedFields (D-3)", () => {
  it("lists only the keys that differ, treating empty values alike", () => {
    expect(
      changedFields(
        { a: 1, b: "", c: { x: [1, { y: null }] }, d: "same" },
        { a: 2, b: null, c: { x: [1, {}] }, d: "same", e: undefined },
      ),
    ).toEqual(["a"]);
  });
});

describe("plainText", () => {
  it("joins the text of a Lexical document and ignores anything else", () => {
    const doc = {
      root: {
        children: [{ children: [{ text: "Hola " }, { text: "mundo" }] }, { type: "linebreak" }],
      },
    };
    expect(plainText(doc)).toBe("Hola mundo");
    expect(plainText(null)).toBe("");
    expect(plainText("text")).toBe("");
  });
});
