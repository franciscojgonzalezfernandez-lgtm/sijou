import { describe, expect, it } from "vitest";

import {
  allocate,
  allocateReservation,
  eventAction,
  orderDraft,
  orderNumber,
  sendsSomething,
  splitReservations,
  zurichYear,
  type DraftLine,
  type PaidSession,
} from "./orders";

const SITE = "https://shop.test";

const item = (
  metadata: Record<string, string> | null,
  unit: number,
  quantity: number,
  description = "Jabón · 100 g",
) => ({
  description,
  quantity,
  amount_total: unit * quantity,
  price: { unit_amount: unit, product: metadata === null ? "prod_1" : { metadata } },
});

function session(over: Partial<PaidSession> = {}): PaidSession {
  return {
    id: "cs_test_1",
    payment_intent: "pi_1",
    amount_total: 3190,
    currency: "chf",
    metadata: { cart: "f".repeat(32), site: SITE, locale: "de", country: "CH", zone: "Suiza" },
    customer_details: { email: " ana@example.com ", name: "Ana Billing", phone: "+41 79 000" },
    collected_information: {
      shipping_details: {
        name: "Ana Muster",
        address: {
          line1: "Musterstrasse 1",
          line2: " ",
          postal_code: "8000",
          city: "Zürich",
          state: "ZH",
          country: "CH",
        },
      },
    },
    custom_fields: [
      { key: "company", text: { value: "Muster AG" } },
      { key: "vatid", text: { value: "" } },
      { key: "phone", text: null },
    ],
    total_details: { amount_shipping: 790 },
    line_items: {
      data: [
        item({ kind: "product", variant: "7", original: "1000", promotion: "3" }, 800, 2),
        item({ kind: "product", variant: "9", original: "500" }, 500, 1, "Crema"),
        item({ kind: "packaging", variant: "20" }, 300, 1, "Packaging: Caja"),
      ],
    },
    ...over,
  };
}

const draftOf = (over: Partial<PaidSession> = {}) => {
  const result = orderDraft(session(over), SITE);
  if (!result.ok) throw new Error(result.reason);
  return result.draft;
};

const reasonOf = (over: Partial<PaidSession>) => {
  const result = orderDraft(session(over), SITE);
  return result.ok ? null : result.reason;
};

describe("orderNumber", () => {
  it("formats SJ-year-six digits (spec)", () => {
    expect(orderNumber(2027, 123)).toBe("SJ-2027-000123");
    expect(orderNumber(2027, 1234567)).toBe("SJ-2027-1234567");
  });

  it("takes the year in Zurich, not in UTC", () => {
    expect(zurichYear(new Date("2026-12-31T23:30:00Z"))).toBe(2027);
    expect(zurichYear(new Date("2026-12-31T22:30:00Z"))).toBe(2026);
  });
});

describe("eventAction (CA-3, CA-7)", () => {
  it("fulfils a completed session only once it is paid", () => {
    const type = "checkout.session.completed";
    expect(eventAction({ type, paymentStatus: "paid" })).toBe("fulfil");
    expect(eventAction({ type, paymentStatus: "no_payment_required" })).toBe("fulfil");
    expect(eventAction({ type, paymentStatus: "unpaid" })).toBe("ignore");
    expect(eventAction({ type })).toBe("ignore");
  });

  it("fulfils a delayed payment that arrived, and only notes one that failed", () => {
    expect(eventAction({ type: "checkout.session.async_payment_succeeded" })).toBe("fulfil");
    expect(eventAction({ type: "checkout.session.async_payment_failed" })).toBe("failed");
  });

  it("ignores every other event", () => {
    expect(eventAction({ type: "payment_intent.succeeded", paymentStatus: "paid" })).toBe("ignore");
  });
});

describe("orderDraft (CA-3, plan D-1)", () => {
  it("builds the order from what Stripe says was paid", () => {
    const draft = draftOf();
    expect(draft).toMatchObject({
      sessionId: "cs_test_1",
      paymentIntentId: "pi_1",
      email: "ana@example.com",
      locale: "de",
      subtotal: 2500,
      discount: 400,
      packagingAmount: 300,
      shipping: 790,
      total: 3190,
      shippingZone: "Suiza",
      shippingName: "Ana Muster",
      address: {
        line1: "Musterstrasse 1",
        line2: null,
        postalCode: "8000",
        city: "Zürich",
        state: "ZH",
        country: "CH",
      },
      phone: "+41 79 000",
      company: "Muster AG",
      vatId: null,
    });
    expect(draft.lines).toEqual([
      {
        kind: "product",
        variantId: 7,
        name: "Jabón · 100 g",
        quantity: 2,
        unitPrice: 800,
        originalPrice: 1000,
        promotionId: 3,
        offer: false,
      },
      {
        kind: "product",
        variantId: 9,
        name: "Crema",
        quantity: 1,
        unitPrice: 500,
        originalPrice: 500,
        promotionId: null,
        offer: false,
      },
      {
        kind: "packaging",
        variantId: 20,
        name: "Packaging: Caja",
        quantity: 1,
        unitPrice: 300,
        originalPrice: 300,
        promotionId: null,
        offer: false,
      },
    ]);
  });

  it("adds a free packaging from the session's metadata", () => {
    const base = session();
    const draft = draftOf({
      amount_total: 2890,
      metadata: { ...base.metadata, packaging: "21" },
      line_items: { data: base.line_items!.data.slice(0, 2) },
    });
    expect(draft.packagingAmount).toBe(0);
    expect(draft.lines.at(-1)).toEqual({
      kind: "packaging",
      variantId: 21,
      name: "",
      quantity: 1,
      unitPrice: 0,
      originalPrice: 0,
      promotionId: null,
      offer: false,
    });
  });

  it("does not add the packaging twice when it is already a paid line", () => {
    const base = session();
    const draft = draftOf({ metadata: { ...base.metadata, packaging: "20" } });
    expect(draft.lines.filter((line) => line.kind === "packaging")).toHaveLength(1);
  });

  it("falls back where Stripe has nothing: names, phone, locale, zone, shipping, intent", () => {
    const base = session();
    const draft = draftOf({
      amount_total: 2400,
      payment_intent: { id: "pi_2" },
      metadata: { cart: "c", site: SITE, locale: "fr" },
      customer_details: { email: "ana@example.com", name: "Ana Billing", phone: "+41 1" },
      collected_information: {
        shipping_details: {
          name: null,
          address: { line1: "A 1", postal_code: "1", city: "B", country: "CH" },
        },
      },
      custom_fields: null,
      total_details: null,
      line_items: {
        data: [
          { ...item({ kind: "product", variant: "7" }, 800, 2), description: null },
          item({ kind: "product", variant: "9", original: "x", promotion: "0" }, 500, 1),
          item({ kind: "packaging", variant: "20" }, 300, 1),
        ],
      },
    });
    expect(draft).toMatchObject({
      paymentIntentId: "pi_2",
      locale: "en",
      shippingZone: "",
      shippingName: "Ana Billing",
      shipping: 0,
      phone: "+41 1",
      company: null,
      address: { line2: null, state: null },
    });
    expect(draft.lines[0]).toMatchObject({ name: "", originalPrice: 800 });
    expect(draft.lines[1]).toMatchObject({ originalPrice: 500, promotionId: null });
    expect(base.id).toBe("cs_test_1");
  });

  it("keeps empty what nobody gave: no names, no phone, no payment", () => {
    const draft = draftOf({
      payment_intent: null,
      customer_details: { email: "ana@example.com" },
      collected_information: {
        shipping_details: { address: { line1: "A", postal_code: "1", city: "B", country: "CH" } },
      },
      custom_fields: [],
    });
    expect(draft).toMatchObject({ paymentIntentId: null, shippingName: "", phone: null });
  });

  it.each<[string, Partial<PaidSession>, string]>([
    [
      "another shop's session",
      { metadata: { cart: "c", site: "https://x.test" } },
      "not a session",
    ],
    ["no metadata", { metadata: null }, "not a session"],
    ["another currency", { currency: "eur" }, "currency eur"],
    ["no currency", { currency: null }, "currency null"],
    ["no total", { amount_total: null }, "no total"],
    ["no email", { customer_details: { email: " " } }, "no email"],
    ["no customer", { customer_details: null }, "no email"],
    ["no address", { collected_information: null }, "no shipping address"],
    [
      "an address without a city",
      {
        collected_information: {
          shipping_details: { address: { line1: "A", postal_code: "1", country: "CH" } },
        },
      },
      "no shipping address",
    ],
    ["no line items", { line_items: null }, "line items"],
    ["more line items than read", { line_items: { data: [], has_more: true } }, "line items"],
    ["no lines at all", { line_items: { data: [] } }, "no product lines"],
    [
      "a line without metadata",
      { line_items: { data: [item(null, 800, 1)] } },
      "without its variant",
    ],
    [
      "a deleted product",
      {
        line_items: { data: [{ ...item(null, 800, 1), price: { unit_amount: 800, product: {} } }] },
      },
      "without its variant",
    ],
    [
      "a line of an unknown kind",
      { line_items: { data: [item({ kind: "gift", variant: "7" }, 800, 1)] } },
      "without its variant",
    ],
    [
      "a line without quantity",
      {
        line_items: { data: [{ ...item({ kind: "product", variant: "7" }, 800, 1), quantity: 0 }] },
      },
      "without its variant",
    ],
    [
      "a line without a number as quantity",
      {
        line_items: {
          data: [{ ...item({ kind: "product", variant: "7" }, 800, 1), quantity: null }],
        },
      },
      "without its variant",
    ],
    [
      "a line without price",
      {
        line_items: { data: [{ ...item({ kind: "product", variant: "7" }, 800, 1), price: null }] },
      },
      "without its variant",
    ],
    [
      "a line discounted by Stripe",
      {
        line_items: {
          data: [
            {
              ...item({ kind: "product", variant: "7" }, 800, 1),
              amount_total: 700,
              amount_discount: 100,
            },
          ],
        },
      },
      "Stripe discount",
    ],
    [
      "a line whose amount is not its price",
      {
        line_items: {
          data: [{ ...item({ kind: "product", variant: "7" }, 800, 1), amount_total: 700 }],
        },
      },
      "does not add up",
    ],
    [
      "credit without its email",
      { metadata: { ...session().metadata, credit: "500" } },
      "credit without its email",
    ],
    [
      "only a packaging",
      { line_items: { data: [item({ kind: "packaging", variant: "20" }, 300, 1)] } },
      "no product lines",
    ],
    ["lines that do not add up", { amount_total: 9999 }, "do not add up"],
  ])("refuses %s", (_name, over, reason) => {
    expect(reasonOf(over)).toContain(reason);
  });
});

describe("orderDraft with store credit (F-045 CA-5, D-9)", () => {
  const withCredit = (
    credit: number,
    lines: NonNullable<PaidSession["line_items"]>["data"],
    amountTotal: number,
  ) =>
    orderDraft(
      session({
        amount_total: amountTotal,
        metadata: {
          ...session().metadata,
          credit: String(credit),
          credit_email: "Ana@Example.com",
        },
        total_details: { amount_shipping: 0 },
        line_items: { data: lines },
      }),
      SITE,
    );

  it("takes the credit coupon off the lines and reads the shipping from its line", () => {
    const result = withCredit(
      1000,
      [
        {
          ...item({ kind: "product", variant: "7", original: "1000" }, 800, 2),
          amount_total: 800,
          amount_discount: 800,
        },
        { ...item({ kind: "shipping" }, 790, 1, "Suiza"), amount_total: 590, amount_discount: 200 },
      ],
      1390,
    );
    expect(result.ok && result.draft).toMatchObject({
      total: 2390,
      credit: 1000,
      creditEmail: "ana@example.com",
      shipping: 790,
      lines: [{ kind: "product", variantId: 7, quantity: 2, unitPrice: 800 }],
    });
  });

  it("CA-7: an order the credit covers entirely", () => {
    const result = withCredit(
      1600,
      [
        {
          ...item({ kind: "product", variant: "7" }, 800, 2),
          amount_total: 0,
          amount_discount: 1600,
        },
      ],
      0,
    );
    expect(result.ok && result.draft).toMatchObject({ total: 1600, credit: 1600 });
  });

  it("refuses a discount that is not exactly the credit", () => {
    const result = withCredit(
      500,
      [
        {
          ...item({ kind: "product", variant: "7" }, 800, 2),
          amount_total: 1200,
          amount_discount: 400,
        },
      ],
      1200,
    );
    expect(result).toEqual({ ok: false, reason: "a line with a Stripe discount" });
  });
});

describe("allocate (CA-5, plan D-3)", () => {
  const line = (kind: DraftLine["kind"], unitPrice: number, quantity = 1): DraftLine => ({
    kind,
    variantId: 1,
    offer: false,
    name: "x",
    quantity,
    unitPrice,
    originalPrice: unitPrice,
    promotionId: null,
  });
  const draft = {
    lines: [line("product", 800, 2), line("product", 500), line("packaging", 300)],
    total: 3190,
  };

  it("refunds nothing when every line got its stock", () => {
    const result = allocate(draft, [true, true, true]);
    expect(result.status).toBe("paid");
    expect(result.refund).toBe(0);
    expect(result.lines.map((l) => l.status)).toEqual(["allocated", "allocated", "allocated"]);
  });

  it("refunds the line without stock and keeps shipping and packaging", () => {
    const result = allocate(draft, [false, true, true]);
    expect(result.status).toBe("paid");
    expect(result.refund).toBe(1600);
    expect(result.lines.map((l) => l.refundedAmount)).toEqual([1600, 0, 0]);
    expect(result.lines[0]?.status).toBe("refunded");
  });

  it("refunds a packaging that ran out, like any line", () => {
    expect(allocate(draft, [true, true, false]).refund).toBe(300);
  });

  it("refunds everything and cancels when no product is left, shipping included", () => {
    const result = allocate(draft, [false, false, true]);
    expect(result.status).toBe("cancelled");
    expect(result.refund).toBe(3190);
    expect(result.lines.every((l) => l.status === "refunded")).toBe(true);
    expect(result.lines.map((l) => l.refundedAmount)).toEqual([1600, 500, 300]);
  });

  it("treats a missing result as no stock", () => {
    expect(allocate(draft, []).status).toBe("cancelled");
    expect(allocate(draft, [true]).refund).toBe(800);
  });

  it("only sends something when a product was sold", () => {
    expect(sendsSomething(draft.lines, [false, false, true])).toBe(false);
    expect(sendsSomething(draft.lines, [false, true, false])).toBe(true);
  });
});

/** 2 × 8.00 in stock, 1 × 5.00 reserved, packaging 3.00 and shipping 7.90. */
const reserved = (until: string | undefined = "2027-04-01") =>
  item(
    {
      kind: "product",
      variant: "9",
      original: "600",
      pool: "reserve",
      name: "Crema",
      ...(until ? { until } : {}),
    },
    500,
    1,
    "Crema · Reserva · como muy tarde el 1 de abril",
  );
const available = item({ kind: "product", variant: "7", original: "1000" }, 800, 2);
const packaging = item({ kind: "packaging", variant: "20" }, 300, 1, "Packaging: Caja");

describe("splitReservations (CA-5b, F-060 CA-6)", () => {
  const mixed = () => draftOf({ line_items: { data: [available, reserved(), packaging] } });

  it("is one order when nothing is reserved", () => {
    expect(splitReservations(draftOf())).toEqual([{ ...draftOf(), kind: "sale" }]);
  });

  it("reads the reservation's date and its name without it (D-8)", () => {
    expect(mixed().lines[1]).toMatchObject({ name: "Crema", reservedUntil: "2027-04-01" });
    const nameless = reserved();
    nameless.price.product = {
      metadata: { kind: "product", variant: "9", pool: "reserve", until: "2027-04-01" },
    };
    expect(
      draftOf({ line_items: { data: [available, nameless, packaging] } }).lines[1]?.name,
    ).toContain("Reserva");
    const undated = { data: [available, reserved(""), packaging] };
    expect(reasonOf({ line_items: undated })).toBe("a reservation without its date");
  });

  it("a mixed cart is two orders: the sale pays the shipping and has the packaging", () => {
    const [sale, reservation, ...none] = splitReservations(mixed());
    expect(none).toEqual([]);
    expect(sale).toMatchObject({
      kind: "sale",
      subtotal: 2000,
      discount: 400,
      packagingAmount: 300,
      shipping: 790,
      total: 2690,
    });
    expect(reservation).toMatchObject({
      kind: "reservation",
      subtotal: 600,
      discount: 100,
      packagingAmount: 0,
      shipping: 0,
      total: 500,
    });
    expect(sale!.total + reservation!.total).toBe(mixed().total);
  });

  it.each([
    [1000, 1000, 0],
    [2690, 2690, 0],
    [3000, 2690, 310],
    [3190, 2690, 500],
  ])("D-6: %i of credit is %i on the sale and %i on the reservation", (credit, first, second) => {
    const parts = splitReservations({ ...mixed(), credit });
    expect(parts.map((part) => part.credit)).toEqual([first, second]);
  });

  it("only reservations: one order that pays the normal shipping and has the packaging", () => {
    const draft = draftOf({
      amount_total: 1590,
      line_items: { data: [reserved(), packaging] },
    });
    expect(splitReservations(draft)).toEqual([{ ...draft, kind: "reservation" }]);
    expect(draft.shipping).toBe(790);
  });
});

describe("allocateReservation (F-060 D-8)", () => {
  const draft = draftOf({ amount_total: 1590, line_items: { data: [reserved(), packaging] } });

  it("a product without units waits; one with them is assigned", () => {
    expect(allocateReservation(draft, [false, true])).toMatchObject({
      status: "reserved",
      refund: 0,
      lines: [{ status: "reserved" }, { status: "allocated" }],
    });
    expect(allocateReservation(draft, [true, true]).lines[0]?.status).toBe("allocated");
  });

  it("a packaging that ran out is refunded", () => {
    expect(allocateReservation(draft, [false, false])).toMatchObject({
      refund: 300,
      lines: [{ refundedAmount: 0 }, { status: "refunded", refundedAmount: 300 }],
    });
  });
});

describe("orderDraft: lines of «Ofertas» (F-014 D-13)", () => {
  it("reads the pool of a product line, and never of the packaging", () => {
    const draft = draftOf({
      line_items: {
        data: [
          item({ kind: "product", variant: "7", original: "1000", pool: "offer" }, 800, 2),
          item({ kind: "product", variant: "9", original: "500", pool: "normal" }, 500, 1, "Crema"),
          item({ kind: "packaging", variant: "20", pool: "offer" }, 300, 1, "Packaging: Caja"),
        ],
      },
      amount_total: 3190,
    });
    expect(draft.lines.map((line) => [line.variantId, line.offer])).toEqual([
      [7, true],
      [9, false],
      [20, false],
    ]);
  });
});
