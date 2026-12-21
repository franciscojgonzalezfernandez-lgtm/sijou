import { describe, expect, it } from "vitest";

import {
  applyCredit,
  balanceOf,
  creditEmail,
  keepsPositive,
  parseAdjustment,
  splitRefund,
} from "./credit";

describe("the balance (CA-1)", () => {
  it("is the sum of the movements", () => {
    expect(balanceOf([])).toBe(0);
    expect(balanceOf([{ amount: 1000 }, { amount: -250 }])).toBe(750);
  });

  it("goes with the email, whatever its case or spaces", () => {
    expect(creditEmail("  Ana@Example.COM ")).toBe("ana@example.com");
  });

  it("never goes below 0 (D-3)", () => {
    expect(keepsPositive(500, -500)).toBe(true);
    expect(keepsPositive(500, -501)).toBe(false);
  });
});

describe("a manual adjustment (CA-9)", () => {
  it("reads a credit and a charge in CHF", () => {
    expect(
      parseAdjustment({ email: " Ana@Example.com", amount: "10,50", comment: " Paquete roto " }),
    ).toEqual({
      ok: true,
      adjustment: { email: "ana@example.com", amount: 1050, comment: "Paquete roto" },
    });
    expect(parseAdjustment({ email: "a@b.ch", amount: " -3", comment: "Error" })).toEqual({
      ok: true,
      adjustment: { email: "a@b.ch", amount: -300, comment: "Error" },
    });
    expect(parseAdjustment({ email: "a@b.ch", amount: 2.5, comment: "x" })).toMatchObject({
      ok: true,
      adjustment: { amount: 250 },
    });
  });

  it("refuses a bad email, a missing, zero or huge amount and a missing or long comment", () => {
    const paths = (input: Record<string, unknown>) => {
      const parsed = parseAdjustment(input);
      return parsed.ok ? [] : parsed.errors.map((error) => error.path);
    };
    expect(paths({})).toEqual(["email", "amount", "comment"]);
    expect(paths({ email: "a@b.ch", amount: "0", comment: "x" })).toEqual(["amount"]);
    expect(paths({ email: "a@b.ch", amount: "abc", comment: "x" })).toEqual(["amount"]);
    expect(paths({ email: "a@b.ch", amount: "10000.01", comment: "x" })).toEqual(["amount"]);
    expect(paths({ email: "a@b.ch", amount: "1", comment: "x".repeat(501) })).toEqual(["comment"]);
    expect(paths({ email: 3, amount: "1", comment: 4 })).toEqual(["email", "comment"]);
  });
});

describe("the checkout (CA-4, CA-7)", () => {
  it("uses the credit up to the total, unless unticked", () => {
    expect(applyCredit(5000, 1200, true)).toEqual({ credit: 1200, charged: 3800 });
    expect(applyCredit(5000, 9000, true)).toEqual({ credit: 5000, charged: 0 });
    expect(applyCredit(5000, 1200, false)).toEqual({ credit: 0, charged: 5000 });
    expect(applyCredit(5000, -10, true)).toEqual({ credit: 0, charged: 5000 });
    expect(applyCredit(5000, 5000, true)).toEqual({ credit: 5000, charged: 0 });
  });

  it("leaves Stripe at least 0.50 CHF to charge when it does not cover everything", () => {
    expect(applyCredit(5000, 4980, true)).toEqual({ credit: 4950, charged: 50 });
    expect(applyCredit(40, 30, true)).toEqual({ credit: 0, charged: 40 });
  });
});

describe("a refund of an order paid with credit (CA-10)", () => {
  it("goes back to the card first, then as credit", () => {
    const paid = { money: 3000, credit: 2000 };
    expect(splitRefund(1000, paid, { money: 0, credit: 0 })).toEqual({ money: 1000, credit: 0 });
    expect(splitRefund(4000, paid, { money: 0, credit: 0 })).toEqual({ money: 3000, credit: 1000 });
    expect(splitRefund(1000, paid, { money: 3000, credit: 500 })).toEqual({
      money: 0,
      credit: 1000,
    });
    // Never more than what is left of either.
    expect(splitRefund(9000, paid, { money: 3500, credit: 2500 })).toEqual({ money: 0, credit: 0 });
  });
});
