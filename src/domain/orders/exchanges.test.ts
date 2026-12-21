import { describe, expect, it } from "vitest";

import {
  canClose,
  canReplace,
  type Exchange,
  type OrderForExchange,
  parseExchange,
  parseMoney,
  parseReceipt,
  planExchange,
  returnable,
  withdrawalRefund,
  withdrawalWindow,
} from "./exchanges";

const delivered = "2026-12-01T15:00:00Z";
const order = (patch: Partial<OrderForExchange> = {}): OrderForExchange => ({
  status: "delivered",
  country: "DE",
  shipping: 790,
  packagingAmount: 300,
  lines: [
    { id: "soap", kind: "product", status: "shipped", quantity: 2, unitPrice: 1200 },
    { id: "cream", kind: "product", status: "shipped", quantity: 1, unitPrice: 2500 },
    { id: "box", kind: "packaging", status: "shipped", quantity: 1, unitPrice: 300 },
    { id: "gone", kind: "product", status: "refunded", quantity: 1, unitPrice: 900 },
  ],
  shipments: [{ lineIds: ["soap", "cream", "box"], deliveredAt: delivered }],
  exchanges: [],
  ...patch,
});
const exchange = (patch: Partial<Exchange> = {}): Exchange => ({
  id: "x1",
  kind: "exchange",
  status: "requested",
  lines: [{ lineId: "soap", quantity: 1, outcome: null }],
  ...patch,
});
const input = (patch: Record<string, unknown> = {}) => {
  const parsed = parseExchange({
    kind: "exchange",
    reason: "defective",
    lines: [{ lineId: "soap", quantity: 1 }],
    ...patch,
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.exchange;
};

describe("withdrawal window (F-044 CA-9, plan D-3)", () => {
  it("CA-9: an EU order is within the window until the 14th day after delivery", () => {
    expect(withdrawalWindow(order(), "2026-12-10")).toEqual({ kind: "open", until: "2026-12-15" });
    expect(withdrawalWindow(order(), "2026-12-15")).toEqual({ kind: "open", until: "2026-12-15" });
    expect(withdrawalWindow(order(), "2026-12-16")).toEqual({
      kind: "closed",
      until: "2026-12-15",
    });
  });

  it("CA-9: counts the last of the order's own parcels, in Zurich, not the replacements", () => {
    const shipments = [
      { lineIds: ["soap"], deliveredAt: "2026-12-01T10:00:00Z" },
      // 23:30 UTC is already the next day in Zurich.
      { lineIds: ["cream"], deliveredAt: "2026-12-03T23:30:00Z" },
      { lineIds: [], deliveredAt: "2026-12-20T10:00:00Z" },
    ];
    expect(withdrawalWindow(order({ shipments }), "2026-12-18")).toEqual({
      kind: "open",
      until: "2026-12-18",
    });
  });

  it("CA-9: Switzerland is not in the EU; a parcel still on its way leaves it undecided", () => {
    expect(withdrawalWindow(order({ country: "CH" }), "2026-12-02")).toEqual({ kind: "notEu" });
    expect(withdrawalWindow(order({ country: " at " }), "2026-12-02").kind).toBe("open");
    expect(withdrawalWindow(order({ shipments: [] }), "2026-12-02")).toEqual({
      kind: "notDelivered",
    });
    expect(
      withdrawalWindow(
        order({
          shipments: [
            { lineIds: ["soap"], deliveredAt: delivered },
            { lineIds: ["cream"], deliveredAt: null },
          ],
        }),
        "2026-12-02",
      ),
    ).toEqual({ kind: "notDelivered" });
  });
});

describe("opening a case (F-044 CA-1, CA-5, CA-7)", () => {
  it("CA-1: reads the lines, the reason, the comment and the cost of the return", () => {
    expect(
      parseExchange({
        kind: "exchange",
        reason: "wrongItem",
        comment: "  Llegó otro aroma ",
        returnCost: "9,50",
        lines: [
          { lineId: "soap", quantity: "2" },
          { lineId: "cream", quantity: 0 },
          null,
          { quantity: 1 },
        ],
      }),
    ).toEqual({
      ok: true,
      exchange: {
        kind: "exchange",
        reason: "wrongItem",
        comment: "Llegó otro aroma",
        returnCost: 950,
        lines: [{ lineId: "soap", quantity: 2 }],
      },
    });
    // A withdrawal has no reason.
    expect(input({ kind: "withdrawal", reason: "other", comment: "" })).toMatchObject({
      kind: "withdrawal",
      reason: null,
      comment: null,
      returnCost: null,
    });
  });

  it("CA-1: says what is wrong with the form", () => {
    expect(
      parseExchange({
        kind: "gift",
        comment: "x".repeat(1001),
        returnCost: "nueve",
        lines: "soap",
      }),
    ).toEqual({
      ok: false,
      errors: [
        { path: "kind", message: "Elige si es un cambio o un desistimiento." },
        { path: "comment", message: "Como máximo 1000 caracteres." },
        { path: "returnCost", message: "Escribe un importe en CHF, como 9.50." },
        { path: "lines", message: "Indica al menos una unidad que vuelve." },
      ],
    });
    expect(parseExchange({ kind: "exchange", lines: [{ lineId: "soap", quantity: 1 }] })).toEqual({
      ok: false,
      errors: [{ path: "reason", message: "Elige el motivo del cambio." }],
    });
    expect(
      parseExchange({ kind: "withdrawal", lines: [{ lineId: "soap", quantity: 1.5 }] }),
    ).toMatchObject({ errors: [{ message: "Las cantidades tienen que ser números enteros." }] });
    expect(
      parseExchange({ kind: "withdrawal", lines: [{ lineId: "soap", quantity: -1 }] }),
    ).toMatchObject({ errors: [{ path: "lines" }] });
    expect(
      parseExchange({
        kind: "withdrawal",
        lines: [
          { lineId: "soap", quantity: 1 },
          { lineId: "soap", quantity: 1 },
        ],
      }),
    ).toMatchObject({ errors: [{ message: "Hay una línea repetida." }] });
  });

  it("CA-5: the cost of the return is typed in CHF", () => {
    expect(parseMoney(undefined)).toBeNull();
    expect(parseMoney(null)).toBeNull();
    expect(parseMoney("")).toBeNull();
    expect(parseMoney(12.5)).toBe(1250);
    expect(parseMoney(" 7 ")).toBe(700);
    expect(parseMoney("0.05")).toBe(5);
    expect(parseMoney("1.234")).toBe("invalid");
    expect(parseMoney("-3")).toBe("invalid");
  });

  it("CA-1: only on a delivered order, one open case at a time, shipped product lines", () => {
    const today = "2026-12-05";
    expect(planExchange(order(), input(), today)).toEqual({ ok: true });
    expect(planExchange(order({ status: "shipped" }), input(), today)).toMatchObject({
      ok: false,
      errors: [{ message: "Solo se abre un cambio o un desistimiento en un pedido entregado." }],
    });
    expect(planExchange(order({ exchanges: [exchange()] }), input(), today)).toMatchObject({
      errors: [{ message: "Este pedido ya tiene un caso abierto: ciérralo antes de abrir otro." }],
    });
    for (const lineId of ["box", "gone", "nope"]) {
      expect(
        planExchange(order(), input({ lines: [{ lineId, quantity: 1 }] }), today),
      ).toMatchObject({
        errors: [
          { path: "lines", message: "Una de las líneas no es un producto enviado de este pedido." },
        ],
      });
    }
    expect(
      planExchange(order(), input({ lines: [{ lineId: "soap", quantity: 3 }] }), today),
    ).toMatchObject({ errors: [{ message: "Una de las líneas solo admite 2 unidades." }] });
  });

  it("CA-1: a closed exchange gives its units back; a withdrawn unit never comes back", () => {
    const closed = exchange({
      status: "closed",
      lines: [{ lineId: "soap", quantity: 2, outcome: "restocked" }],
    });
    expect(returnable(order({ exchanges: [closed] }), { id: "soap", quantity: 2 })).toBe(2);
    const withdrawn = exchange({
      ...closed,
      kind: "withdrawal",
      lines: [{ lineId: "soap", quantity: 1, outcome: "restocked" }],
    });
    expect(returnable(order({ exchanges: [withdrawn] }), { id: "soap", quantity: 2 })).toBe(1);
    expect(returnable(order({ exchanges: [withdrawn] }), { id: "cream", quantity: 1 })).toBe(1);
    const all = exchange({
      ...withdrawn,
      lines: [{ lineId: "cream", quantity: 1, outcome: "damaged" }],
    });
    expect(
      planExchange(
        order({ exchanges: [all] }),
        input({ lines: [{ lineId: "cream", quantity: 1 }] }),
        "2026-12-05",
      ),
    ).toMatchObject({
      errors: [{ message: "Una de las líneas ya no tiene unidades que devolver." }],
    });
    expect(
      planExchange(
        order({ exchanges: [withdrawn] }),
        input({ lines: [{ lineId: "soap", quantity: 2 }] }),
        "2026-12-05",
      ),
    ).toMatchObject({ errors: [{ message: "Una de las líneas solo admite 1 unidad." }] });
  });

  it("CA-7: a withdrawal only for the EU and within 14 days of the delivery", () => {
    const withdrawal = input({ kind: "withdrawal" });
    expect(planExchange(order(), withdrawal, "2026-12-15")).toEqual({ ok: true });
    expect(planExchange(order(), withdrawal, "2026-12-16")).toMatchObject({
      errors: [{ message: "El pedido está fuera del plazo de desistimiento de 14 días." }],
    });
    expect(planExchange(order({ country: "CH" }), withdrawal, "2026-12-02")).toMatchObject({
      errors: [{ message: "El desistimiento solo aplica a envíos a la UE." }],
    });
    // An exchange has no deadline.
    expect(planExchange(order({ country: "CH" }), input(), "2027-06-01")).toEqual({ ok: true });
  });
});

describe("receiving a case (F-044 CA-3, CA-5, CA-8)", () => {
  it("CA-3: each line goes back to stock or is written off", () => {
    const case1 = exchange({
      lines: [
        { lineId: "soap", quantity: 1, outcome: null },
        { lineId: "cream", quantity: 1, outcome: null },
      ],
    });
    expect(
      parseReceipt(case1, {
        lines: [
          { lineId: "soap", outcome: "restocked" },
          { lineId: "cream", outcome: "damaged" },
          { lineId: "other", outcome: "damaged" },
          { outcome: "damaged" },
          "nope",
        ],
      }),
    ).toEqual({
      ok: true,
      returnCost: undefined,
      lines: [
        { lineId: "soap", quantity: 1, outcome: "restocked" },
        { lineId: "cream", quantity: 1, outcome: "damaged" },
      ],
    });
  });

  it("CA-8: «precinto abierto» only in a withdrawal; every line needs its outcome", () => {
    const sealed = { lines: [{ lineId: "soap", outcome: "sealBroken" }], returnCost: "6" };
    expect(parseReceipt(exchange(), sealed)).toEqual({
      ok: false,
      errors: [{ path: "lines", message: "Indica qué pasa con cada línea devuelta." }],
    });
    expect(parseReceipt(exchange({ kind: "withdrawal" }), sealed)).toEqual({
      ok: true,
      returnCost: 600,
      lines: [{ lineId: "soap", quantity: 1, outcome: "sealBroken" }],
    });
    expect(parseReceipt(exchange(), { lines: null, returnCost: "x" })).toEqual({
      ok: false,
      errors: [
        { path: "lines", message: "Indica qué pasa con cada línea devuelta." },
        { path: "returnCost", message: "Escribe un importe en CHF, como 9.50." },
      ],
    });
    expect(parseReceipt(exchange({ status: "received" }), sealed)).toEqual({
      ok: false,
      errors: [{ path: "status", message: "Este caso ya está recibido." }],
    });
  });

  it("CA-7, CA-8: the refund is the price of the intact units, plus shipping when all come back", () => {
    expect(withdrawalRefund(order(), [{ lineId: "soap", quantity: 2, outcome: "restocked" }])).toBe(
      2400,
    );
    expect(
      withdrawalRefund(order(), [
        { lineId: "soap", quantity: 2, outcome: "restocked" },
        { lineId: "cream", quantity: 1, outcome: "damaged" },
      ]),
    ).toBe(2400 + 2500 + 790 + 300);
    expect(
      withdrawalRefund(order(), [
        { lineId: "soap", quantity: 2, outcome: "restocked" },
        { lineId: "cream", quantity: 1, outcome: "sealBroken" },
        { lineId: "unknown", quantity: 1, outcome: "restocked" },
      ]),
    ).toBe(2400 + 790 + 300);
  });
});

describe("next steps (F-044 CA-2, CA-4)", () => {
  it("CA-2, CA-4: an exchange is replaced once received and closed once replaced", () => {
    expect(canReplace(exchange({ status: "received" }))).toBe(true);
    expect(canReplace(exchange({ status: "requested" }))).toBe(false);
    expect(canReplace(exchange({ kind: "withdrawal", status: "received" }))).toBe(false);
    expect(canClose(exchange({ status: "replacementSent" }))).toBe(true);
    expect(canClose(exchange({ status: "received" }))).toBe(false);
    expect(canClose(exchange({ kind: "withdrawal", status: "received" }))).toBe(true);
    expect(canClose(exchange({ kind: "withdrawal", status: "closed" }))).toBe(false);
  });
});
