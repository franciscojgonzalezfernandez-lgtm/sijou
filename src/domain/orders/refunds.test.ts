import { describe, expect, it } from "vitest";

import {
  afterRefund,
  canRefund,
  missingRefunds,
  parseRefund,
  partiallyRefunded,
  planRefund,
  refundable,
  routeRefund,
  splitRefundId,
  stripeIdOf,
  split,
  unitsLeft,
  type OrderForRefund,
  type RefundInput,
  type RefundLine,
} from "./refunds";

const REQUEST = "0b7d2c1e-5f8a-4c3b-9d2e-1a2b3c4d5e6f";

const line = (over: Partial<RefundLine> = {}): RefundLine => ({
  id: "a",
  name: "Sérum",
  kind: "product",
  status: "shipped",
  quantity: 2,
  unitPrice: 2500,
  refundedQuantity: 0,
  refundedAmount: 0,
  ...over,
});

/** 2 × 25.00 + 1 × 12.00 + packaging 3.00 + shipping 7.90 = 72.90 CHF. */
const order = (over: Partial<OrderForRefund> = {}): OrderForRefund => ({
  status: "delivered",
  total: 7290,
  shipping: 790,
  refunded: 0,
  lines: [
    line(),
    line({ id: "b", name: "Crema", quantity: 1, unitPrice: 1200 }),
    line({ id: "p", name: "Caja", kind: "packaging", quantity: 1, unitPrice: 300 }),
  ],
  refunds: [],
  ...over,
});

const input = (over: Partial<RefundInput> = {}): RefundInput => ({
  requestId: REQUEST,
  lines: [],
  shipping: false,
  amount: null,
  reason: null,
  exchangeId: null,
  ...over,
});

const pick = (lineId: string, quantity: number, restock = false, lotId: number | null = null) => ({
  lineId,
  quantity,
  restock,
  lotId,
});

describe("what is left (CA-1)", () => {
  it("counts the units not yet refunded; a line refunded for lack of stock has none", () => {
    expect(unitsLeft(line({ refundedQuantity: 1 }))).toBe(1);
    expect(unitsLeft(line({ refundedQuantity: 5 }))).toBe(0);
    expect(unitsLeft(line({ status: "refunded" }))).toBe(0);
  });

  it("allows refunds while money is left and the status allows it", () => {
    expect(canRefund(order())).toBe(true);
    expect(canRefund(order({ refunded: 7290 }))).toBe(false);
    expect(canRefund(order({ status: "cancelled" }))).toBe(false);
    expect(canRefund(order({ status: "refunded", refunded: 100 }))).toBe(false);
  });

  it("gives the maximum, the lines and the shipping until a refund included it", () => {
    expect(refundable(order({ refunded: 290 }))).toEqual({
      max: 7000,
      shipping: 790,
      lines: [
        { lineId: "a", units: 2, unitPrice: 2500 },
        { lineId: "b", units: 1, unitPrice: 1200 },
        { lineId: "p", units: 1, unitPrice: 300 },
      ],
    });
    const shipped = order({
      refunds: [
        { stripeRefundId: "re_1", amount: 790, shipping: 790, source: "panel", exchangeId: null },
      ],
    });
    expect(refundable(shipped).shipping).toBe(0);
    expect(refundable(order({ refunded: 9000 })).max).toBe(0);
  });
});

describe("the form (parseRefund)", () => {
  it("reads lines, restock, lot, shipping, amount, reason and the withdrawal", () => {
    const parsed = parseRefund({
      requestId: REQUEST.toUpperCase(),
      lines: [
        { lineId: "a", quantity: "1", restock: true, lotId: "7" },
        { lineId: "b", quantity: 0 },
        { lineId: "p", quantity: 1, restock: false, lotId: "" },
        null,
        { quantity: 1 },
      ],
      shipping: true,
      amount: "12,50",
      reason: "  Llegó roto ",
      exchangeId: " ex-1 ",
    });
    expect(parsed).toEqual({
      ok: true,
      refund: {
        requestId: REQUEST,
        lines: [pick("a", 1, true, 7), pick("p", 1, false, null)],
        shipping: true,
        amount: 1250,
        reason: "Llegó roto",
        exchangeId: "ex-1",
      },
    });
  });

  it("takes empty values as nothing", () => {
    expect(parseRefund({ requestId: REQUEST, lines: "x", amount: "", lotId: 0 })).toEqual({
      ok: true,
      refund: input(),
    });
    const lot = parseRefund({
      requestId: REQUEST,
      lines: [{ lineId: "a", quantity: 1, lotId: null }],
    });
    expect(lot.ok && lot.refund.lines[0]?.lotId).toBeNull();
  });

  it("refuses a form without its request id, a bad amount, a long reason and bad quantities", () => {
    const parsed = parseRefund({
      requestId: "nope",
      amount: "12.345",
      reason: "x".repeat(501),
      lines: [{ lineId: "a", quantity: 1.5 }],
    });
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.errors.map((error) => error.path)).toEqual([
      "requestId",
      "amount",
      "reason",
      "lines",
    ]);
    const negative = parseRefund({ requestId: REQUEST, lines: [{ lineId: "a", quantity: -1 }] });
    expect(!negative.ok && negative.errors[0]?.message).toMatch(/enteros/);
  });

  it("refuses a repeated line", () => {
    const parsed = parseRefund({
      requestId: REQUEST,
      lines: [
        { lineId: "a", quantity: 1 },
        { lineId: "a", quantity: 1 },
      ],
    });
    expect(!parsed.ok && parsed.errors[0]?.message).toMatch(/repetida/);
  });
});

describe("planning a refund (CA-1, CA-2)", () => {
  it("proposes what the chosen units and shipping are worth", () => {
    const planned = planRefund(order(), input({ lines: [pick("a", 1, true, 3)], shipping: true }));
    expect(planned).toEqual({
      ok: true,
      plan: {
        amount: 3290,
        proposed: 3290,
        shipping: 790,
        lines: [{ lineId: "a", quantity: 1, amount: 2500, restock: true, lotId: 3 }],
      },
    });
  });

  it("splits a lower amount in proportion, the remainder on the last part", () => {
    const planned = planRefund(
      order(),
      input({ lines: [pick("a", 1, false, 9), pick("b", 1)], amount: 1001 }),
    );
    expect(planned.ok && planned.plan).toEqual({
      amount: 1001,
      proposed: 3700,
      shipping: 0,
      lines: [
        { lineId: "a", quantity: 1, amount: 676, restock: false, lotId: null },
        { lineId: "b", quantity: 1, amount: 325, restock: false, lotId: null },
      ],
    });
  });

  it("allows an amount without lines (a goodwill refund), up to the maximum", () => {
    const planned = planRefund(order(), input({ amount: 500 }));
    expect(planned.ok && planned.plan).toEqual({
      amount: 500,
      proposed: 0,
      shipping: 0,
      lines: [],
    });
  });

  it("caps the proposal at what is left after refunds made in Stripe", () => {
    const planned = planRefund(order({ refunded: 7000 }), input({ lines: [pick("a", 1)] }));
    expect(planned.ok && planned.plan.amount).toBe(290);
  });

  it("refuses an order with nothing left", () => {
    const planned = planRefund(order({ status: "cancelled" }), input({ amount: 100 }));
    expect(!planned.ok && planned.errors[0]?.path).toBe("status");
  });

  it("refuses unknown lines, too many units and the shipping twice", () => {
    const planned = planRefund(
      order({
        refunds: [
          { stripeRefundId: "re_1", amount: 790, shipping: 790, source: "panel", exchangeId: null },
        ],
        refunded: 790,
      }),
      input({ lines: [pick("zz", 1), pick("a", 3)], shipping: true }),
    );
    expect(!planned.ok && planned.errors.map((error) => error.message)).toEqual([
      "Una de las líneas no es de este pedido.",
      "De «Sérum» quedan 2 unidades por reembolsar.",
      "El envío ya está reembolsado o no se cobró.",
    ]);
  });

  it("refuses nothing chosen, a zero amount and more than is left", () => {
    const nothing = planRefund(order(), input());
    expect(!nothing.ok && nothing.errors[0]?.message).toMatch(/Elige qué reembolsar/);
    const zero = planRefund(order(), input({ lines: [pick("a", 1)], amount: 0 }));
    expect(!zero.ok && zero.errors[0]?.message).toMatch(/mayor que 0/);
    const over = planRefund(order({ refunded: 7000 }), input({ amount: 300 }));
    expect(!over.ok && over.errors[0]?.message).toBe("Como máximo quedan 2.90 CHF por reembolsar.");
  });
});

describe("a reserved line (F-060 D-11)", () => {
  it("is refunded without putting anything back in stock, even with a lot chosen", () => {
    const reserved = order({ status: "reserved", lines: [line({ status: "reserved" })] });
    const planned = planRefund(reserved, input({ lines: [pick("a", 1, true, 7)] }));
    expect(planned.ok && planned.plan.lines).toEqual([
      { lineId: "a", quantity: 1, amount: 2500, restock: false, lotId: null },
    ]);
  });
});

describe("split", () => {
  it("adds up to the amount and gives nothing when there is nothing to split", () => {
    expect(split(100, [1, 1, 1])).toEqual([33, 33, 34]);
    expect(split(100, [0, 0])).toEqual([0, 0]);
    expect(split(100, [])).toEqual([]);
  });
});

describe("after a refund (CA-4)", () => {
  it("adds to the totals and refunds lines whose every unit went back", () => {
    const after = afterRefund(order({ refunded: 0 }), {
      amount: 3700,
      lines: [
        { lineId: "a", quantity: 1, amount: 2500 },
        { lineId: "b", quantity: 1, amount: 1200 },
        { lineId: "zz", quantity: 1, amount: 0 },
      ],
    });
    expect(after).toEqual({
      refunded: 3700,
      status: null,
      lines: [
        { lineId: "a", refundedQuantity: 1, refundedAmount: 2500, status: "shipped" },
        { lineId: "b", refundedQuantity: 1, refundedAmount: 1200, status: "refunded" },
      ],
    });
  });

  it("turns the order «Reembolsado» once everything is back", () => {
    expect(afterRefund(order({ refunded: 7000 }), { amount: 290, lines: [] }).status).toBe(
      "refunded",
    );
    // A status that cannot become «Reembolsado» keeps its own.
    expect(
      afterRefund(order({ status: "cancelled", refunded: 7000 }), { amount: 290, lines: [] })
        .status,
    ).toBeNull();
  });

  it("tells a partial refund", () => {
    expect(partiallyRefunded(order({ refunded: 100 }))).toBe(true);
    expect(partiallyRefunded(order())).toBe(false);
    expect(partiallyRefunded(order({ refunded: 7290 }))).toBe(false);
    expect(partiallyRefunded(order({ refunded: 100, status: "cancelled" }))).toBe(false);
  });
});

describe("refunds made in Stripe (CA-7)", () => {
  it("returns the live ones not yet recorded; the out-of-stock one does not count again", () => {
    const missing = missingRefunds(
      [
        { id: "re_1", amount: 100, status: "succeeded", metadata: null },
        { id: "re_2", amount: 200, status: "pending", metadata: {} },
        { id: "re_3", amount: 300, status: "failed", metadata: null },
        {
          id: "re_4",
          amount: 400,
          status: "succeeded",
          metadata: { cause: "out_of_stock", order: "SJ-1" },
        },
        { id: "re_5", amount: 500, status: null, metadata: null },
      ],
      new Set(["re_1"]),
    );
    expect(missing).toEqual([
      { id: "re_2", amount: 200, source: "stripe", counts: true },
      { id: "re_4", amount: 400, source: "shortage", counts: false, order: "SJ-1" },
    ]);
  });
});

describe("a payment with two orders (F-060 D-7)", () => {
  const sale = { number: "SJ-1", kind: "sale" as const, left: 1000 };
  const reservation = { number: "SJ-2", kind: "reservation" as const, left: 500 };
  const both = [sale, reservation];

  it("the shop's refund goes to the order it names", () => {
    expect(routeRefund({ id: "re_1", amount: 300, order: "SJ-2" }, both)).toEqual({
      guessed: false,
      parts: [{ number: "SJ-2", id: "re_1", amount: 300 }],
    });
  });

  it("a payment with one order never has to guess", () => {
    expect(routeRefund({ id: "re_1", amount: 300, order: "another" }, [sale])).toEqual({
      guessed: false,
      parts: [{ number: "SJ-1", id: "re_1", amount: 300 }],
    });
  });

  it("one made by hand goes to the sale first and the rest to the reservation", () => {
    const parts = (amount: number, orders = both) =>
      routeRefund({ id: "re_1", amount }, orders).parts;
    expect(parts(800)).toEqual([{ number: "SJ-1", id: "re_1", amount: 800 }]);
    expect(parts(1200)).toEqual([
      { number: "SJ-1", id: "re_1", amount: 1000 },
      { number: "SJ-2", id: "re_1:reservation", amount: 200 },
    ]);
    expect(parts(200, [{ ...sale, left: 0 }, reservation])).toEqual([
      { number: "SJ-2", id: "re_1", amount: 200 },
    ]);
    expect(routeRefund({ id: "re_1", amount: 800 }, both).guessed).toBe(true);
  });

  it("writes nothing on orders it does not understand", () => {
    expect(routeRefund({ id: "re_1", amount: 1 }, [])).toEqual({ guessed: false, parts: [] });
    expect(routeRefund({ id: "re_1", amount: 1 }, [sale, sale]).parts).toEqual([]);
  });

  it("a shared refund is still the same Stripe refund", () => {
    expect(stripeIdOf(splitRefundId("re_1"))).toBe("re_1");
    expect(stripeIdOf("re_1")).toBe("re_1");
  });
});
