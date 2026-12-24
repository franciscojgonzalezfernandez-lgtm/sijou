/**
 * F-045: the customer's credit. Pure: `src/lib/credit.ts` reads and writes the ledger, these
 * functions decide. Amounts are Rappen; a movement is signed (+ credit, − use).
 */

import type { FieldError } from "@/domain/orders/management";

/** CHF typed by the admin («12.50», «12,50») → Rappen; anything else → null. */
function rappen(value: string): number | null {
  const raw = value.trim().replace(",", ".");
  return /^\d{1,6}(\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : null;
}

export const CREDIT_REASONS = {
  orderEdit: "Edición de pedido",
  manual: "Ajuste manual",
  purchase: "Uso en compra",
  purchaseReturn: "Devolución de uso",
} as const;
export type CreditReason = keyof typeof CREDIT_REASONS;
export const CREDIT_REASON_VALUES = Object.keys(CREDIT_REASONS) as CreditReason[];

export const COMMENT_MAX = 500;
/** A manual adjustment of at most 10 000 CHF either way: a typo is not a fortune. */
export const ADJUSTMENT_MAX = 1_000_000;

/** CA-1: the balance is the sum of the movements. */
export const balanceOf = (movements: readonly { amount: number }[]): number =>
  movements.reduce((sum, movement) => sum + movement.amount, 0);

/** The ledger's key: one email, however it was typed. */
export const creditEmail = (value: string): string => value.trim().toLowerCase();

export interface Adjustment {
  email: string;
  amount: number;
  comment: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** CA-9: a manual adjustment from the panel, with a signed CHF amount and its reason. */
export function parseAdjustment(
  input: Record<string, unknown>,
): { ok: true; adjustment: Adjustment } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const email = creditEmail(typeof input.email === "string" ? input.email : "");
  if (!EMAIL.test(email)) errors.push({ path: "email", message: "Escribe el email del cliente." });
  const raw =
    typeof input.amount === "number"
      ? String(input.amount)
      : typeof input.amount === "string"
        ? input.amount
        : "";
  const negative = raw.trim().startsWith("-");
  const parsed = rappen(negative ? raw.trim().slice(1) : raw);
  if (parsed === null || parsed === 0) {
    errors.push({
      path: "amount",
      message: "Escribe el importe en CHF, como 10.00 (abono) o -10.00 (cargo).",
    });
  } else if (parsed > ADJUSTMENT_MAX) {
    errors.push({ path: "amount", message: "Como máximo 10000 CHF por ajuste." });
  }
  const comment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (!comment) {
    errors.push({ path: "comment", message: "Explica el motivo del ajuste." });
  } else if (comment.length > COMMENT_MAX) {
    errors.push({ path: "comment", message: `Como máximo ${COMMENT_MAX} caracteres.` });
  }
  if (errors.length > 0) return { ok: false, errors };
  const amount = parsed as number;
  return { ok: true, adjustment: { email, amount: negative ? -amount : amount, comment } };
}

/** D-3: the balance never goes below 0. */
export const keepsPositive = (balance: number, amount: number): boolean => balance + amount >= 0;

/** Stripe does not charge less than 0.50 CHF: a payment is 0 or at least this. */
export const STRIPE_MINIMUM = 50;

/**
 * CA-4, CA-7: the credit a purchase uses and what Stripe charges. `wanted` is false when the
 * customer unticked it. Credit that covers everything makes the order free; otherwise it stops
 * where Stripe could still charge the rest (at least 0.50 CHF).
 */
export function applyCredit(
  total: number,
  available: number,
  wanted: boolean,
): { credit: number; charged: number } {
  if (!wanted || available <= 0) return { credit: 0, charged: total };
  const credit =
    available >= total ? total : Math.max(0, Math.min(available, total - STRIPE_MINIMUM));
  return { credit, charged: total - credit };
}

/**
 * CA-10 (phase 3): a refund of an order paid partly with credit. The money goes back first to
 * the card, up to what the card paid and was not refunded yet; the rest goes back as credit.
 */
export function splitRefund(
  amount: number,
  paid: { money: number; credit: number },
  back: { money: number; credit: number },
): { money: number; credit: number } {
  const money = Math.min(amount, Math.max(0, paid.money - back.money));
  const credit = Math.min(amount - money, Math.max(0, paid.credit - back.credit));
  return { money, credit };
}

/** F-045 D-14: an order's money and the credit its ledger shows. */
export interface OrderMoney {
  /** Rappen the order is worth (`orders.total`). */
  total: number;
  /** Rappen the checkout applied as credit (`orders.credit`): Stripe charged `total − credit`. */
  credit: number;
  /** Rappen given back so far, card and credit together (`orders.refunded`). */
  refunded: number;
  /** Rappen the `purchase` movement took from the balance. */
  creditTaken: number;
  /** Rappen the `purchaseReturn` movements gave back. */
  creditBack: number;
  /**
   * F-042 D-5: Rappen earlier edits gave back as credit and to the card. An edit lowers `total`
   * without adding to `refunded`, so these say what Stripe charged and already gave back.
   */
  editCredit?: number;
  editCard?: number;
  /**
   * F-042 D-16: Rappen dearer edits added to `total` (credit used, charged apart and waived), and
   * the part of it taken from the balance. Neither was charged on the order's payment.
   */
  editCharged?: number;
  editCreditUsed?: number;
}

/** What Stripe charged for the order, before giving anything back. */
const moneyPaid = (order: OrderMoney): number =>
  order.total -
  order.credit +
  (order.editCredit ?? 0) +
  (order.editCard ?? 0) -
  (order.editCharged ?? 0);

/** What Stripe already gave back. */
const moneyBack = (order: OrderMoney): number =>
  order.refunded - order.creditBack + (order.editCard ?? 0);

/** F-060 D-7: what Stripe can still give back of this order's part of the payment. */
export const moneyLeft = (order: OrderMoney): number =>
  Math.max(0, moneyPaid(order) - moneyBack(order));

/**
 * F-045 D-14 (CA-10): how a refund of `amount` goes back: card first, up to what Stripe charged
 * and has not given back, then as credit, up to what was taken and has not come back. Null when
 * both together cannot hold `amount` (only if the checkout took less credit than it applied).
 */
export function refundParts(
  order: OrderMoney,
  amount: number,
): { money: number; credit: number } | null {
  const parts = splitRefund(
    amount,
    { money: moneyPaid(order), credit: order.creditTaken + (order.editCreditUsed ?? 0) },
    { money: moneyBack(order), credit: order.creditBack },
  );
  return parts.money + parts.credit === amount ? parts : null;
}
