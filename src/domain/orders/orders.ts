/**
 * Order rules (F-033). Pure: the webhook reads Stripe and the database, these functions decide
 * what a Stripe event means, what the order holds and what is refunded when stock ran out.
 * Amounts are Rappen and come from Stripe, the source of truth for the money (constitution IV).
 */

import { isDay } from "@/domain/stock/lots";

/* -------------------------------------------------------------------------------------------- */
/* Order number                                                                                  */
/* -------------------------------------------------------------------------------------------- */

/** Approved in the spec: `SJ-2027-000123`. */
export function orderNumber(year: number, sequence: number): string {
  return `SJ-${year}-${String(sequence).padStart(6, "0")}`;
}

/** The year the shop is in (Europe/Zurich), which the order number carries. */
export function zurichYear(date: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric" }).format(date),
  );
}

/* -------------------------------------------------------------------------------------------- */
/* CA-3, CA-7: what an event asks for                                                            */
/* -------------------------------------------------------------------------------------------- */

export type EventAction =
  /** The money is in: create the order. */
  | "fulfil"
  /** A delayed payment failed: there is no order to cancel (plan D-7). */
  | "failed"
  | "ignore";

export const HANDLED_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  // F-043 CA-7: a refund made in Stripe's dashboard (or one of ours, already recorded).
  "charge.refunded",
] as const;

/**
 * CA-3, CA-7: `completed` only counts once paid (a delayed payment method completes the session
 * while still unpaid, and `async_payment_succeeded` follows when the money arrives).
 */
export function eventAction(event: { type: string; paymentStatus?: string | null }): EventAction {
  if (event.type === "checkout.session.async_payment_succeeded") return "fulfil";
  if (event.type === "checkout.session.async_payment_failed") return "failed";
  if (event.type === "checkout.session.completed") {
    return event.paymentStatus === "paid" || event.paymentStatus === "no_payment_required"
      ? "fulfil"
      : "ignore";
  }
  return "ignore";
}

/* -------------------------------------------------------------------------------------------- */
/* CA-3: the order, from what Stripe says was paid (plan D-1)                                    */
/* -------------------------------------------------------------------------------------------- */

export type LineKind = "product" | "packaging";

export interface DraftLine {
  kind: LineKind;
  variantId: number;
  /** As the customer saw it at the checkout. */
  name: string;
  quantity: number;
  /** Rappen per unit, paid. */
  unitPrice: number;
  /** Rappen per unit before the promotion. */
  originalPrice: number;
  promotionId: number | null;
  /** F-014 D-13: sold only from the lots on offer. */
  offer: boolean;
  /** F-060 D-8: reserved, and the latest day the customer was promised (`YYYY-MM-DD`). */
  reservedUntil?: string;
}

export interface OrderDraft {
  sessionId: string;
  paymentIntentId: string | null;
  email: string;
  locale: "en" | "de" | "es";
  /** Rappen. */
  subtotal: number;
  discount: number;
  packagingAmount: number;
  shipping: number;
  /** What the order is worth: lines + packaging + shipping, before the credit. */
  total: number;
  /** F-045 CA-5: Rappen paid with store credit; Stripe charged `total - credit`. */
  credit: number;
  /** The ledger's email the credit comes from, or null. */
  creditEmail: string | null;
  shippingZone: string;
  shippingName: string;
  address: {
    line1: string;
    line2: string | null;
    postalCode: string;
    city: string;
    state: string | null;
    country: string;
  };
  phone: string | null;
  company: string | null;
  vatId: string | null;
  lines: DraftLine[];
}

/** The parts of a Stripe Checkout Session (with its line items expanded) the order is built from. */
export interface PaidSession {
  id: string;
  payment_intent?: string | { id: string } | null;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
  customer_details?: {
    email?: string | null;
    name?: string | null;
    phone?: string | null;
  } | null;
  collected_information?: {
    shipping_details?: {
      name?: string | null;
      address?: {
        line1?: string | null;
        line2?: string | null;
        postal_code?: string | null;
        city?: string | null;
        state?: string | null;
        country?: string | null;
      } | null;
    } | null;
  } | null;
  custom_fields?: readonly { key: string; text?: { value?: string | null } | null }[] | null;
  total_details?: { amount_shipping?: number | null } | null;
  line_items?: {
    data: readonly {
      description?: string | null;
      quantity?: number | null;
      amount_total?: number | null;
      /** F-045: the share of the credit coupon on this line. */
      amount_discount?: number | null;
      price?: {
        unit_amount?: number | null;
        /** Expanded: the product with the metadata F-032 wrote. An id or a deleted product has none. */
        product?: unknown;
      } | null;
    }[];
    has_more?: boolean;
  } | null;
}

export type DraftResult = { ok: true; draft: OrderDraft } | { ok: false; reason: string };

const LOCALES = ["en", "de", "es"] as const;

const positiveInt = (value: unknown): number | null => {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const amount = (value: unknown): number | null => {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) ? n : null;
};

const text = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

const fail = (reason: string): DraftResult => ({ ok: false, reason });

function productMetadata(product: unknown): Record<string, string> | null {
  if (typeof product !== "object" || product === null) return null;
  const metadata = (product as { metadata?: unknown }).metadata;
  return typeof metadata === "object" && metadata !== null
    ? (metadata as Record<string, string>)
    : null;
}

/**
 * CA-3, plan D-1: the order as Stripe says it was paid. Every line names its variant in the
 * metadata F-032 wrote. Anything that is not exactly a session of this shop is refused with its
 * reason, and nothing is created.
 */
export function orderDraft(session: PaidSession, site: string): DraftResult {
  const meta = session.metadata ?? {};
  if (!meta.cart || meta.site !== site) return fail("not a session of this shop");
  if (session.currency !== "chf") return fail(`currency ${String(session.currency)}`);
  const total = session.amount_total;
  if (typeof total !== "number") return fail("no total");
  const email = text(session.customer_details?.email);
  if (!email) return fail("no email");
  const shippingDetails = session.collected_information?.shipping_details;
  const address = shippingDetails?.address;
  const line1 = text(address?.line1);
  const postalCode = text(address?.postal_code);
  const city = text(address?.city);
  const country = text(address?.country);
  if (!line1 || !postalCode || !city || !country) return fail("no shipping address");
  const items = session.line_items;
  if (!items || items.has_more) return fail("line items missing or incomplete");

  // F-045: the credit is a one-use coupon of exactly `metadata.credit`; any other discount is not
  // ours. With credit the shipping is a line (D-9).
  const credit = amount(meta.credit) ?? 0;
  const creditEmail = credit > 0 ? text(meta.credit_email)?.toLowerCase() : null;
  if (credit > 0 && !creditEmail) return fail("credit without its email");
  let discounts = 0;
  let shippingLine = 0;
  const lines: DraftLine[] = [];
  for (const item of items.data) {
    const itemMeta = productMetadata(item.price?.product);
    const unitPrice = item.price?.unit_amount;
    const quantity = item.quantity;
    const discount = item.amount_discount ?? 0;
    if (typeof unitPrice !== "number" || typeof quantity !== "number" || quantity < 1) {
      return fail("a line without its variant, price or quantity");
    }
    if (item.amount_total !== unitPrice * quantity - discount)
      return fail("a line that does not add up");
    discounts += discount;
    if (itemMeta?.kind === "shipping") {
      shippingLine += unitPrice * quantity;
      continue;
    }
    const variantId = positiveInt(itemMeta?.variant);
    const kind = itemMeta?.kind;
    if (variantId === null || (kind !== "product" && kind !== "packaging")) {
      return fail("a line without its variant, price or quantity");
    }
    const reserved = kind === "product" && itemMeta?.pool === "reserve";
    if (reserved && !isDay(itemMeta?.until)) return fail("a reservation without its date");
    lines.push({
      kind,
      variantId,
      name: (reserved ? text(itemMeta?.name) : null) ?? item.description ?? "",
      quantity,
      unitPrice,
      originalPrice: amount(itemMeta?.original) ?? unitPrice,
      promotionId: positiveInt(itemMeta?.promotion),
      offer: kind === "product" && itemMeta?.pool === "offer",
      ...(reserved ? { reservedUntil: itemMeta?.until } : {}),
    });
  }
  if (discounts !== credit) return fail("a line with a Stripe discount");
  // A free packaging is not a Stripe line (F-032): the session's metadata names it.
  const freePackaging = positiveInt(meta.packaging);
  if (freePackaging !== null && !lines.some((line) => line.kind === "packaging")) {
    lines.push({
      kind: "packaging",
      variantId: freePackaging,
      name: "",
      quantity: 1,
      unitPrice: 0,
      originalPrice: 0,
      promotionId: null,
      offer: false,
    });
  }
  const products = lines.filter((line) => line.kind === "product");
  if (products.length === 0) return fail("no product lines");

  const paid = products.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const subtotal = products.reduce((sum, line) => sum + line.originalPrice * line.quantity, 0);
  const packagingAmount = lines
    .filter((line) => line.kind === "packaging")
    .reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const shipping = (session.total_details?.amount_shipping ?? 0) + shippingLine;
  const worth = paid + packagingAmount + shipping;
  if (worth - credit !== total) return fail("lines do not add up to the total");

  const field = (key: string) =>
    text(session.custom_fields?.find((candidate) => candidate.key === key)?.text?.value);
  const locale = LOCALES.find((candidate) => candidate === meta.locale) ?? "en";
  const intent = session.payment_intent;
  return {
    ok: true,
    draft: {
      sessionId: session.id,
      paymentIntentId: typeof intent === "string" ? intent : (intent?.id ?? null),
      email,
      locale,
      subtotal,
      discount: subtotal - paid,
      packagingAmount,
      shipping,
      total: worth,
      credit,
      creditEmail: creditEmail ?? null,
      shippingZone: meta.zone ?? "",
      shippingName: text(shippingDetails?.name) ?? text(session.customer_details?.name) ?? "",
      address: {
        line1,
        line2: text(address?.line2),
        postalCode,
        city,
        state: text(address?.state),
        country,
      },
      phone: field("phone") ?? text(session.customer_details?.phone),
      company: field("company"),
      vatId: field("vatid"),
      lines,
    },
  };
}

/* -------------------------------------------------------------------------------------------- */
/* CA-5: lines that got their stock and lines that are refunded                                  */
/* -------------------------------------------------------------------------------------------- */

/** `reserved` (F-060): paid and waiting for stock. */
export type LineStatus = "allocated" | "refunded" | "reserved";

export interface AllocatedLine extends DraftLine {
  status: LineStatus;
  /** Rappen given back for this line. */
  refundedAmount: number;
}

export interface Allocation {
  lines: AllocatedLine[];
  /** `cancelled` when no product could be sent: everything is refunded (plan D-3). */
  status: "paid" | "cancelled" | "reserved";
  /** Rappen to give back through Stripe; 0 when every line got its stock. */
  refund: number;
}

/** The packaging is only taken from stock when at least one product is being sent. */
export function sendsSomething(lines: readonly DraftLine[], sold: readonly boolean[]): boolean {
  return lines.some((line, index) => line.kind === "product" && sold[index] === true);
}

/**
 * CA-5, plan D-3: `sold[i]` says whether line `i` got its stock. A line without stock is refunded
 * in full. If no product is left, the whole payment goes back (shipping and packaging too) and
 * the order is kept as cancelled. Otherwise shipping is not refunded.
 */
export function allocate(
  draft: Pick<OrderDraft, "lines" | "total">,
  sold: readonly boolean[],
): Allocation {
  if (!sendsSomething(draft.lines, sold)) {
    return {
      status: "cancelled",
      refund: draft.total,
      lines: draft.lines.map((line) => ({
        ...line,
        status: "refunded",
        refundedAmount: line.unitPrice * line.quantity,
      })),
    };
  }
  const lines = draft.lines.map((line, index): AllocatedLine => {
    const allocated = sold[index] === true;
    return {
      ...line,
      status: allocated ? "allocated" : "refunded",
      refundedAmount: allocated ? 0 : line.unitPrice * line.quantity,
    };
  });
  return {
    status: "paid",
    refund: lines.reduce((sum, line) => sum + line.refundedAmount, 0),
    lines,
  };
}

export type OrderKind = "sale" | "reservation";

/** One of the orders a payment makes (F-060 D-5). */
export interface OrderPart extends OrderDraft {
  kind: OrderKind;
}

/** A part of the payment with some of its lines, that pays `shipping` and up to `credit`. */
function part(
  draft: OrderDraft,
  kind: OrderKind,
  lines: DraftLine[],
  shipping: number,
  credit: number,
): OrderPart {
  const products = lines.filter((line) => line.kind === "product");
  const paid = products.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const subtotal = products.reduce((sum, line) => sum + line.originalPrice * line.quantity, 0);
  const packagingAmount = lines
    .filter((line) => line.kind === "packaging")
    .reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const total = paid + packagingAmount + shipping;
  return {
    ...draft,
    kind,
    lines,
    subtotal,
    discount: subtotal - paid,
    packagingAmount,
    shipping,
    total,
    credit: Math.min(credit, total),
  };
}

/**
 * CA-5b, F-060 CA-6 (plan D-4…D-6): what is in stock is one order, with the packaging and the
 * shipping, and the reservations another, sent at the shop's expense. The credit covers the
 * first one before the second, so each knows what Stripe charged for it (`total − credit`) and
 * both add up to the payment. A cart of one kind is one order with everything.
 */
export function splitReservations(draft: OrderDraft): OrderPart[] {
  const reserved = draft.lines.filter((line) => line.reservedUntil !== undefined);
  if (reserved.length === 0) return [{ ...draft, kind: "sale" }];
  const rest = draft.lines.filter((line) => line.reservedUntil === undefined);
  if (!rest.some((line) => line.kind === "product")) return [{ ...draft, kind: "reservation" }];
  const sale = part(draft, "sale", rest, draft.shipping, draft.credit);
  return [sale, part(draft, "reservation", reserved, 0, draft.credit - sale.credit)];
}

/**
 * F-060 D-8: a reservation just paid. `sold[i]` says whether line `i` already got units, because
 * a lot arrived meanwhile; a product without them waits. Only a packaging that ran out is
 * refunded.
 */
export function allocateReservation(
  draft: Pick<OrderDraft, "lines">,
  sold: readonly boolean[],
): Allocation {
  const lines = draft.lines.map((line, index): AllocatedLine => {
    const status = sold[index] ? "allocated" : line.kind === "product" ? "reserved" : "refunded";
    return {
      ...line,
      status,
      refundedAmount: status === "refunded" ? line.unitPrice * line.quantity : 0,
    };
  });
  return {
    status: "reserved",
    refund: lines.reduce((sum, line) => sum + line.refundedAmount, 0),
    lines,
  };
}
