/**
 * F-043: refunds. Pure: `src/lib/refunds.ts` locks the order, asks these functions what may be
 * refunded and what changes, calls Stripe and saves the result in one transaction.
 *
 * A line's `unitPrice` is what was charged for one unit, promotions included, and the order's
 * total is the lines plus the shipping (F-033), so a unit's refundable value is its `unitPrice`:
 * there is no order-wide discount to share out (plan D-1).
 */

import { parseMoney } from "./exchanges";
import { canTransition, type FieldError, type LineStatus, type OrderStatus } from "./management";

export const REFUND_SOURCES = {
  panel: "Panel",
  stripe: "Panel de Stripe",
  shortage: "Falta de stock",
  withdrawal: "Desistimiento",
} as const;
export type RefundSource = keyof typeof REFUND_SOURCES;

export const REASON_MAX = 500;

export interface RefundLine {
  id: string;
  name: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  unitPrice: number;
  /** Units already given back. */
  refundedQuantity: number;
  refundedAmount: number;
}

export interface RecordedRefund {
  stripeRefundId: string;
  amount: number;
  /** Rappen of the shipping it included. */
  shipping: number;
  source: RefundSource;
  exchangeId: string | null;
}

export interface OrderForRefund {
  status: OrderStatus;
  /** What was charged, in Rappen. */
  total: number;
  shipping: number;
  /** Everything given back so far, whatever its source. */
  refunded: number;
  lines: readonly RefundLine[];
  refunds: readonly RecordedRefund[];
}

/** Units of a line still to refund. A line refunded by F-033 has none left. */
export const unitsLeft = (line: RefundLine): number =>
  line.status === "refunded" ? 0 : Math.max(0, line.quantity - line.refundedQuantity);

/** CA-4: an order with money to give back; `cancelled` and `refunded` already gave it all. */
export const canRefund = (order: Pick<OrderForRefund, "status" | "total" | "refunded">): boolean =>
  canTransition(order.status, "refunded") && order.total - order.refunded > 0;

export interface Refundable {
  /** Rappen still to give back. */
  max: number;
  /** The shipping, while no refund included it. */
  shipping: number;
  lines: { lineId: string; units: number; unitPrice: number }[];
}

/** CA-1, plan D-1: what is left to refund, in total, per line and of the shipping. */
export function refundable(order: OrderForRefund): Refundable {
  const shippingDone = order.refunds.some((refund) => refund.shipping > 0);
  return {
    max: Math.max(0, order.total - order.refunded),
    shipping: shippingDone ? 0 : order.shipping,
    lines: order.lines.map((line) => ({
      lineId: line.id,
      units: unitsLeft(line),
      unitPrice: line.unitPrice,
    })),
  };
}

/* -------------------------------------------------------------------------------------------- */
/* CA-1, CA-2: the form                                                                          */
/* -------------------------------------------------------------------------------------------- */

export interface RefundInput {
  /** Plan D-2: born with the form, so a second click is the same refund. */
  requestId: string;
  lines: { lineId: string; quantity: number; restock: boolean; lotId: number | null }[];
  shipping: boolean;
  /** Rappen; null takes the proposed amount. */
  amount: number | null;
  reason: string | null;
  /** Plan D-8: the withdrawal this refund settles. */
  exchangeId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return value !== null && value !== "" && Number.isInteger(id) && id > 0 ? id : null;
}

/** Reads what the form sent. */
export function parseRefund(
  input: Record<string, unknown>,
): { ok: true; refund: RefundInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const requestId = text(input.requestId);
  if (!UUID.test(requestId)) {
    errors.push({ path: "requestId", message: "Vuelve a abrir el formulario de reembolso." });
  }
  const amount = parseMoney(input.amount);
  if (amount === "invalid") {
    errors.push({ path: "amount", message: "Escribe un importe en CHF, como 12.50." });
  }
  const reason = text(input.reason);
  if (reason.length > REASON_MAX) {
    errors.push({ path: "reason", message: `Como máximo ${REASON_MAX} caracteres.` });
  }
  const lines = (Array.isArray(input.lines) ? input.lines : []).flatMap((raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return [];
    const { lineId, quantity, restock, lotId } = raw as Record<string, unknown>;
    return typeof lineId === "string" && lineId !== ""
      ? [
          {
            lineId,
            quantity: typeof quantity === "number" ? quantity : Number(quantity),
            restock: restock === true,
            lotId: positiveId(lotId),
          },
        ]
      : [];
  });
  const chosen = lines.filter((line) => line.quantity !== 0);
  if (chosen.some((line) => !Number.isInteger(line.quantity) || line.quantity < 0)) {
    errors.push({ path: "lines", message: "Las cantidades tienen que ser números enteros." });
  } else if (new Set(chosen.map((line) => line.lineId)).size !== chosen.length) {
    errors.push({ path: "lines", message: "Hay una línea repetida." });
  }
  const exchangeId = text(input.exchangeId);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    refund: {
      requestId: requestId.toLowerCase(),
      lines: chosen,
      shipping: input.shipping === true,
      amount: amount as number | null,
      reason: reason || null,
      exchangeId: exchangeId || null,
    },
  };
}

export interface PlannedLine {
  lineId: string;
  quantity: number;
  /** Rappen of this line in the refund. */
  amount: number;
  restock: boolean;
  lotId: number | null;
}

export interface RefundPlan {
  amount: number;
  /** What the chosen lines and shipping are worth: the form's proposal (CA-1). */
  proposed: number;
  shipping: number;
  lines: PlannedLine[];
}

const formatChf = (rappen: number): string => (rappen / 100).toFixed(2);

/**
 * CA-1, CA-2: checks the form against what is left and splits the amount over the lines and the
 * shipping, in proportion and with the cents' remainder on the last part, so they add up to it.
 */
export function planRefund(
  order: OrderForRefund,
  input: RefundInput,
): { ok: true; plan: RefundPlan } | { ok: false; errors: FieldError[] } {
  if (!canRefund(order)) {
    return {
      ok: false,
      errors: [{ path: "status", message: "Este pedido no tiene nada que reembolsar." }],
    };
  }
  const left = refundable(order);
  const errors: FieldError[] = [];
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const parts: { line: PlannedLine | null; value: number }[] = [];
  for (const entry of input.lines) {
    const line = byId.get(entry.lineId);
    if (!line) {
      errors.push({ path: "lines", message: "Una de las líneas no es de este pedido." });
      continue;
    }
    if (entry.quantity > unitsLeft(line)) {
      errors.push({
        path: "lines",
        message: `De «${line.name}» quedan ${unitsLeft(line)} unidades por reembolsar.`,
      });
      continue;
    }
    parts.push({
      line: {
        ...entry,
        amount: 0,
        // F-060 D-11: a reserved line never left the shelf, so there is nothing to put back.
        restock: entry.restock && line.status !== "reserved",
        lotId: entry.restock && line.status !== "reserved" ? entry.lotId : null,
      },
      value: line.unitPrice * entry.quantity,
    });
  }
  if (input.shipping) {
    if (left.shipping === 0) {
      errors.push({ path: "shipping", message: "El envío ya está reembolsado o no se cobró." });
    } else {
      parts.push({ line: null, value: left.shipping });
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const proposed = Math.min(
    left.max,
    parts.reduce((sum, part) => sum + part.value, 0),
  );
  const amount = input.amount ?? proposed;
  if (amount <= 0) {
    errors.push({
      path: "amount",
      message:
        parts.length === 0
          ? "Elige qué reembolsar o escribe un importe."
          : "El importe tiene que ser mayor que 0.",
    });
  } else if (amount > left.max) {
    errors.push({
      path: "amount",
      message: `Como máximo quedan ${formatChf(left.max)} CHF por reembolsar.`,
    });
  }
  if (errors.length > 0) return { ok: false, errors };

  const shares = split(
    amount,
    parts.map((part) => part.value),
  );
  let shipping = 0;
  const lines: PlannedLine[] = [];
  parts.forEach((part, index) => {
    const share = shares[index] as number;
    if (part.line) lines.push({ ...part.line, amount: share });
    else shipping = share;
  });
  return { ok: true, plan: { amount, proposed, shipping, lines } };
}

/**
 * The amount over parts worth `values`, in proportion, rounded down and the remainder on the last
 * one. Without parts (or all worth 0) there is nothing to split.
 */
export function split(amount: number, values: readonly number[]): number[] {
  const whole = values.reduce((sum, value) => sum + value, 0);
  if (whole === 0) return values.map(() => 0);
  const shares = values.map((value) => Math.floor((amount * value) / whole));
  const rest = amount - shares.reduce((sum, share) => sum + share, 0);
  shares[shares.length - 1] = (shares[shares.length - 1] as number) + rest;
  return shares;
}

/* -------------------------------------------------------------------------------------------- */
/* CA-4: what changes                                                                            */
/* -------------------------------------------------------------------------------------------- */

export interface AfterRefund {
  refunded: number;
  /** Null: the order keeps its status and is shown as partially refunded. */
  status: OrderStatus | null;
  lines: { lineId: string; refundedQuantity: number; refundedAmount: number; status: LineStatus }[];
}

/** CA-4, plan D-6: the order's totals, the lines' and the new status once `amount` is back. */
export function afterRefund(
  order: OrderForRefund,
  refund: { amount: number; lines: readonly Pick<PlannedLine, "lineId" | "quantity" | "amount">[] },
): AfterRefund {
  const refunded = order.refunded + refund.amount;
  const lines = refund.lines.flatMap((entry) => {
    const line = order.lines.find((candidate) => candidate.id === entry.lineId);
    if (!line) return [];
    const refundedQuantity = line.refundedQuantity + entry.quantity;
    return [
      {
        lineId: line.id,
        refundedQuantity,
        refundedAmount: line.refundedAmount + entry.amount,
        status: refundedQuantity >= line.quantity ? ("refunded" as const) : line.status,
      },
    ];
  });
  const whole = refunded >= order.total && canTransition(order.status, "refunded");
  return { refunded, status: whole ? "refunded" : null, lines };
}

/** CA-4: «Reembolsado parcialmente: X de Y CHF» while some, not all, went back. */
export const partiallyRefunded = (
  order: Pick<OrderForRefund, "status" | "total" | "refunded">,
): boolean => order.refunded > 0 && order.refunded < order.total && order.status !== "cancelled";

/* -------------------------------------------------------------------------------------------- */
/* CA-7: refunds made in Stripe                                                                  */
/* -------------------------------------------------------------------------------------------- */

export interface StripeRefund {
  id: string;
  amount: number;
  status: string | null;
  metadata: Record<string, string> | null;
}

/** Stripe's states of a refund that moves (or moved) money back; `failed` and `canceled` do not. */
const LIVE = new Set(["succeeded", "pending", "requires_action"]);

export interface MissingRefund {
  id: string;
  amount: number;
  source: RefundSource;
  /** False when `refunded` has it already. */
  counts: boolean;
  /** The order it names, on the shop's own refunds. */
  order?: string;
}

/**
 * Plan D-5: the refunds of a charge that the order does not have yet. The out-of-stock refund of
 * F-033 is already counted in `refunded` from the start, so it is recorded without adding again.
 */
export function missingRefunds(
  refunds: readonly StripeRefund[],
  recorded: ReadonlySet<string>,
): MissingRefund[] {
  return refunds
    .filter((refund) => !recorded.has(refund.id) && LIVE.has(refund.status ?? ""))
    .map((refund) => {
      const shortage = refund.metadata?.cause === "out_of_stock";
      return {
        id: refund.id,
        amount: refund.amount,
        source: shortage ? ("shortage" as const) : ("stripe" as const),
        counts: !shortage,
        ...(refund.metadata?.order ? { order: refund.metadata.order } : {}),
      };
    });
}

/** One of the orders a payment made, as F-060 D-7 needs it. */
export interface PaidOrder {
  number: string;
  kind: "sale" | "reservation";
  /** Rappen Stripe can still give back of this order's part (`moneyLeft`). */
  left: number;
}

/** The refund `id` recorded on the reservation, when the sale has the rest of it. */
export const splitRefundId = (id: string): string => `${id}:reservation`;

/** The Stripe refund behind a recorded one. */
export const stripeIdOf = (id: string): string => id.replace(/:reservation$/, "");

/**
 * F-060 D-7: the order each part of a Stripe refund is written on. The shop's refunds name
 * theirs. One made by hand in Stripe, on a payment with two orders, goes first to the sale, up to
 * what it was charged, and the rest to the reservation (`guessed`: somebody has to check it).
 */
export function routeRefund(
  refund: Pick<MissingRefund, "id" | "amount" | "order">,
  orders: readonly PaidOrder[],
): { guessed: boolean; parts: { number: string; id: string; amount: number }[] } {
  const { id, amount } = refund;
  const own = orders.length === 1 ? orders[0] : orders.find((o) => o.number === refund.order);
  if (own) return { guessed: false, parts: [{ number: own.number, id, amount }] };
  const sale = orders.find((order) => order.kind === "sale");
  const reservation = orders.find((order) => order.kind === "reservation");
  if (!sale || !reservation) return { guessed: false, parts: [] };
  const first = Math.min(amount, sale.left);
  const rest = amount - first;
  const parts = [];
  if (first > 0) parts.push({ number: sale.number, id, amount: first });
  if (rest > 0) {
    parts.push({
      number: reservation.number,
      id: first > 0 ? splitRefundId(id) : id,
      amount: rest,
    });
  }
  return { guessed: true, parts };
}
