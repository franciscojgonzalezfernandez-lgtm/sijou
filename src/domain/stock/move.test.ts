import { describe, expect, it } from "vitest";

import type { Lot } from "./lots";
import {
  addDays,
  defaultLot,
  defaultReason,
  type Move,
  moveErrors,
  moveReasons,
  moveRequest,
  NEW_LOT,
  lotTone,
  stockSummary,
  stockTone,
} from "./move";
import { MANUAL_REASONS } from "./movements";

const TODAY = "2026-12-16";

const lot = (id: number, quantityAvailable: number, expiresAt: string | null): Lot => ({
  id,
  code: `L${id}`,
  quantityAvailable,
  receivedAt: `2026-11-0${id}T10:00:00.000Z`,
  expiresAt,
});

const move = (patch: Partial<Move>): Move => ({
  direction: "add",
  lot: NEW_LOT,
  quantity: "3",
  code: "A-1",
  expiresAt: "",
  reason: "receipt",
  comment: "",
  ...patch,
});

describe("F-019 one stock form", () => {
  it("CA-2, CA-3: reasons per mode, all of them manual reasons of F-013", () => {
    expect(moveReasons("add", true)).toEqual([]);
    expect(moveReasons("remove", true)).toEqual([]);
    expect(moveReasons("add", false)).toEqual(["receipt", "correction", "other"]);
    expect(moveReasons("remove", false)).toEqual(["breakage", "gift", "correction", "other"]);
    for (const r of [...moveReasons("add", false), ...moveReasons("remove", false)]) {
      expect(MANUAL_REASONS).toContain(r);
    }
    expect(defaultReason("add")).toBe("receipt");
    expect(defaultReason("remove")).toBe("");
  });

  it("CA-2: adding starts on a new lot", () => {
    expect(defaultLot("add", [lot(1, 5, null)], TODAY)).toBe(NEW_LOT);
  });

  it("CA-3: removing starts on the first FEFO lot that is sold", () => {
    const lots = [
      lot(1, 5, null),
      lot(2, 0, "2027-01-01"),
      lot(3, 4, "2027-03-01"),
      lot(4, 2, "2026-12-01"),
    ];
    // Lot 4 expired, lot 2 empty: lot 3 is the next to sell.
    expect(defaultLot("remove", lots, TODAY)).toBe("3");
  });

  it("CA-3: with only expired lots left, removing starts on the first of them", () => {
    expect(defaultLot("remove", [lot(1, 0, null), lot(2, 4, "2026-12-01")], TODAY)).toBe("2");
  });

  it("CA-3: removing from a variant without units has no lot", () => {
    expect(defaultLot("remove", [], TODAY)).toBe("");
    expect(defaultLot("remove", [lot(1, 0, null)], TODAY)).toBe("");
  });

  it("CA-2: a new lot goes to /receive with a positive quantity", () => {
    expect(moveRequest(move({ expiresAt: "2027-05-01" }), 7)).toEqual({
      ok: true,
      path: "/receive",
      body: { variant: 7, code: "A-1", quantity: 3, expiresAt: "2027-05-01" },
    });
  });

  it("CA-2, CA-4: adding to a lot is a positive adjustment", () => {
    expect(moveRequest(move({ lot: "12", reason: "correction", comment: "x" }), 7)).toEqual({
      ok: true,
      path: "/12/adjust",
      body: { delta: 3, reason: "correction", comment: "x" },
    });
  });

  it("CA-3, CA-4: removing is a negative adjustment of the typed quantity", () => {
    expect(moveRequest(move({ direction: "remove", lot: "12", reason: "breakage" }), 7)).toEqual({
      ok: true,
      path: "/12/adjust",
      body: { delta: -3, reason: "breakage", comment: "" },
    });
  });

  it("CA-4: the quantity is a whole number of 1 or more", () => {
    for (const quantity of ["", "  ", "0", "-2", "1.5", "abc"]) {
      expect(moveRequest(move({ quantity }), 7)).toEqual({
        ok: false,
        errors: [{ path: "quantity", message: "Indica un número entero de unidades, 1 o más." }],
      });
    }
  });

  it("a lot must be chosen, and removing never targets a new lot", () => {
    const lotError = { path: "lot", message: "Elige el lote." };
    expect(moveRequest(move({ lot: "" }), 7)).toEqual({ ok: false, errors: [lotError] });
    expect(moveRequest(move({ direction: "remove" }), 7)).toEqual({
      ok: false,
      errors: [lotError],
    });
    expect(moveRequest(move({ lot: "", quantity: "" }), 7)).toMatchObject({
      ok: false,
      errors: [{ path: "lot" }, { path: "quantity" }],
    });
  });

  it("CA-4: server errors on delta show under Cantidad", () => {
    expect(
      moveErrors([
        { path: "delta", message: "El lote solo tiene 2 unidades." },
        { path: "reason", message: "Elige un motivo de la lista." },
      ]),
    ).toEqual({
      quantity: "El lote solo tiene 2 unidades.",
      reason: "Elige un motivo de la lista.",
    });
    expect(moveErrors(undefined)).toEqual({});
  });
});

describe("F-019 stock colours", () => {
  it("adds calendar days across months and years", () => {
    expect(addDays("2026-12-16", 30)).toBe("2027-01-15");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("CA-7: a lot is expired, expiring soon or fine", () => {
    expect(lotTone({ expiresAt: null }, TODAY, 30)).toBe("ok");
    expect(lotTone({ expiresAt: "2026-12-15" }, TODAY, 30)).toBe("expired");
    expect(lotTone({ expiresAt: TODAY }, TODAY, 30)).toBe("soon");
    expect(lotTone({ expiresAt: "2027-01-15" }, TODAY, 30)).toBe("soon");
    expect(lotTone({ expiresAt: "2027-01-16" }, TODAY, 30)).toBe("ok");
  });

  it("CA-7, CA-10: a total is out, low or fine", () => {
    expect(stockTone(0, 5)).toBe("out");
    expect(stockTone(-1, 5)).toBe("out");
    expect(stockTone(5, 5)).toBe("low");
    expect(stockTone(6, 5)).toBe("ok");
  });

  it("CA-7: the summary counts available, expired, expiring soon and lots with units", () => {
    const lots = [
      lot(1, 5, null),
      lot(2, 3, "2027-01-02"),
      lot(3, 4, "2026-12-01"),
      lot(4, 0, "2027-01-03"),
    ];
    expect(stockSummary(lots, TODAY, 30)).toEqual({
      available: 8,
      expired: 4,
      soon: 3,
      offer: 0,
      lots: 3,
    });
    expect(stockSummary([], TODAY, 30)).toEqual({
      available: 0,
      expired: 0,
      soon: 0,
      offer: 0,
      lots: 0,
    });
  });

  it("F-014: units on offer are counted apart, not as available", () => {
    const lots = [lot(1, 5, null), { ...lot(2, 3, "2027-01-02"), onOffer: true }];
    expect(stockSummary(lots, TODAY, 30)).toEqual({
      available: 5,
      expired: 0,
      soon: 3,
      offer: 3,
      lots: 2,
    });
  });
});
