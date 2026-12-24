import { describe, expect, it } from "vitest";

import {
  cartFingerprint,
  chargedTotal,
  type CheckoutInput,
  checkoutProblems,
  CUSTOM_FIELDS,
  maskEmail,
  orderTotal,
  returnOutcome,
  sessionParams,
} from "./checkout";

const ok = { status: "ok", previousPrice: null } as const;

const input = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  lines: [
    {
      variantId: 7,
      name: "Crema de día",
      detail: "50 ml",
      quantity: 2,
      price: 1990,
      original: 2490,
      promotionId: 3,
    },
    {
      variantId: 4,
      name: "Jabón",
      detail: null,
      quantity: 1,
      price: 900,
      original: 900,
      promotionId: null,
    },
  ],
  packaging: null,
  shipping: { zone: "Suiza", charged: 850 },
  country: "CH",
  locale: "es",
  site: "https://shop.test",
  fingerprint: "f".repeat(32),
  returnUrl: "https://shop.test/api/checkout/return?session_id={CHECKOUT_SESSION_ID}",
  expiresAt: 1_800_000_000,
  labels: { shipping: "Envío", company: "Empresa", vatId: "IVA", phone: "Teléfono" },
  ...over,
});

describe("checkoutProblems (CA-1)", () => {
  const base = { lines: [ok], country: "ok", quoted: true, packaging: "none" } as const;

  it("lets a cart that is as the customer saw it through", () => {
    expect(checkoutProblems(base)).toEqual([]);
    expect(checkoutProblems({ ...base, country: "none", packaging: "chosen" })).toEqual([]);
  });

  it("CA-1: an empty cart", () => {
    expect(checkoutProblems({ ...base, lines: [] })).toEqual(["empty"]);
  });

  it("CA-1: a line that changed: unavailable, sold out, clamped or repriced", () => {
    for (const status of ["unavailable", "soldOut", "clamped"] as const) {
      expect(checkoutProblems({ ...base, lines: [ok, { status, previousPrice: null }] })).toEqual([
        "lines",
      ]);
    }
    expect(checkoutProblems({ ...base, lines: [{ status: "ok", previousPrice: 1000 }] })).toEqual([
      "lines",
    ]);
  });

  it("CA-1: a country the shop stopped shipping to, or no quote", () => {
    expect(checkoutProblems({ ...base, country: "removed" })).toEqual(["country"]);
    expect(checkoutProblems({ ...base, quoted: false })).toEqual(["country"]);
  });

  it("CA-1: a packaging no longer offered, together with other problems", () => {
    expect(
      checkoutProblems({ lines: [], country: "removed", quoted: false, packaging: "removed" }),
    ).toEqual(["empty", "country", "packaging"]);
  });
});

describe("sessionParams (CA-2…CA-5)", () => {
  it("CA-2: CHF lines at the server's price, with what the order needs in metadata", () => {
    const params = sessionParams(input());
    expect(params.mode).toBe("payment");
    expect(params.ui_mode).toBe("embedded_page");
    expect(params.locale).toBe("es");
    expect(params.line_items).toEqual([
      {
        quantity: 2,
        price_data: {
          currency: "chf",
          unit_amount: 1990,
          product_data: {
            name: "Crema de día · 50 ml",
            metadata: { kind: "product", variant: "7", original: "2490", promotion: "3" },
          },
        },
      },
      {
        quantity: 1,
        price_data: {
          currency: "chf",
          unit_amount: 900,
          product_data: {
            name: "Jabón",
            metadata: { kind: "product", variant: "4", original: "900" },
          },
        },
      },
    ]);
    expect(params.return_url).toContain("{CHECKOUT_SESSION_ID}");
    expect(params.expires_at).toBe(1_800_000_000);
    expect(params.client_reference_id).toBe("f".repeat(32));
    expect(params.metadata).toEqual({
      cart: "f".repeat(32),
      site: "https://shop.test",
      locale: "es",
      country: "CH",
      zone: "Suiza",
      packaging: "",
    });
  });

  it("CA-3, D-3: never fixes the payment methods in code", () => {
    expect(sessionParams(input())).not.toHaveProperty("payment_method_types");
  });

  it("CA-4, D-4: one country, the cart's, and the shop's own shipping rate", () => {
    const params = sessionParams(input());
    expect(params.shipping_address_collection).toEqual({ allowed_countries: ["CH"] });
    expect(params.shipping_options).toEqual([
      {
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: "Suiza",
          fixed_amount: { amount: 850, currency: "chf" },
        },
      },
    ]);
  });

  it("CA-4: free shipping is a rate of 0; a zone without a name uses the label", () => {
    const params = sessionParams(input({ shipping: { zone: "", charged: 0 } }));
    expect(params.shipping_options?.[0]?.shipping_rate_data).toMatchObject({
      display_name: "Envío",
      fixed_amount: { amount: 0, currency: "chf" },
    });
  });

  it("CA-4, CA-5, D-9: company, VAT number and phone are optional fields", () => {
    const fields = sessionParams(input()).custom_fields ?? [];
    expect(fields.map((field) => field.key)).toEqual([
      CUSTOM_FIELDS.company,
      CUSTOM_FIELDS.vatId,
      CUSTOM_FIELDS.phone,
    ]);
    expect(fields.every((field) => field.optional === true && field.type === "text")).toBe(true);
    expect(fields[0]?.label).toEqual({ type: "custom", custom: "Empresa" });
  });

  it("F-016: a paid packaging is one more line; a free one only goes in the metadata", () => {
    const paid = sessionParams(
      input({ packaging: { variantId: 9, name: "Packaging: Caja", price: 350 } }),
    );
    expect(paid.line_items).toHaveLength(3);
    expect(paid.line_items?.[2]).toEqual({
      quantity: 1,
      price_data: {
        currency: "chf",
        unit_amount: 350,
        product_data: {
          name: "Packaging: Caja",
          metadata: { kind: "packaging", variant: "9", original: "350" },
        },
      },
    });
    expect(paid.metadata?.packaging).toBe("9");

    const free = sessionParams(
      input({ packaging: { variantId: 9, name: "Packaging: Papel", price: 0 } }),
    );
    expect(free.line_items).toHaveLength(2);
    expect(free.metadata?.packaging).toBe("9");
  });

  it("clips names and labels to Stripe's limits", () => {
    const params = sessionParams(
      input({
        lines: [{ ...input().lines[0]!, name: "x".repeat(300), detail: null }],
        labels: { ...input().labels, company: "y".repeat(80) },
      }),
    );
    expect(params.line_items?.[0]?.price_data?.product_data?.name).toHaveLength(250);
    const label = params.custom_fields?.[0]?.label.custom;
    expect(label).toHaveLength(50);
    expect(label?.endsWith("…")).toBe(true);
  });
});

describe("sessionParams with store credit (F-045 CA-4)", () => {
  const credit = { email: "ana@example.test", amount: 1200, coupon: "co_1" };

  it("applies the one-use coupon, locks the account's email and names the credit", () => {
    const params = sessionParams(input({ credit }));
    expect(params.discounts).toEqual([{ coupon: "co_1" }]);
    expect(params.customer_email).toBe("ana@example.test");
    expect(params.metadata).toMatchObject({ credit: "1200", credit_email: "ana@example.test" });
  });

  it("D-9: charges the shipping as a line, so the credit can cover it", () => {
    const params = sessionParams(input({ credit }));
    expect(params).not.toHaveProperty("shipping_options");
    expect(params.line_items?.at(-1)).toEqual({
      quantity: 1,
      price_data: {
        currency: "chf",
        unit_amount: 850,
        product_data: { name: "Suiza", metadata: { kind: "shipping" } },
      },
    });
    const free = sessionParams(input({ credit, shipping: { zone: "", charged: 0 } }));
    expect(free.line_items).toHaveLength(2);
    const unnamed = sessionParams(input({ credit, shipping: { zone: "", charged: 500 } }));
    expect(unnamed.line_items?.at(-1)?.price_data?.product_data?.name).toBe("Envío");
  });

  it("without a coupon yet, or with no credit, is a plain session", () => {
    expect(sessionParams(input({ credit: { ...credit, coupon: undefined } })).discounts).toEqual(
      [],
    );
    const none = sessionParams(input({ credit: { ...credit, amount: 0 } }));
    expect(none).not.toHaveProperty("discounts");
    expect(none.metadata).not.toHaveProperty("credit");
  });

  it("charges the total minus the credit", () => {
    expect(chargedTotal(input({ credit }))).toBe(2 * 1990 + 900 + 850 - 1200);
    expect(orderTotal(input({ credit }))).toBe(2 * 1990 + 900 + 850);
  });
});

describe("chargedTotal", () => {
  it("lines + packaging + shipping, in Rappen", () => {
    expect(chargedTotal(input())).toBe(2 * 1990 + 900 + 850);
    expect(chargedTotal(input({ packaging: { variantId: 9, name: "Caja", price: 350 } }))).toBe(
      2 * 1990 + 900 + 350 + 850,
    );
  });
});

describe("cartFingerprint (D-5)", () => {
  it("is the same for the same cart, whatever the order of its lines", () => {
    const a = cartFingerprint(input());
    const b = cartFingerprint(input({ lines: [...input().lines].reverse() }));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("changes with a quantity, a price, the packaging, the shipping, the country or the language", () => {
    const base = cartFingerprint(input());
    const [first, second] = input().lines as [
      CheckoutInput["lines"][number],
      CheckoutInput["lines"][number],
    ];
    const variants: Partial<CheckoutInput>[] = [
      { lines: [{ ...first, quantity: 3 }, second] },
      { lines: [{ ...first, price: 2000 }, second] },
      { packaging: { variantId: 9, name: "Caja", price: 350 } },
      { shipping: { zone: "Suiza", charged: 0 } },
      { country: "LI" },
      { locale: "de" },
    ];
    for (const over of variants) expect(cartFingerprint(input(over))).not.toBe(base);
  });
});

describe("returnOutcome (CA-7, CA-8)", () => {
  it("CA-7: complete and paid", () => {
    expect(returnOutcome({ status: "complete", payment_status: "paid" })).toBe("paid");
    expect(returnOutcome({ status: "complete", payment_status: "no_payment_required" })).toBe(
      "paid",
    );
  });

  it("CA-7: complete with the money on its way", () => {
    expect(returnOutcome({ status: "complete", payment_status: "unpaid" })).toBe("processing");
  });

  it("CA-8: not finished", () => {
    expect(returnOutcome({ status: "open", payment_status: "unpaid" })).toBe("open");
    expect(returnOutcome({ status: null, payment_status: "unpaid" })).toBe("open");
    expect(returnOutcome({ status: "expired", payment_status: "unpaid" })).toBe("expired");
  });
});

describe("maskEmail", () => {
  it("keeps the first letter and the domain", () => {
    expect(maskEmail("ana@example.com")).toBe("a•••@example.com");
  });

  it("gives nothing for no email or a broken one", () => {
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail(undefined)).toBeNull();
    expect(maskEmail("")).toBeNull();
    expect(maskEmail("@example.com")).toBeNull();
    expect(maskEmail("nobody")).toBeNull();
  });
});

describe("F-014 D-13: an offer line", () => {
  const offer = {
    variantId: 4,
    name: "Jabón",
    detail: "Oferta · caduca el 3 ene 2027",
    quantity: 1,
    price: 630,
    original: 900,
    promotionId: null,
    offer: true,
  };

  it("tells the webhook its pool in the Stripe line", () => {
    const params = sessionParams(input({ lines: [...input().lines, offer] }));
    const product = params.line_items?.at(-1)?.price_data?.product_data;
    expect(product?.name).toBe("Jabón · Oferta · caduca el 3 ene 2027");
    expect(product?.metadata).toEqual({
      kind: "product",
      variant: "4",
      original: "900",
      pool: "offer",
    });
    expect(params.line_items?.[0]?.price_data?.product_data?.metadata).not.toHaveProperty("pool");
  });

  it("changes the fingerprint and sorts beside the normal line of the same variant", () => {
    const normal = input().lines[1]!;
    const asOffer = { ...normal, offer: true };
    expect(cartFingerprint(input({ lines: [asOffer] }))).not.toBe(
      cartFingerprint(input({ lines: [normal] })),
    );
    expect(cartFingerprint(input({ lines: [normal, offer] }))).toBe(
      cartFingerprint(input({ lines: [offer, normal] })),
    );
  });
});

describe("reservations at the checkout (F-060)", () => {
  const reserved = {
    ...input().lines[1]!,
    detail: "100 g · Reserva · como muy tarde el 1 de abril",
    variant: "100 g",
    reservedUntil: "2027-04-01",
  };

  it("CA-5: asks for an account, only when something is reserved", () => {
    const check = { country: "ok", quoted: true, packaging: "none" } as const;
    const lines = [ok, { ...ok, reserve: true as const }];
    expect(checkoutProblems({ ...check, lines })).toEqual(["account"]);
    expect(checkoutProblems({ ...check, lines, signedIn: true })).toEqual([]);
    expect(checkoutProblems({ ...check, lines: [ok], signedIn: false })).toEqual([]);
  });

  it("D-2: a reservation that is a normal purchase now is a change to accept", () => {
    const lines = [{ ...ok, restocked: true as const }];
    expect(checkoutProblems({ lines, country: "ok", quoted: true, packaging: "none" })).toEqual([
      "lines",
    ]);
  });

  it("D-3, D-8: Stripe gets the date, the plain name and the account's email", () => {
    const params = sessionParams(input({ lines: [reserved], customerEmail: "ana@example.com" }));
    expect(params.customer_email).toBe("ana@example.com");
    expect(params.line_items?.[0]?.price_data?.product_data).toEqual({
      name: "Jabón · 100 g · Reserva · como muy tarde el 1 de abril",
      metadata: {
        kind: "product",
        variant: "4",
        original: "900",
        pool: "reserve",
        until: "2027-04-01",
        name: "Jabón · 100 g",
      },
    });
    const plain = sessionParams(input({ lines: [{ ...reserved, variant: null }] }));
    expect(plain.line_items?.[0]?.price_data?.product_data?.metadata).toMatchObject({
      name: "Jabón",
    });
    expect(plain).not.toHaveProperty("customer_email");
  });

  it("the date, the pool and the customer are part of the cart that is paid", () => {
    const normal = { ...reserved, reservedUntil: undefined };
    const prints = [
      input({ lines: [normal] }),
      input({ lines: [reserved] }),
      input({ lines: [{ ...reserved, reservedUntil: "2027-05-01" }] }),
      input({ lines: [reserved], customerEmail: "ana@example.com" }),
      input({ lines: [reserved], customerEmail: "eva@example.com" }),
      input({ lines: [normal, reserved] }),
    ].map(cartFingerprint);
    expect(new Set(prints).size).toBe(prints.length);
    expect(cartFingerprint(input({ lines: [reserved, normal] }))).toBe(prints.at(-1));
  });
});
