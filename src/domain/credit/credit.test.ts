import { describe, expect, it } from "vitest";

import {
  applyCredit,
  balanceOf,
  creditEmail,
  keepsPositive,
  parseAdjustment,
  moneyLeft,
  refundParts,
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

describe("refundParts (D-14)", () => {
  // 50 CHF order, 20 paid with credit: Stripe charged 30.
  const order = { total: 5000, credit: 2000, refunded: 0, creditTaken: 2000, creditBack: 0 };

  it("sends the card first, then the credit", () => {
    expect(refundParts(order, 1000)).toEqual({ money: 1000, credit: 0 });
    expect(refundParts(order, 5000)).toEqual({ money: 3000, credit: 2000 });
  });

  it("counts what already went back to each side", () => {
    // 35 back: 30 to the card, 5 as credit (an out-of-stock line, say).
    const later = { ...order, refunded: 3500, creditBack: 500 };
    expect(refundParts(later, 1500)).toEqual({ money: 0, credit: 1500 });
    expect(refundParts({ ...order, refunded: 1000 }, 3000)).toEqual({ money: 2000, credit: 1000 });
  });

  it("refuses an amount the card and the credit taken cannot hold", () => {
    expect(refundParts({ ...order, creditTaken: 1500 }, 5000)).toBeNull();
    expect(refundParts({ ...order, creditTaken: 1500 }, 4500)).toEqual({
      money: 3000,
      credit: 1500,
    });
  });

  it("F-042 D-5: counts what edits gave back, which lowered the total", () => {
    // An edit took 10 off and gave it as credit: the order is worth 40, Stripe still charged 30.
    const edited = { ...order, total: 4000, editCredit: 1000 };
    expect(refundParts(edited, 4000)).toEqual({ money: 3000, credit: 1000 });
    // Given back to the card instead: 20 are left on the card.
    const toCard = { ...order, total: 4000, editCard: 1000 };
    expect(refundParts(toCard, 4000)).toEqual({ money: 2000, credit: 2000 });
  });

  it("F-042 D-16: a dearer edit's charge is not on the order's card payment", () => {
    // An edit added 10: 4 from the balance, 6 paid through a pending payment (its own intent).
    const dearer = { ...order, total: 6000, editCharged: 1000, editCreditUsed: 400 };
    expect(refundParts(dearer, 5400)).toEqual({ money: 3000, credit: 2400 });
    expect(refundParts(dearer, 6000)).toBeNull();
  });

  it("is all card for an order without credit", () => {
    const plain = { total: 5000, credit: 0, refunded: 1000, creditTaken: 0, creditBack: 0 };
    expect(refundParts(plain, 4000)).toEqual({ money: 4000, credit: 0 });
  });
});

describe("moneyLeft (F-060 D-7)", () => {
  const order = { total: 5000, credit: 2000, refunded: 0, creditTaken: 2000, creditBack: 0 };

  it("is what Stripe charged and has not given back, never below 0", () => {
    expect(moneyLeft(order)).toBe(3000);
    expect(moneyLeft({ ...order, refunded: 1000 })).toBe(2000);
    expect(moneyLeft({ ...order, refunded: 5000, creditBack: 2000 })).toBe(0);
    expect(moneyLeft({ ...order, refunded: 9000 })).toBe(0);
  });

  it("knows what an edit already gave back to the card", () => {
    expect(moneyLeft({ ...order, total: 4500, editCard: 500 })).toBe(2500);
  });
});
