import { zurichToday } from "@/domain/stock/lots";

import type { FieldError, LineStatus } from "./management";

/**
 * F-044: exchanges and EU withdrawals of a delivered order. Pure: `src/lib/exchanges.ts` locks the
 * order, asks these functions what an action means and saves the answer (plan D-1).
 */

export const EXCHANGE_KINDS = {
  exchange: "Cambio",
  withdrawal: "Desistimiento (UE)",
} as const;
export type ExchangeKind = keyof typeof EXCHANGE_KINDS;

export const EXCHANGE_REASONS = {
  defective: "Defectuoso",
  wrongItem: "Error de envío",
  other: "Otro",
} as const;
export type ExchangeReason = keyof typeof EXCHANGE_REASONS;

/** CA-2. */
export const EXCHANGE_STATUSES = {
  requested: "Solicitado",
  received: "Recibido",
  replacementSent: "Sustitución enviada",
  closed: "Cerrado",
} as const;
export type ExchangeStatus = keyof typeof EXCHANGE_STATUSES;

/** CA-3, CA-8: what happened to the returned units of one line. */
export const OUTCOMES = {
  restocked: "Vuelve al stock",
  damaged: "Devolución dañada (baja)",
  sealBroken: "Precinto abierto (sin reembolso)",
} as const;
export type Outcome = keyof typeof OUTCOMES;

export const COMMENT_MAX = 1000;
/** CA-7: 14 calendar days after the delivery. */
export const WITHDRAWAL_DAYS = 14;

/** The 27 member states (ISO 3166-1 alpha-2). Switzerland is not one. */
export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
]); // prettier-ignore

export interface ExchangeLine {
  lineId: string;
  quantity: number;
  outcome: Outcome | null;
}

export interface Exchange {
  id: string;
  kind: ExchangeKind;
  status: ExchangeStatus;
  lines: ExchangeLine[];
}

export interface OrderLineForExchange {
  id: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  /** Rappen paid per unit. */
  unitPrice: number;
}

export interface Parcel {
  /** Empty for a replacement parcel (plan D-6). */
  lineIds: readonly string[];
  deliveredAt: string | null;
}

export interface OrderForExchange {
  status: string;
  country: string;
  /** Rappen. */
  shipping: number;
  packagingAmount: number;
  lines: readonly OrderLineForExchange[];
  shipments: readonly Parcel[];
  exchanges: readonly Exchange[];
}

/* -------------------------------------------------------------------------------------------- */
/* CA-9, plan D-3: the withdrawal window                                                         */
/* -------------------------------------------------------------------------------------------- */

export type WithdrawalWindow =
  { kind: "open" | "closed"; until: string } | { kind: "notEu" } | { kind: "notDelivered" };

/** `YYYY-MM-DD` plus `days`. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Plan D-3: an EU address, and today (Zurich) no later than the delivery day plus 14 days. The
 * delivery day is the last one of the order's own parcels; replacements do not count.
 */
export function withdrawalWindow(
  order: Pick<OrderForExchange, "country" | "shipments">,
  today: string,
): WithdrawalWindow {
  if (!EU_COUNTRIES.has(order.country.trim().toUpperCase())) return { kind: "notEu" };
  const own = order.shipments.filter((parcel) => parcel.lineIds.length > 0);
  if (own.length === 0 || own.some((parcel) => parcel.deliveredAt === null)) {
    return { kind: "notDelivered" };
  }
  const last = own
    .map((parcel) => zurichToday(new Date(parcel.deliveredAt as string)))
    .sort()
    .at(-1) as string;
  const until = addDays(last, WITHDRAWAL_DAYS);
  return { kind: today <= until ? "open" : "closed", until };
}

/* -------------------------------------------------------------------------------------------- */
/* CA-1, CA-7: opening a case                                                                    */
/* -------------------------------------------------------------------------------------------- */

export interface ExchangeInput {
  kind: ExchangeKind;
  reason: ExchangeReason | null;
  comment: string | null;
  /** Rappen. */
  returnCost: number | null;
  lines: { lineId: string; quantity: number }[];
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** CA-5, plan D-7: CHF typed by the admin («12.50», «12,50», 12.5) → Rappen; "" → null. */
export function parseMoney(value: unknown): number | null | "invalid" {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? String(value) : text(value).replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(raw)) return "invalid";
  return Math.round(Number(raw) * 100);
}

/** Reads what the form sent. */
export function parseExchange(
  input: Record<string, unknown>,
): { ok: true; exchange: ExchangeInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const kind = input.kind;
  if (kind !== "exchange" && kind !== "withdrawal") {
    errors.push({ path: "kind", message: "Elige si es un cambio o un desistimiento." });
  }
  const reason = input.reason;
  const validReason = typeof reason === "string" && reason in EXCHANGE_REASONS;
  if (kind === "exchange" && !validReason) {
    errors.push({ path: "reason", message: "Elige el motivo del cambio." });
  }
  const comment = text(input.comment);
  if (comment.length > COMMENT_MAX) {
    errors.push({ path: "comment", message: `Como máximo ${COMMENT_MAX} caracteres.` });
  }
  const returnCost = parseMoney(input.returnCost);
  if (returnCost === "invalid") {
    errors.push({ path: "returnCost", message: "Escribe un importe en CHF, como 9.50." });
  }
  const lines = (Array.isArray(input.lines) ? input.lines : []).flatMap((raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return [];
    const { lineId, quantity } = raw as Record<string, unknown>;
    return typeof lineId === "string" && lineId !== ""
      ? [{ lineId, quantity: typeof quantity === "number" ? quantity : Number(quantity) }]
      : [];
  });
  const chosen = lines.filter((line) => line.quantity !== 0);
  if (chosen.some((line) => !Number.isInteger(line.quantity) || line.quantity < 0)) {
    errors.push({ path: "lines", message: "Las cantidades tienen que ser números enteros." });
  } else if (chosen.length === 0) {
    errors.push({ path: "lines", message: "Indica al menos una unidad que vuelve." });
  } else if (new Set(chosen.map((line) => line.lineId)).size !== chosen.length) {
    errors.push({ path: "lines", message: "Hay una línea repetida." });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    exchange: {
      kind: kind as ExchangeKind,
      reason: kind === "exchange" ? (reason as ExchangeReason) : null,
      comment: comment || null,
      returnCost: returnCost as number | null,
      lines: chosen,
    },
  };
}

/** A case still being worked on. */
export const isOpen = (exchange: Pick<Exchange, "status">): boolean => exchange.status !== "closed";

/**
 * Units of a line that a new case can still take back: those not in an open case and not
 * withdrawn. A closed exchange was replaced, so its units are the customer's again.
 */
export function returnable(
  order: Pick<OrderForExchange, "exchanges">,
  line: Pick<OrderLineForExchange, "id" | "quantity">,
): number {
  let taken = 0;
  for (const exchange of order.exchanges) {
    if (!isOpen(exchange) && exchange.kind === "exchange") continue;
    for (const entry of exchange.lines) if (entry.lineId === line.id) taken += entry.quantity;
  }
  return Math.max(0, line.quantity - taken);
}

/** CA-1, CA-7: whether the case can be opened, with the admin's sentence when not. */
export function planExchange(
  order: OrderForExchange,
  input: ExchangeInput,
  today: string,
): { ok: true } | { ok: false; errors: FieldError[] } {
  const fail = (path: string, message: string) => ({
    ok: false as const,
    errors: [{ path, message }],
  });
  if (order.status !== "delivered") {
    return fail("kind", "Solo se abre un cambio o un desistimiento en un pedido entregado.");
  }
  if (order.exchanges.some(isOpen)) {
    return fail("kind", "Este pedido ya tiene un caso abierto: ciérralo antes de abrir otro.");
  }
  if (input.kind === "withdrawal") {
    const window = withdrawalWindow(order, today);
    if (window.kind === "notEu") {
      return fail("kind", "El desistimiento solo aplica a envíos a la UE.");
    }
    if (window.kind !== "open") {
      return fail("kind", "El pedido está fuera del plazo de desistimiento de 14 días.");
    }
  }
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  for (const chosen of input.lines) {
    const line = byId.get(chosen.lineId);
    if (!line || line.kind !== "product" || line.status !== "shipped") {
      return fail("lines", "Una de las líneas no es un producto enviado de este pedido.");
    }
    const left = returnable(order, line);
    if (chosen.quantity > left) {
      return fail(
        "lines",
        left === 0
          ? "Una de las líneas ya no tiene unidades que devolver."
          : `Una de las líneas solo admite ${left} ${left === 1 ? "unidad" : "unidades"}.`,
      );
    }
  }
  return { ok: true };
}

/* -------------------------------------------------------------------------------------------- */
/* CA-3, CA-5, CA-8: receiving the parcel                                                        */
/* -------------------------------------------------------------------------------------------- */

/** CA-3, CA-8: one outcome per line of the case; «precinto abierto» only in a withdrawal. */
export function parseReceipt(
  exchange: Exchange,
  input: Record<string, unknown>,
):
  | { ok: true; lines: ExchangeLine[]; returnCost: number | null | undefined }
  | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (exchange.status !== "requested") {
    errors.push({ path: "status", message: "Este caso ya está recibido." });
    return { ok: false, errors };
  }
  const given = new Map<string, unknown>();
  for (const raw of Array.isArray(input.lines) ? input.lines : []) {
    if (typeof raw === "object" && raw !== null) {
      const { lineId, outcome } = raw as Record<string, unknown>;
      if (typeof lineId === "string") given.set(lineId, outcome);
    }
  }
  const allowed: Outcome[] =
    exchange.kind === "withdrawal"
      ? ["restocked", "damaged", "sealBroken"]
      : ["restocked", "damaged"];
  const lines = exchange.lines.map((line) => {
    const outcome = given.get(line.lineId);
    return {
      ...line,
      outcome: allowed.includes(outcome as Outcome) ? (outcome as Outcome) : null,
    };
  });
  if (lines.some((line) => line.outcome === null)) {
    errors.push({ path: "lines", message: "Indica qué pasa con cada línea devuelta." });
  }
  // `undefined`: the field was not sent, keep what the case had.
  const returnCost = "returnCost" in input ? parseMoney(input.returnCost) : undefined;
  if (returnCost === "invalid") {
    errors.push({ path: "returnCost", message: "Escribe un importe en CHF, como 9.50." });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, lines, returnCost: returnCost as number | null | undefined };
}

/**
 * CA-7, CA-8, plan D-4: what the customer gets back for a withdrawal. The price paid for each
 * unit whose seal is intact; the initial shipping and the packaging too when every product unit
 * of the order comes back.
 */
export function withdrawalRefund(
  order: Pick<OrderForExchange, "lines" | "shipping" | "packagingAmount">,
  lines: readonly ExchangeLine[],
): number {
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  let refund = 0;
  for (const entry of lines) {
    const line = byId.get(entry.lineId);
    if (line && entry.outcome !== "sealBroken") refund += line.unitPrice * entry.quantity;
  }
  const units = (id: string) =>
    lines.filter((entry) => entry.lineId === id).reduce((sum, entry) => sum + entry.quantity, 0);
  const whole = order.lines
    .filter((line) => line.kind === "product" && line.status === "shipped")
    .every((line) => units(line.id) >= line.quantity);
  return whole ? refund + order.shipping + order.packagingAmount : refund;
}

/* -------------------------------------------------------------------------------------------- */
/* CA-2, CA-4: the next steps                                                                    */
/* -------------------------------------------------------------------------------------------- */

/** CA-4: a replacement leaves once the exchanged units are back. */
export const canReplace = (exchange: Pick<Exchange, "kind" | "status">): boolean =>
  exchange.kind === "exchange" && exchange.status === "received";

/** CA-2: an exchange closes once its replacement left; a withdrawal once it is received. */
export const canClose = (exchange: Pick<Exchange, "kind" | "status">): boolean =>
  exchange.kind === "exchange"
    ? exchange.status === "replacementSent"
    : exchange.status === "received";
