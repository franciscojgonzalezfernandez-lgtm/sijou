/**
 * F-042: editing an order before it ships. Pure: `src/lib/order-edits.ts` locks the order, reads
 * the variants added and the shipping rules, asks these functions what changes and writes it in
 * one transaction. The preview and the confirmation run the same plan (plan D-*).
 */

import { normalizeCountry } from "@/domain/shipping/countries";
import { quoteShipping, type ShippingRules } from "@/domain/shipping/shipping";
import type { FieldError, LineStatus, OrderStatus } from "./management";

/** Plan D-5: how an edit's difference was settled; the panel's labels. */
export const EDIT_SETTLEMENTS = {
  none: "Sin diferencia",
  credit: "Saldo a favor",
  card: "Devuelto a la tarjeta",
  payment: "Pago pendiente",
  paidWithCredit: "Pagada con saldo",
} as const;

/** Plan D-10: Stripe charges no less than 0.50 CHF; a smaller rest is not charged. */
export const STRIPE_MINIMUM = 50;
/** CA-4: the payment link lasts 7 days; then the edit is undone (plan D-14). */
export const PAYMENT_DAYS = 7;
export const PAYMENT_STATUSES = {
  pending: "Pendiente",
  paid: "Pagado",
  expired: "Caducado (edición revertida)",
  stuck: "Caducado sin revertir: resolver a mano",
  closed: "Cerrado sin cobrar",
} as const;
export type PaymentStatus = keyof typeof PAYMENT_STATUSES;

/** Plan D-11: what a pending (or stuck) payment blocks, said where it blocks. */
export const PENDING_PAYMENT_MESSAGE =
  "Este pedido tiene un pago pendiente de una edición: hasta que se pague o se revierta no admite envíos, reembolsos, cambios ni otra edición.";

/** Plan D-11: a payment still open keeps the order as it is. */
export const blocksOrder = (status: PaymentStatus): boolean =>
  status === "pending" || status === "stuck";

export function paymentExpiry(now: Date): Date {
  return new Date(now.getTime() + PAYMENT_DAYS * 86_400_000);
}

/** Plan D-12: what the payment page shows for a payment. */
export function paymentView(
  payment: { status: PaymentStatus; expiresAt: Date } | null,
  now: Date,
): "missing" | "payable" | "paid" | "expired" {
  if (!payment) return "missing";
  if (payment.status === "paid") return "paid";
  if (payment.status === "pending" && payment.expiresAt.getTime() > now.getTime()) {
    return "payable";
  }
  return "expired";
}

/** CA-1: the statuses an order can be edited in. */
export const EDITABLE_STATUSES = [
  "paid",
  "preparing",
  "reserved",
] as const satisfies readonly OrderStatus[];

export const ADDRESS_MAX = 200;
export const MAX_ADDED_LINES = 20;
export const MAX_QUANTITY = 99;

export interface EditLine {
  id: string;
  name: string;
  sku: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  /** What one unit was charged, promotions included. */
  unitPrice: number;
  /** The price before discounts: `subtotal` adds these up (F-033). */
  originalPrice: number;
  refundedQuantity: number;
  variantId: number | null;
}

export interface EditAddress {
  shippingName: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  city: string;
  state: string;
  country: string;
  phone: string;
  company: string;
}

export interface OrderForEdit {
  status: OrderStatus;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  /** Plan D-1: an exchange still open blocks editing. */
  openExchange: boolean;
  /** Plan D-11: so does a payment of an earlier edit that is still open. */
  pendingPayment?: boolean;
  address: EditAddress;
  lines: readonly EditLine[];
}

/** CA-1, plan D-1: why an order cannot be edited, or null when it can. */
export function editBlocker(
  order: Pick<OrderForEdit, "status" | "openExchange" | "pendingPayment" | "lines">,
): string | null {
  if (order.pendingPayment) return PENDING_PAYMENT_MESSAGE;
  if (!(EDITABLE_STATUSES as readonly string[]).includes(order.status)) {
    return "Solo se pueden editar pedidos pagados, en preparación o reservados.";
  }
  if (order.openExchange)
    return "Este pedido tiene un cambio abierto: termínalo antes de editarlo.";
  // F-060 D-11: a reservation has its address to edit, even with every line waiting.
  if (order.status !== "reserved" && !order.lines.some(editableLine))
    return "Este pedido no tiene líneas sin enviar.";
  return null;
}

/** Plan D-1: a product line not shipped and not refunded, not even in part. */
export const editableLine = (line: EditLine): boolean =>
  line.kind === "product" && line.status === "allocated" && line.refundedQuantity === 0;

/* -------------------------------------------------------------------------------------------- */
/* The form                                                                                      */
/* -------------------------------------------------------------------------------------------- */

export interface EditInput {
  /** Born with the form, so a second click is the same edit. */
  requestId: string;
  /** Null when the address does not change. */
  address: EditAddress | null;
  remove: { lineId: string; quantity: number }[];
  add: { sku: string; quantity: number }[];
  /** CA-5: the EU customer asked for the difference back on the card. */
  toCard: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && !!item)
    : [];

function units(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== "" && Number.isInteger(number) && number >= 0 ? number : null;
}

const REQUIRED_ADDRESS = {
  shippingName: "Escribe el nombre de quien recibe.",
  addressLine1: "Escribe la dirección.",
  postalCode: "Escribe el código postal.",
  city: "Escribe la ciudad.",
} as const;

function parseAddress(raw: Record<string, unknown>, errors: FieldError[]): EditAddress | null {
  const address: EditAddress = {
    shippingName: text(raw.shippingName),
    addressLine1: text(raw.addressLine1),
    addressLine2: text(raw.addressLine2),
    postalCode: text(raw.postalCode),
    city: text(raw.city),
    state: text(raw.state),
    country: "",
    phone: text(raw.phone),
    company: text(raw.company),
  };
  const before = errors.length;
  for (const [key, message] of Object.entries(REQUIRED_ADDRESS)) {
    if (!address[key as keyof typeof REQUIRED_ADDRESS]) {
      errors.push({ path: `address.${key}`, message });
    }
  }
  for (const [key, value] of Object.entries(address) as [string, string][]) {
    if (value.length > ADDRESS_MAX) {
      errors.push({ path: `address.${key}`, message: `Como mucho ${ADDRESS_MAX} caracteres.` });
    }
  }
  const country = normalizeCountry(raw.country);
  if (!country) errors.push({ path: "address.country", message: "Elige un país." });
  else address.country = country;
  return errors.length === before ? address : null;
}

/** Reads what the form sent. */
export function parseEdit(
  input: Record<string, unknown>,
): { ok: true; edit: EditInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const requestId = text(input.requestId);
  if (!UUID.test(requestId)) {
    errors.push({ path: "requestId", message: "Recarga la página y vuelve a intentarlo." });
  }

  const rawAddress = input.address;
  const address =
    rawAddress && typeof rawAddress === "object"
      ? parseAddress(rawAddress as Record<string, unknown>, errors)
      : null;

  const remove: EditInput["remove"] = [];
  for (const item of list(input.remove)) {
    const lineId = text(item.lineId);
    const quantity = units(item.quantity);
    if (!lineId || quantity === null) {
      errors.push({
        path: "remove",
        message: "Las cantidades que se quitan tienen que ser enteras.",
      });
    } else if (quantity > 0) {
      remove.push({ lineId, quantity });
    }
  }

  const add: EditInput["add"] = [];
  for (const item of list(input.add)) {
    const sku = text(item.sku);
    const quantity = units(item.quantity);
    if (!sku && !quantity) continue;
    if (!sku) {
      errors.push({ path: "add", message: "Escribe el SKU del producto que se añade." });
    } else if (quantity === null || quantity === 0 || quantity > MAX_QUANTITY) {
      errors.push({
        path: "add",
        message: `La cantidad de «${sku}» tiene que estar entre 1 y ${MAX_QUANTITY}.`,
      });
    } else {
      add.push({ sku, quantity });
    }
  }
  if (add.length > MAX_ADDED_LINES) {
    errors.push({ path: "add", message: `Como mucho ${MAX_ADDED_LINES} productos nuevos.` });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, edit: { requestId, address, remove, add, toCard: input.toCard === true } };
}

/* -------------------------------------------------------------------------------------------- */
/* The plan                                                                                      */
/* -------------------------------------------------------------------------------------------- */

/** Plan D-2: a variant as the shop sells it today, read by SKU. */
export interface CatalogVariant {
  variantId: number;
  sku: string;
  name: string;
  /** Today's price, before the product's discount. */
  price: number;
  /** Today's price after the product's discount: what the added unit costs. */
  unitPrice: number;
}

export interface RemovedLine {
  lineId: string;
  name: string;
  sku: string;
  variantId: number | null;
  quantity: number;
  /** Units the line keeps; 0 deletes it. */
  remaining: number;
  /** What the units removed were charged. */
  amount: number;
  /** The same units at their price before discounts, for `subtotal`. */
  original: number;
}

export interface AddedLine {
  variantId: number;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  originalPrice: number;
}

export interface EditPlan {
  address: { before: EditAddress; after: EditAddress } | null;
  removed: RemovedLine[];
  added: AddedLine[];
  zone: string | null;
  subtotal: number;
  discount: number;
  shippingBefore: number;
  shippingAfter: number;
  totalBefore: number;
  totalAfter: number;
  /** `totalAfter − totalBefore`: more than 0 makes the order dearer. */
  difference: number;
}

const sameAddress = (a: EditAddress, b: EditAddress): boolean =>
  (Object.keys(a) as (keyof EditAddress)[]).every((key) => a[key] === b[key]);

/** What the products of the order are charged, after discounts: the free-shipping base. */
const productsPaid = (lines: readonly EditLine[]): number =>
  lines
    .filter((line) => line.kind === "product" && line.status !== "refunded")
    .reduce((sum, line) => sum + line.unitPrice * (line.quantity - line.refundedQuantity), 0);

/**
 * CA-1…CA-3, plan D-1…D-3: checks the edit against the order and today's catalog and shipping
 * rules, and works out the new lines, shipping and total. `catalog` holds the SKUs the form added
 * that the shop still sells.
 */
export function planEdit(
  order: OrderForEdit,
  input: EditInput,
  catalog: ReadonlyMap<string, CatalogVariant>,
  rules: ShippingRules,
): { ok: true; plan: EditPlan } | { ok: false; errors: FieldError[] } {
  const blocker = editBlocker(order);
  if (blocker) return { ok: false, errors: [{ path: "status", message: blocker }] };

  const errors: FieldError[] = [];
  // F-060 D-11: its lines are a place in the queue, and its shipping may be the shop's.
  if (order.status === "reserved") {
    if (input.remove.length > 0 || input.add.length > 0) {
      const message =
        "En una reserva solo se puede cambiar la dirección hasta que llegue el stock.";
      return { ok: false, errors: [{ path: "status", message }] };
    }
    if (input.address && input.address.country !== order.address.country) {
      const message = "La dirección de una reserva solo puede cambiar dentro del mismo país.";
      return { ok: false, errors: [{ path: "address.country", message }] };
    }
  }
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const removed: RemovedLine[] = [];
  const seen = new Set<string>();
  for (const entry of input.remove) {
    const line = byId.get(entry.lineId);
    if (!line || seen.has(entry.lineId)) {
      errors.push({ path: "remove", message: "Una de las líneas no es de este pedido." });
      continue;
    }
    seen.add(entry.lineId);
    if (!editableLine(line)) {
      errors.push({
        path: "remove",
        message: `«${line.name}» ya se envió o se reembolsó: no se puede quitar.`,
      });
      continue;
    }
    if (entry.quantity > line.quantity) {
      errors.push({
        path: "remove",
        message: `De «${line.name}» hay ${line.quantity} unidades en el pedido.`,
      });
      continue;
    }
    removed.push({
      lineId: line.id,
      name: line.name,
      sku: line.sku,
      variantId: line.variantId,
      quantity: entry.quantity,
      remaining: line.quantity - entry.quantity,
      amount: line.unitPrice * entry.quantity,
      original: line.originalPrice * entry.quantity,
    });
  }

  const added: AddedLine[] = [];
  for (const entry of input.add) {
    const variant = catalog.get(entry.sku);
    if (!variant) {
      errors.push({
        path: "add",
        message: `No hay ningún producto a la venta con el SKU «${entry.sku}».`,
      });
      continue;
    }
    const twin = added.find((line) => line.variantId === variant.variantId);
    if (twin) twin.quantity += entry.quantity;
    else {
      added.push({
        variantId: variant.variantId,
        sku: variant.sku,
        name: variant.name,
        quantity: entry.quantity,
        unitPrice: variant.unitPrice,
        originalPrice: variant.price,
      });
    }
  }

  const address =
    input.address && !sameAddress(input.address, order.address) ? input.address : null;
  if (!address && removed.length === 0 && added.length === 0 && errors.length === 0) {
    errors.push({ path: "status", message: "No hay nada que cambiar." });
  }

  const removedPaid = removed.reduce((sum, line) => sum + line.amount, 0);
  const addedPaid = added.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const paidAfter = productsPaid(order.lines) - removedPaid + addedPaid;
  if (errors.length === 0 && paidAfter <= 0 && added.length === 0) {
    errors.push({
      path: "remove",
      message: "Quitar todos los productos no es una edición: reembolsa el pedido.",
    });
  }
  if (errors.length > 0) return { ok: false, errors };

  const country = (address ?? order.address).country;
  const productsChanged = removed.length > 0 || added.length > 0;
  let shippingAfter = order.shipping;
  let zone: string | null = null;
  const countryChanged = address !== null && address.country !== order.address.country;
  if (countryChanged || productsChanged) {
    const quote = quoteShipping(country, paidAfter, rules);
    if (quote.kind === "unavailable") {
      return {
        ok: false,
        errors: [{ path: "address.country", message: "No enviamos a ese país." }],
      };
    }
    shippingAfter = quote.charged;
    zone = quote.zone;
  }

  const removedOriginal = removed.reduce((sum, line) => sum + line.original, 0);
  const addedOriginal = added.reduce((sum, line) => sum + line.originalPrice * line.quantity, 0);
  const subtotal = order.subtotal - removedOriginal + addedOriginal;
  const discount = order.discount - (removedOriginal - removedPaid) + (addedOriginal - addedPaid);
  const totalAfter = order.total - removedPaid + addedPaid - order.shipping + shippingAfter;
  return {
    ok: true,
    plan: {
      address: address ? { before: order.address, after: address } : null,
      removed,
      added,
      zone,
      subtotal,
      discount,
      shippingBefore: order.shipping,
      shippingAfter,
      totalBefore: order.total,
      totalAfter,
      difference: totalAfter - order.total,
    },
  };
}

/* -------------------------------------------------------------------------------------------- */
/* The difference                                                                                */
/* -------------------------------------------------------------------------------------------- */

export type Settlement =
  | { kind: "none" }
  | { kind: "refund"; card: number; credit: number }
  /**
   * CA-4, plan D-10: the customer's credit first (`creditUsed`); `due` is what Stripe charges
   * through a pending payment; `waived` is a rest under Stripe's minimum, not charged.
   */
  | { kind: "charge"; creditUsed: number; due: number; waived: number };

/**
 * CA-4, CA-5, plan D-5 and D-10: how the difference is settled. A cheaper order gives the
 * difference back as credit; when the EU customer asks for it on the card, the card gets back
 * what it paid and was not refunded yet, and the rest (what was paid with credit) goes back as
 * credit. A dearer one takes the customer's credit first and charges the rest.
 */
export function settle(
  difference: number,
  toCard: boolean,
  /** What Stripe charged and has not refunded yet, in Rappen. */
  cardLeft: number,
  /** The customer's available credit, in Rappen. */
  available = 0,
): Settlement {
  if (difference === 0) return { kind: "none" };
  if (difference > 0) {
    const creditUsed = Math.min(difference, Math.max(0, available));
    const rest = difference - creditUsed;
    return rest < STRIPE_MINIMUM
      ? { kind: "charge", creditUsed, due: 0, waived: rest }
      : { kind: "charge", creditUsed, due: rest, waived: 0 };
  }
  const back = -difference;
  const card = toCard ? Math.min(back, Math.max(0, cardLeft)) : 0;
  return { kind: "refund", card, credit: back - card };
}
