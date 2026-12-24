/**
 * Checkout rules (F-032). Pure: the server reads the cart, the catalogue and Stripe, and these
 * functions decide whether the cart can be paid, what the Stripe session holds and what a session
 * that came back means. Amounts are Rappen, always from the server (constitution IV).
 */

import { createHash } from "node:crypto";

import type Stripe from "stripe";

export type CheckoutLocale = "en" | "de" | "es";

/* -------------------------------------------------------------------------------------------- */
/* CA-1: can this cart be paid?                                                                  */
/* -------------------------------------------------------------------------------------------- */

export type CheckoutProblem =
  /** Nothing to pay for. */
  | "empty"
  /** A line is unavailable, sold out, clamped to the stock or its price changed. */
  | "lines"
  /** No country, or one the shop no longer ships to. */
  | "country"
  /** The chosen packaging is no longer offered. */
  | "packaging"
  /** F-060 CA-5: a reservation needs a signed-in customer. */
  | "account";

export interface CheckoutCheck {
  lines: readonly {
    status: "ok" | "clamped" | "soldOut" | "unavailable";
    previousPrice: number | null;
    reserve?: true;
    /** F-060 D-2: it was a reservation and is bought normally now. */
    restocked?: true;
  }[];
  /** F-060 CA-5: whether a customer with a verified email is signed in. */
  signedIn?: boolean;
  /** The cart's own country choice. */
  country: "none" | "ok" | "removed";
  /** Whether shipping could be quoted for the country the summary used. */
  quoted: boolean;
  packaging: "none" | "chosen" | "removed";
}

/** CA-1: why the customer goes back to the cart instead of paying. Empty = pay. */
export function checkoutProblems(check: CheckoutCheck): CheckoutProblem[] {
  const problems: CheckoutProblem[] = [];
  if (check.lines.length === 0) problems.push("empty");
  if (
    check.lines.some(
      (line) => line.status !== "ok" || line.previousPrice !== null || line.restocked,
    )
  ) {
    problems.push("lines");
  }
  if (check.country === "removed" || !check.quoted) problems.push("country");
  if (check.packaging === "removed") problems.push("packaging");
  if (!check.signedIn && check.lines.some((line) => line.reserve)) problems.push("account");
  return problems;
}

/* -------------------------------------------------------------------------------------------- */
/* CA-2…CA-5: the Stripe session                                                                 */
/* -------------------------------------------------------------------------------------------- */

export interface CheckoutLine {
  variantId: number;
  name: string;
  /** "50 ml · Lavanda", with the offer's or the reservation's date, or null. */
  detail: string | null;
  /** F-060: "50 ml · Lavanda" alone, only on a reservation. */
  variant?: string | null;
  quantity: number;
  /** Rappen the customer pays per unit (promotion applied). */
  price: number;
  /** Rappen per unit before the promotion. */
  original: number;
  promotionId: number | null;
  /** F-014 D-13: sold from the lots on offer. */
  offer?: boolean;
  /** F-060 D-8: a reservation, with the latest day the customer was promised (`YYYY-MM-DD`). */
  reservedUntil?: string;
}

export interface CheckoutPackaging {
  variantId: number;
  name: string;
  /** Rappen, may be 0. */
  price: number;
}

export interface CheckoutInput {
  lines: readonly CheckoutLine[];
  packaging: CheckoutPackaging | null;
  shipping: { zone: string; charged: number };
  /** ISO 3166-1 alpha-2: the only country Stripe accepts an address in (D-4). */
  country: string;
  locale: CheckoutLocale;
  /** F-060 D-3: with reservations, the account's verified email, which Stripe does not let change. */
  customerEmail?: string;
  /** This shop's origin: a Stripe account shared by several environments tells them apart. */
  site: string;
  fingerprint: string;
  /** Where Stripe sends the customer back; holds `{CHECKOUT_SESSION_ID}`. */
  returnUrl: string;
  /** Unix seconds (D-5). */
  expiresAt: number;
  labels: {
    shipping: string;
    company: string;
    vatId: string;
    phone: string;
    /** F-045: the name of the credit's coupon, which Stripe shows as a discount line. */
    credit?: string;
  };
  /**
   * F-045 CA-4: the signed-in customer's credit this purchase uses, or null. `coupon` is the
   * one-use Stripe coupon of that amount, made just before the session.
   */
  credit?: CheckoutCredit | null;
}

export interface CheckoutCredit {
  /** The ledger's email: the account's, which is also the order's. */
  email: string;
  /** Rappen, > 0. */
  amount: number;
  coupon?: string;
}

/** Tags our sessions in the Stripe Dashboard. */
export const INTEGRATION_IDENTIFIER = "sijou_embedded_kqzvhtwm";

export const CUSTOM_FIELDS = { company: "company", vatId: "vatid", phone: "phone" } as const;

/** Stripe allows 50 characters in a custom field label and 250 in a product name. */
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

type Params = Stripe.Checkout.SessionCreateParams;

/**
 * CA-2…CA-5: the body of `checkout.sessions.create`. CHF, amounts from the server, the shop's own
 * shipping rate, one country, three optional fields. No `payment_method_types`: the methods are
 * switched on in the Stripe Dashboard (CA-3, D-3). Each line carries what F-033 needs to build the
 * order: the variant, its price before the promotion and the promotion.
 */
export function sessionParams(input: CheckoutInput): Params {
  const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = input.lines.map((line) => ({
    quantity: line.quantity,
    price_data: {
      currency: "chf",
      unit_amount: line.price,
      product_data: {
        name: clip(line.detail ? `${line.name} · ${line.detail}` : line.name, 250),
        metadata: {
          kind: "product",
          variant: String(line.variantId),
          original: String(line.original),
          ...(line.promotionId === null ? {} : { promotion: String(line.promotionId) }),
          ...(line.offer ? { pool: "offer" } : {}),
          ...(line.reservedUntil
            ? {
                pool: "reserve",
                until: line.reservedUntil,
                // The order keeps the name without the date, which it has apart.
                name: clip(line.variant ? `${line.name} · ${line.variant}` : line.name, 250),
              }
            : {}),
        },
      },
    },
  }));
  // A free packaging cannot be a Stripe line (no zero amounts): the session's metadata names it.
  if (input.packaging && input.packaging.price > 0) {
    line_items.push({
      quantity: 1,
      price_data: {
        currency: "chf",
        unit_amount: input.packaging.price,
        product_data: {
          name: clip(input.packaging.name, 250),
          metadata: {
            kind: "packaging",
            variant: String(input.packaging.variantId),
            original: String(input.packaging.price),
          },
        },
      },
    });
  }

  // F-045 D-9: a Stripe coupon does not reach the shipping rate, so with credit the shipping is
  // a line of its own and the credit can cover it too.
  const credit = input.credit && input.credit.amount > 0 ? input.credit : null;
  if (credit && input.shipping.charged > 0) {
    line_items.push({
      quantity: 1,
      price_data: {
        currency: "chf",
        unit_amount: input.shipping.charged,
        product_data: {
          name: clip(input.shipping.zone || input.labels.shipping, 250),
          metadata: { kind: "shipping" },
        },
      },
    });
  }

  const optionalText = (
    key: string,
    label: string,
  ): Stripe.Checkout.SessionCreateParams.CustomField => ({
    key,
    type: "text",
    optional: true,
    label: { type: "custom", custom: clip(label, 50) },
  });

  return {
    mode: "payment",
    ui_mode: "embedded_page",
    integration_identifier: INTEGRATION_IDENTIFIER,
    locale: input.locale,
    line_items,
    shipping_address_collection: {
      allowed_countries: [input.country],
    },
    ...(credit
      ? {
          discounts: credit.coupon ? [{ coupon: credit.coupon }] : [],
          customer_email: credit.email,
        }
      : {
          shipping_options: [
            {
              shipping_rate_data: {
                type: "fixed_amount",
                display_name: clip(input.shipping.zone || input.labels.shipping, 100),
                fixed_amount: { amount: input.shipping.charged, currency: "chf" },
              },
            },
          ],
          ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
        }),
    custom_fields: [
      optionalText(CUSTOM_FIELDS.company, input.labels.company),
      optionalText(CUSTOM_FIELDS.vatId, input.labels.vatId),
      optionalText(CUSTOM_FIELDS.phone, input.labels.phone),
    ],
    client_reference_id: input.fingerprint,
    metadata: {
      cart: input.fingerprint,
      site: input.site,
      locale: input.locale,
      country: input.country,
      zone: clip(input.shipping.zone, 100),
      packaging: input.packaging ? String(input.packaging.variantId) : "",
      ...(credit ? { credit: String(credit.amount), credit_email: credit.email } : {}),
    },
    return_url: input.returnUrl,
    expires_at: input.expiresAt,
  };
}

/** What the customer is charged, in Rappen: the session's `amount_total` must equal it. */
export function chargedTotal(
  input: Pick<CheckoutInput, "lines" | "packaging" | "shipping" | "credit">,
): number {
  return orderTotal(input) - (input.credit?.amount ?? 0);
}

/** What the order is worth, in Rappen, before any credit (F-045). */
export function orderTotal(input: Pick<CheckoutInput, "lines" | "packaging" | "shipping">): number {
  const goods = input.lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  return goods + (input.packaging?.price ?? 0) + input.shipping.charged;
}

/** D-5: Stripe's minimum session lifetime is 30 minutes; a minute more keeps clear of it. */
export const SESSION_SECONDS = 31 * 60;

/**
 * D-5: the same cart gives the same fingerprint, any change gives another. A session opened for
 * a cart is only used while the cart still has its fingerprint.
 */
export function cartFingerprint(
  input: Pick<
    CheckoutInput,
    "lines" | "packaging" | "shipping" | "country" | "locale" | "customerEmail"
  >,
): string {
  const canonical = JSON.stringify([
    [...input.lines]
      .sort(
        (a, b) =>
          a.variantId - b.variantId ||
          Number(a.offer ?? 0) - Number(b.offer ?? 0) ||
          Number(Boolean(a.reservedUntil)) - Number(Boolean(b.reservedUntil)),
      )
      .map((line) => {
        const own = [line.variantId, line.quantity, line.price, line.original, line.promotionId];
        if (line.reservedUntil) return [...own, "reserve", line.reservedUntil];
        return line.offer ? [...own, "offer"] : own;
      }),
    input.packaging ? [input.packaging.variantId, input.packaging.price] : null,
    [input.shipping.zone, input.shipping.charged],
    input.country,
    input.locale,
    // F-060 D-3: another customer never pays with the first one's email.
    ...(input.customerEmail ? [input.customerEmail] : []),
  ]);
  return createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

/* -------------------------------------------------------------------------------------------- */
/* CA-7, CA-8: a session that came back                                                          */
/* -------------------------------------------------------------------------------------------- */

export type CheckoutOutcome =
  /** Paid: the confirmation shows the order. */
  | "paid"
  /** Completed with a delayed payment method: the money is on its way. */
  | "processing"
  /** Not finished: the customer goes back to the cart, intact. */
  | "open"
  | "expired";

export function returnOutcome(session: {
  status: string | null;
  payment_status: string;
}): CheckoutOutcome {
  if (session.status === "complete") {
    return session.payment_status === "unpaid" ? "processing" : "paid";
  }
  return session.status === "expired" ? "expired" : "open";
}

/** "ana@example.com" → "a•••@example.com": the confirmation's URL is not a secret (plan). */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  return `${email[0]}•••${email.slice(at)}`;
}
