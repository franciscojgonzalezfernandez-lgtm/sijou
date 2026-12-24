/**
 * Order management rules (F-040). Pure: the panel's actions (`src/lib/order-management.ts`) lock
 * the order, ask these functions what the change means and save the answer.
 */

/* -------------------------------------------------------------------------------------------- */
/* CA-2: states                                                                                  */
/* -------------------------------------------------------------------------------------------- */

export const ORDER_STATUS_LABELS = {
  paid: "Pagado",
  reserved: "Reservado / esperando stock",
  preparing: "En preparación",
  shipped: "Enviado",
  delivered: "Entregado",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
  exchange: "Cambio / devolución",
} as const;

export type OrderStatus = keyof typeof ORDER_STATUS_LABELS;

export const ORDER_STATUS_VALUES = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

export const isOrderStatus = (value: unknown): value is OrderStatus =>
  typeof value === "string" && value in ORDER_STATUS_LABELS;

/** What the admin still has to pack: the list's «Pendientes de preparar». */
export const PENDING_STATUSES = ["paid", "preparing"] as const satisfies readonly OrderStatus[];

/** Plan: the state machine. `cancelled` and `refunded` are final. */
const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  reserved: ["paid", "preparing", "cancelled", "refunded"],
  paid: ["preparing", "shipped", "cancelled", "refunded", "exchange"],
  preparing: ["paid", "shipped", "cancelled", "refunded", "exchange"],
  shipped: ["delivered", "refunded", "exchange"],
  delivered: ["refunded", "exchange"],
  exchange: ["shipped", "delivered", "refunded"],
  cancelled: [],
  refunded: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * The transitions the admin makes with a button in this feature. `shipped` comes from registering
 * a shipment (plan D-3); the others belong to refunds (F-043), exchanges (F-044) and
 * reservations (F-060).
 */
const MANUAL: Partial<Record<OrderStatus, readonly OrderStatus[]>> = {
  paid: ["preparing"],
  preparing: ["paid"],
  shipped: ["delivered"],
};

export interface OrderState {
  status: OrderStatus;
  lines: readonly ManagedLine[];
  shipments: readonly ManagedShipment[];
}

/** The buttons the panel offers for an order. Going back to «Pagado» needs no shipments (D-4). */
export function manualTransitions(order: OrderState): OrderStatus[] {
  return (MANUAL[order.status] ?? []).filter(
    (to) => !(order.status === "preparing" && to === "paid" && order.shipments.length > 0),
  );
}

/* -------------------------------------------------------------------------------------------- */
/* CA-4, CA-5: shipments                                                                         */
/* -------------------------------------------------------------------------------------------- */

export type LineStatus = "reserved" | "allocated" | "shipped" | "refunded";

export const LINE_STATUS_LABELS = {
  // F-060: paid and waiting for stock.
  reserved: "Reservada",
  allocated: "Asignada",
  shipped: "Enviada",
  refunded: "Reembolsada",
} as const satisfies Record<LineStatus, string>;

export interface ManagedLine {
  id: string;
  kind: "product" | "packaging";
  status: LineStatus;
}

export interface ManagedShipment {
  id: string;
  deliveredAt: string | null;
}

export interface FieldError {
  path: string;
  message: string;
}

export const CARRIER_MAX = 80;
export const TRACKING_MAX = 120;
export const URL_MAX = 500;
export const NOTE_MAX = 2000;

export interface ShipmentInput {
  carrier: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  paidByShop: boolean;
  /** Product lines in the parcel. */
  lineIds: string[];
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** CA-4: reads what the form sent. The carrier is required; the tracking is not (plan D-3). */
export function parseShipment(
  input: Record<string, unknown>,
): { ok: true; shipment: ShipmentInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const carrier = text(input.carrier);
  const trackingNumber = text(input.trackingNumber);
  const trackingUrl = text(input.trackingUrl);
  if (!carrier) errors.push({ path: "carrier", message: "Indica el transportista." });
  else if (carrier.length > CARRIER_MAX) {
    errors.push({ path: "carrier", message: `Como máximo ${CARRIER_MAX} caracteres.` });
  }
  if (trackingNumber.length > TRACKING_MAX) {
    errors.push({ path: "trackingNumber", message: `Como máximo ${TRACKING_MAX} caracteres.` });
  }
  if (trackingUrl && (trackingUrl.length > URL_MAX || !isHttpUrl(trackingUrl))) {
    errors.push({
      path: "trackingUrl",
      message: "Tiene que ser una dirección web completa (https://…).",
    });
  }
  const lineIds = Array.isArray(input.lineIds)
    ? input.lineIds.filter((id): id is string => typeof id === "string" && id !== "")
    : [];
  if (lineIds.length === 0) {
    errors.push({ path: "lineIds", message: "Elige al menos una línea para este envío." });
  } else if (new Set(lineIds).size !== lineIds.length) {
    errors.push({ path: "lineIds", message: "Hay una línea repetida." });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    shipment: {
      carrier,
      trackingNumber: trackingNumber || null,
      trackingUrl: trackingUrl || null,
      paidByShop: input.paidByShop === true,
      lineIds,
    },
  };
}

export type ShipmentPlan =
  | { ok: false; errors: FieldError[] }
  | {
      ok: true;
      /** Every line that leaves in this parcel: the chosen ones and, the first time, the packaging. */
      lineIds: string[];
      status: OrderStatus;
    };

/**
 * CA-4: what registering a shipment does. Only product lines still on the shelf can be chosen;
 * the packaging goes with the first parcel. The order is «Enviado» once no product line is left,
 * «En preparación» while some are.
 */
export function planShipment(order: OrderState, chosen: readonly string[]): ShipmentPlan {
  const fail = (message: string): ShipmentPlan => ({
    ok: false,
    errors: [{ path: "lineIds", message }],
  });
  if (order.status !== "paid" && order.status !== "preparing" && order.status !== "exchange") {
    return fail(`Un pedido «${ORDER_STATUS_LABELS[order.status]}» no admite envíos nuevos.`);
  }
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  for (const id of chosen) {
    const line = byId.get(id);
    if (!line || line.kind !== "product") return fail("Una de las líneas no es de este pedido.");
    if (line.status === "shipped") return fail("Una de las líneas ya está enviada.");
    if (line.status === "refunded") return fail("Una de las líneas está reembolsada.");
  }
  if (chosen.length === 0) return fail("Elige al menos una línea para este envío.");
  const packaging = order.lines
    .filter((line) => line.kind === "packaging" && line.status === "allocated")
    .map((line) => line.id);
  const sent = new Set(chosen);
  const left = order.lines.some(
    (line) => line.kind === "product" && line.status === "allocated" && !sent.has(line.id),
  );
  const next: OrderStatus = left ? "preparing" : "shipped";
  return {
    ok: true,
    lineIds: [...chosen, ...packaging],
    // An exchange keeps its state until the replacement has fully left.
    status: order.status === "exchange" && left ? "exchange" : next,
  };
}

/**
 * CA-5: the order is «Entregado» when it was «Enviado» and every parcel has arrived. `delivered`
 * is the parcel being marked now.
 */
export function statusAfterDelivery(order: OrderState, delivered: string): OrderStatus {
  const all = order.shipments.every(
    (shipment) => shipment.id === delivered || shipment.deliveredAt !== null,
  );
  return all && order.status === "shipped" ? "delivered" : order.status;
}

export function parseNote(
  value: unknown,
): { ok: true; text: string } | { ok: false; errors: FieldError[] } {
  const note = text(value);
  if (!note) return { ok: false, errors: [{ path: "text", message: "Escribe la nota." }] };
  if (note.length > NOTE_MAX) {
    return {
      ok: false,
      errors: [{ path: "text", message: `Como máximo ${NOTE_MAX} caracteres.` }],
    };
  }
  return { ok: true, text: note };
}

/* -------------------------------------------------------------------------------------------- */
/* CA-7: CSV                                                                                     */
/* -------------------------------------------------------------------------------------------- */

export interface CsvOrder {
  number: string;
  createdAt: string;
  status: OrderStatus;
  email: string;
  shippingName: string;
  company: string | null;
  addressLine1: string;
  addressLine2: string | null;
  postalCode: string;
  city: string;
  country: string;
  paymentMethod: string | null;
  /** Rappen. */
  shipping: number;
  total: number;
  refunded: number;
  tracking: string[];
  lines: {
    name: string;
    sku: string | null;
    kind: "product" | "packaging";
    quantity: number;
    /** Rappen. */
    unitPrice: number;
    status: LineStatus;
  }[];
}

export const CSV_HEADERS = [
  "Pedido",
  "Fecha",
  "Estado",
  "Email",
  "Destinatario",
  "Empresa",
  "Dirección",
  "Código postal",
  "Ciudad",
  "País",
  "Método de pago",
  "Producto",
  "SKU",
  "Tipo",
  "Cantidad",
  "Precio unitario (CHF)",
  "Importe de la línea (CHF)",
  "Estado de la línea",
  "Envío (CHF)",
  "Total del pedido (CHF)",
  "Reembolsado (CHF)",
  "Seguimiento",
] as const;

const BOM = "﻿";

/** Two decimals with a point: Excel reads it as a number whatever its language. */
export const csvMoney = (rappen: number): string => (rappen / 100).toFixed(2);

/**
 * Plan D-5: quotes what needs quoting and defuses cells a spreadsheet would run as a formula
 * (they start with `=`, `+`, `-`, `@`, a tab or a carriage return).
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const CSV_DAY = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Zurich",
  dateStyle: "short",
  timeStyle: "short",
});

/** CA-7: one row per line, UTF-8 with BOM, `;` between cells and CRLF between rows (plan D-5). */
export function ordersCsv(orders: readonly CsvOrder[]): string {
  const rows: (string | number | null)[][] = [[...CSV_HEADERS]];
  for (const order of orders) {
    for (const line of order.lines) {
      rows.push([
        order.number,
        CSV_DAY.format(new Date(order.createdAt)),
        ORDER_STATUS_LABELS[order.status],
        order.email,
        order.shippingName,
        order.company,
        [order.addressLine1, order.addressLine2].filter(Boolean).join(", "),
        order.postalCode,
        order.city,
        order.country,
        order.paymentMethod,
        line.name,
        line.sku,
        line.kind === "packaging" ? "Packaging" : "Producto",
        line.quantity,
        csvMoney(line.unitPrice),
        csvMoney(line.unitPrice * line.quantity),
        LINE_STATUS_LABELS[line.status],
        csvMoney(order.shipping),
        csvMoney(order.total),
        csvMoney(order.refunded),
        order.tracking.join(" / "),
      ]);
    }
  }
  return BOM + rows.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}
