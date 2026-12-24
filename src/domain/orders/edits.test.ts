import { describe, expect, it } from "vitest";

import { resolveShippingRules } from "@/domain/shipping/shipping";
import {
  editableLine,
  editBlocker,
  type CatalogVariant,
  type EditAddress,
  type EditInput,
  type EditLine,
  type OrderForEdit,
  parseEdit,
  planEdit,
  paymentExpiry,
  paymentView,
  blocksOrder,
  PENDING_PAYMENT_MESSAGE,
  settle,
  STRIPE_MINIMUM,
} from "./edits";

const REQUEST = "123e4567-e89b-42d3-a456-426614174000";

const address: EditAddress = {
  shippingName: "Ana Test",
  addressLine1: "Bahnhofstrasse 1",
  addressLine2: "",
  postalCode: "8001",
  city: "Zürich",
  state: "",
  country: "CH",
  phone: "",
  company: "",
};

const line = (overrides: Partial<EditLine> = {}): EditLine => ({
  id: "l1",
  name: "Tisane",
  sku: "TIS-1",
  kind: "product",
  status: "allocated",
  quantity: 2,
  unitPrice: 900,
  originalPrice: 1000,
  refundedQuantity: 0,
  variantId: 11,
  ...overrides,
});

/** Two products (2 × 9 + 1 × 20 CHF), 1 CHF packaging and 7 CHF shipping. */
const order = (overrides: Partial<OrderForEdit> = {}): OrderForEdit => ({
  status: "paid",
  subtotal: 4000,
  discount: 200,
  shipping: 700,
  total: 3800 + 100 + 700,
  openExchange: false,
  address,
  lines: [
    line(),
    line({
      id: "l2",
      name: "Thé",
      sku: "THE-1",
      quantity: 1,
      unitPrice: 2000,
      originalPrice: 2000,
      variantId: 12,
    }),
    line({
      id: "p1",
      name: "Bolsa",
      sku: "PKG",
      kind: "packaging",
      quantity: 1,
      unitPrice: 100,
      originalPrice: 100,
      variantId: 90,
    }),
  ],
  ...overrides,
});

const rules = resolveShippingRules({
  zones: [
    { name: "Suiza", countries: ["CH"], rate: 7, freeShippingThreshold: 50 },
    { name: "UE", countries: ["DE", "FR"], rate: 15, freeShippingThreshold: null },
  ],
  freeShippingThreshold: null,
  blockedCountries: ["FR"],
});

const variant = (overrides: Partial<CatalogVariant> = {}): CatalogVariant => ({
  variantId: 13,
  sku: "NEW-1",
  name: "Nuevo",
  price: 1500,
  unitPrice: 1200,
  ...overrides,
});

const catalog = new Map([["NEW-1", variant()]]);

const edit = (overrides: Partial<EditInput> = {}): EditInput => ({
  requestId: REQUEST,
  address: null,
  remove: [],
  add: [],
  toCard: false,
  ...overrides,
});

const errorsOf = (result: ReturnType<typeof planEdit>) => (result.ok ? [] : result.errors);
const planOf = (result: ReturnType<typeof planEdit>) => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.plan;
};

describe("F-042 CA-1: what can be edited", () => {
  it("allows paid, preparing and reserved orders only", () => {
    expect(editBlocker(order())).toBeNull();
    expect(editBlocker(order({ status: "preparing" }))).toBeNull();
    expect(editBlocker(order({ status: "reserved" }))).toBeNull();
    expect(editBlocker(order({ status: "shipped" }))).toMatch(/pagados/);
  });

  it("D-11: refuses an order with a payment of an earlier edit still open", () => {
    expect(editBlocker(order({ pendingPayment: true }))).toBe(PENDING_PAYMENT_MESSAGE);
    expect(blocksOrder("pending")).toBe(true);
    expect(blocksOrder("stuck")).toBe(true);
    expect(blocksOrder("paid")).toBe(false);
    expect(blocksOrder("expired")).toBe(false);
    expect(blocksOrder("closed")).toBe(false);
  });

  it("refuses an order with an open exchange (plan D-1)", () => {
    expect(editBlocker(order({ openExchange: true }))).toMatch(/cambio abierto/);
  });

  it("refuses an order with no product line left to ship", () => {
    const lines = order().lines.map((item) => ({ ...item, status: "shipped" as const }));
    expect(editBlocker(order({ lines }))).toMatch(/sin enviar/);
  });

  it("only product lines that are allocated and not refunded in part are editable", () => {
    expect(editableLine(line())).toBe(true);
    expect(editableLine(line({ kind: "packaging" }))).toBe(false);
    expect(editableLine(line({ status: "shipped" }))).toBe(false);
    expect(editableLine(line({ refundedQuantity: 1 }))).toBe(false);
  });
});

describe("F-042: the form", () => {
  it("reads removals, additions, the address and the card choice", () => {
    const result = parseEdit({
      requestId: REQUEST,
      address: { ...address, country: " de ", addressLine2: 5 },
      remove: [{ lineId: "l1", quantity: "1" }, { lineId: "l2", quantity: 0 }, "junk"],
      add: [
        { sku: " NEW-1 ", quantity: 2 },
        { sku: "", quantity: "" },
      ],
      toCard: true,
    });
    expect(result).toEqual({
      ok: true,
      edit: {
        requestId: REQUEST,
        address: { ...address, country: "DE", addressLine2: "" },
        remove: [{ lineId: "l1", quantity: 1 }],
        add: [{ sku: "NEW-1", quantity: 2 }],
        toCard: true,
      },
    });
  });

  it("takes no address, no lists and no card choice as nothing to change there", () => {
    expect(parseEdit({ requestId: REQUEST, remove: "x" })).toEqual({
      ok: true,
      edit: { requestId: REQUEST, address: null, remove: [], add: [], toCard: false },
    });
  });

  it("explains every wrong field", () => {
    const result = parseEdit({
      requestId: "nope",
      address: { country: "XX", city: "x".repeat(201) },
      remove: [
        { lineId: "", quantity: 1 },
        { lineId: "l1", quantity: -1 },
        { lineId: "l1", quantity: null },
      ],
      add: [
        { sku: "", quantity: 1 },
        { sku: "A", quantity: 0 },
        { sku: "B", quantity: 100 },
        { sku: "C", quantity: 1.5 },
      ],
    });
    expect(result.ok).toBe(false);
    const paths = result.ok ? [] : result.errors.map((error) => error.path);
    expect(paths).toEqual([
      "requestId",
      "address.shippingName",
      "address.addressLine1",
      "address.postalCode",
      "address.city",
      "address.country",
      "remove",
      "remove",
      "remove",
      "add",
      "add",
      "add",
      "add",
    ]);
  });

  it("caps how many products one edit adds", () => {
    const add = Array.from({ length: 21 }, (_, index) => ({ sku: `S${index}`, quantity: 1 }));
    const result = parseEdit({ requestId: REQUEST, add });
    expect(result.ok ? [] : result.errors).toEqual([
      { path: "add", message: "Como mucho 20 productos nuevos." },
    ]);
  });
});

describe("F-042 CA-2, CA-3, plan D-2, D-3: the plan", () => {
  it("removes a unit at what was charged for it and keeps the shipping", () => {
    const plan = planOf(
      planEdit(order(), edit({ remove: [{ lineId: "l1", quantity: 1 }] }), catalog, rules),
    );
    expect(plan.removed).toEqual([
      {
        lineId: "l1",
        name: "Tisane",
        sku: "TIS-1",
        variantId: 11,
        quantity: 1,
        remaining: 1,
        amount: 900,
        original: 1000,
      },
    ]);
    expect(plan).toMatchObject({
      address: null,
      added: [],
      zone: "Suiza",
      subtotal: 3000,
      discount: 100,
      shippingBefore: 700,
      shippingAfter: 700,
      totalBefore: 4600,
      totalAfter: 3700,
      difference: -900,
    });
  });

  it("adds a product at today's price, merging the same SKU twice", () => {
    const plan = planOf(
      planEdit(
        order(),
        edit({
          add: [
            { sku: "NEW-1", quantity: 1 },
            { sku: "NEW-1", quantity: 1 },
          ],
        }),
        catalog,
        rules,
      ),
    );
    expect(plan.added).toEqual([
      {
        variantId: 13,
        sku: "NEW-1",
        name: "Nuevo",
        quantity: 2,
        unitPrice: 1200,
        originalPrice: 1500,
      },
    ]);
    // 38 + 24 = 62 CHF of products: past the 50 CHF threshold, so shipping becomes free.
    expect(plan).toMatchObject({
      subtotal: 7000,
      discount: 800,
      shippingAfter: 0,
      difference: 2400 - 700,
    });
  });

  it("substitutes: removes a line whole and adds another", () => {
    const plan = planOf(
      planEdit(
        order(),
        edit({ remove: [{ lineId: "l2", quantity: 1 }], add: [{ sku: "NEW-1", quantity: 1 }] }),
        catalog,
        rules,
      ),
    );
    expect(plan.removed[0]).toMatchObject({ lineId: "l2", remaining: 0, amount: 2000 });
    expect(plan.difference).toBe(1200 - 2000);
  });

  it("requotes the shipping for a new country (CA-2)", () => {
    const plan = planOf(
      planEdit(
        order(),
        edit({ address: { ...address, country: "DE", city: "Berlin" } }),
        catalog,
        rules,
      ),
    );
    expect(plan.address).toEqual({
      before: address,
      after: { ...address, country: "DE", city: "Berlin" },
    });
    expect(plan).toMatchObject({ zone: "UE", shippingAfter: 1500, difference: 800 });
  });

  it("keeps the shipping when only the street changes", () => {
    const plan = planOf(
      planEdit(
        order(),
        edit({ address: { ...address, addressLine2: "2. Stock" } }),
        catalog,
        rules,
      ),
    );
    expect(plan).toMatchObject({ zone: null, shippingAfter: 700, difference: 0 });
  });

  it("refuses a blocked country or one in no zone (CA-2)", () => {
    for (const country of ["FR", "US"]) {
      expect(
        errorsOf(planEdit(order(), edit({ address: { ...address, country } }), catalog, rules)),
      ).toEqual([{ path: "address.country", message: "No enviamos a ese país." }]);
    }
  });

  it("refuses an edit that changes nothing", () => {
    expect(errorsOf(planEdit(order(), edit({ address }), catalog, rules))).toEqual([
      { path: "status", message: "No hay nada que cambiar." },
    ]);
  });

  it("refuses an order that cannot be edited", () => {
    expect(errorsOf(planEdit(order({ status: "shipped" }), edit(), catalog, rules))[0]?.path).toBe(
      "status",
    );
  });

  it("refuses unknown, repeated, shipped or too many units, and unknown SKUs", () => {
    const lines = [...order().lines, line({ id: "l3", name: "Enviado", status: "shipped" })];
    const errors = errorsOf(
      planEdit(
        order({ lines }),
        edit({
          remove: [
            { lineId: "zz", quantity: 1 },
            { lineId: "l1", quantity: 3 },
            { lineId: "l1", quantity: 1 },
            { lineId: "l3", quantity: 1 },
          ],
          add: [{ sku: "GONE", quantity: 1 }],
        }),
        catalog,
        rules,
      ),
    );
    expect(errors.map((error) => error.message)).toEqual([
      "Una de las líneas no es de este pedido.",
      "De «Tisane» hay 2 unidades en el pedido.",
      "Una de las líneas no es de este pedido.",
      "«Enviado» ya se envió o se reembolsó: no se puede quitar.",
      "No hay ningún producto a la venta con el SKU «GONE».",
    ]);
  });

  it("refuses removing every product: that is a refund", () => {
    const errors = errorsOf(
      planEdit(
        order(),
        edit({
          remove: [
            { lineId: "l1", quantity: 2 },
            { lineId: "l2", quantity: 1 },
          ],
        }),
        catalog,
        rules,
      ),
    );
    expect(errors).toEqual([
      {
        path: "remove",
        message: "Quitar todos los productos no es una edición: reembolsa el pedido.",
      },
    ]);
  });

  it("counts shipped and partly refunded lines in the free-shipping base, but not refunded ones", () => {
    const lines = [
      line({ id: "l1", quantity: 1 }),
      line({ id: "s1", status: "shipped", quantity: 3, refundedQuantity: 1, unitPrice: 2000 }),
      line({ id: "r1", status: "refunded", quantity: 5, unitPrice: 2000 }),
    ];
    // Shipped: 2 × 20 = 40 CHF kept; removing the 9 CHF line leaves 40, under the 50 threshold.
    const plan = planOf(
      planEdit(
        order({ lines, shipping: 0 }),
        edit({ remove: [{ lineId: "l1", quantity: 1 }] }),
        catalog,
        rules,
      ),
    );
    expect(plan.shippingAfter).toBe(700);
  });
});

describe("F-042 CA-5, plan D-5, D-6: the difference", () => {
  it("settles nothing when the total does not change", () => {
    expect(settle(0, true, 1000)).toEqual({ kind: "none" });
  });

  it("CA-4, D-10: charges a dearer order, taking the customer's credit first", () => {
    expect(settle(500, false, 0)).toEqual({ kind: "charge", creditUsed: 0, due: 500, waived: 0 });
    expect(settle(500, false, 0, 200)).toEqual({
      kind: "charge",
      creditUsed: 200,
      due: 300,
      waived: 0,
    });
    expect(settle(500, false, 0, 900)).toEqual({
      kind: "charge",
      creditUsed: 500,
      due: 0,
      waived: 0,
    });
    expect(settle(500, true, 0, -5)).toEqual({
      kind: "charge",
      creditUsed: 0,
      due: 500,
      waived: 0,
    });
  });

  it("D-10: a rest under Stripe's minimum is not charged", () => {
    expect(settle(STRIPE_MINIMUM - 1, false, 0)).toEqual({
      kind: "charge",
      creditUsed: 0,
      due: 0,
      waived: STRIPE_MINIMUM - 1,
    });
    expect(settle(500, false, 0, 470)).toEqual({
      kind: "charge",
      creditUsed: 470,
      due: 0,
      waived: 30,
    });
    expect(settle(STRIPE_MINIMUM, false, 0).kind).toBe("charge");
  });

  it("gives a cheaper order's difference back as credit by default", () => {
    expect(settle(-900, false, 5000)).toEqual({ kind: "refund", card: 0, credit: 900 });
  });

  it("gives it back to the card when asked, up to what the card has left", () => {
    expect(settle(-900, true, 5000)).toEqual({ kind: "refund", card: 900, credit: 0 });
    expect(settle(-900, true, 400)).toEqual({ kind: "refund", card: 400, credit: 500 });
    expect(settle(-900, true, -10)).toEqual({ kind: "refund", card: 0, credit: 900 });
  });
});

describe("F-042 CA-4, plan D-12, D-14: the payment link", () => {
  const now = new Date("2026-12-21T10:00:00Z");

  it("lasts 7 days", () => {
    expect(paymentExpiry(now).toISOString()).toBe("2026-12-28T10:00:00.000Z");
  });

  it("is payable while pending and not expired", () => {
    const expiresAt = paymentExpiry(now);
    expect(paymentView(null, now)).toBe("missing");
    expect(paymentView({ status: "pending", expiresAt }, now)).toBe("payable");
    expect(paymentView({ status: "pending", expiresAt }, expiresAt)).toBe("expired");
    expect(paymentView({ status: "paid", expiresAt }, expiresAt)).toBe("paid");
    expect(paymentView({ status: "expired", expiresAt }, now)).toBe("expired");
    expect(paymentView({ status: "closed", expiresAt }, now)).toBe("expired");
  });
});

describe("a reservation waiting for stock (F-060 D-11)", () => {
  const rules = resolveShippingRules({
    zones: [{ name: "Schweiz", rate: 7, countries: ["CH", "DE"] }],
  });
  const reserved = order({
    status: "reserved",
    shipping: 0,
    lines: [line({ status: "reserved" })],
  });
  const edit = (overrides: Partial<EditInput>): EditInput => ({
    requestId: REQUEST,
    address: null,
    remove: [],
    add: [],
    toCard: false,
    ...overrides,
  });

  it("changes its address without charging the shipping the shop pays", () => {
    expect(editBlocker(reserved)).toBeNull();
    const result = planEdit(
      reserved,
      edit({ address: { ...address, addressLine1: "Bahnhofstrasse 2" } }),
      new Map(),
      rules,
    );
    expect(result.ok && result.plan.difference).toBe(0);
    expect(result.ok && result.plan.shippingAfter).toBe(0);
  });

  it.each([
    [{ remove: [{ lineId: "l1", quantity: 1 }] }, "status"],
    [{ add: [{ sku: "X", quantity: 1 }] }, "status"],
    [{ address: { ...address, country: "DE" } }, "address.country"],
  ] as [Partial<EditInput>, string][])("refuses anything else: %j", (change, path) => {
    const result = planEdit(reserved, edit(change), new Map(), rules);
    expect(!result.ok && result.errors.map((error) => error.path)).toEqual([path]);
  });
});
