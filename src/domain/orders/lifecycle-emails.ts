/**
 * F-041: the emails of an order's life after the payment. Pure: `src/lib/order-management.ts`
 * reads the order inside its transaction, asks these functions what to queue and queues it there,
 * so an email only exists for a change that was saved.
 */

import type { TemplateId } from "@/domain/email/outbox";
import type { Locale } from "@/i18n/locales";

/** CA-3 (plan D-4): the «Mis pedidos» page, in each language's own words. */
export const MY_ORDERS_SEGMENT: Record<Locale, string> = {
  es: "mis-pedidos",
  en: "my-orders",
  de: "meine-bestellungen",
};

/** A token as this shop makes them: nothing else is looked up in the database. */
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
export const isAccessToken = (value: unknown): value is string =>
  typeof value === "string" && TOKEN.test(value);

/** CA-3: the localized path of «Mis pedidos» for the order with this secret. */
export function myOrdersPath(locale: Locale, token: string): string {
  return `/${locale}/${MY_ORDERS_SEGMENT[locale]}/${encodeURIComponent(token)}`;
}

/** F-042 plan D-12: the page that pays an edit's difference (also in `src/i18n/routing.ts`). */
export const PAY_SEGMENT: Record<Locale, string> = { es: "pagar", en: "pay", de: "bezahlen" };

export function payUrl(origin: string, locale: Locale, token: string): string {
  return `${origin.replace(/\/$/, "")}/${locale}/${PAY_SEGMENT[locale]}/${encodeURIComponent(token)}`;
}

/** The same, absolute: an email has no origin of its own. */
export function myOrdersUrl(origin: string, locale: Locale, token: string): string {
  return `${origin.replace(/\/$/, "")}${myOrdersPath(locale, token)}`;
}

/** What the emails need of the order. */
export interface LifecycleOrder {
  id: number;
  number: string;
  locale: Locale;
  email: string;
  shippingName: string;
  accessToken: string;
}

/** A line as an email shows it: no prices (plan, «Lo que se guarda en cada email»). */
export interface EmailLine {
  name: string;
  quantity: number;
  /** CA-7: absolute URL of the product's photo, or null without one. */
  image: string | null;
}

export interface ShippedParcel {
  id: string;
  carrier: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
}

/** What `enqueueEmail` takes, minus the transaction. */
export interface LifecycleEmail {
  key: string;
  template: TemplateId;
  locale: Locale;
  to: string;
  orderId: number;
  data: Record<string, unknown>;
}

/** The stored data of «Tu pedido está en camino». */
export interface ShippedEmailData {
  number: string;
  lines: EmailLine[];
  carrier: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** D-2: other lines of the order leave in another parcel. */
  moreToCome: boolean;
  myOrdersUrl: string;
}

/** The stored data of the thank-you that asks for an opinion. */
export interface DeliveredEmailData {
  number: string;
  name: string;
  myOrdersUrl: string;
}

/**
 * CA-1, CA-5 (plan D-2): one email per parcel, in the order's language, with that parcel's lines
 * and tracking. The key carries the parcel, so the same parcel never sends two.
 */
export function shippedEmail(
  order: LifecycleOrder,
  parcel: ShippedParcel,
  lines: readonly EmailLine[],
  moreToCome: boolean,
  origin: string,
): LifecycleEmail {
  const data: ShippedEmailData = {
    number: order.number,
    lines: lines.map((line) => ({ name: line.name, quantity: line.quantity, image: line.image })),
    carrier: parcel.carrier,
    trackingNumber: parcel.trackingNumber,
    trackingUrl: parcel.trackingUrl,
    moreToCome,
    myOrdersUrl: myOrdersUrl(origin, order.locale, order.accessToken),
  };
  return {
    key: `order-shipped:${order.id}:${parcel.id}`,
    template: "order-shipped",
    locale: order.locale,
    to: order.email,
    orderId: order.id,
    data: { ...data },
  };
}

/**
 * CA-2, CA-5 (plan D-3): one email per order, when the whole of it is «Entregado», whichever way
 * it got there (the last parcel or the admin's button).
 */
export function deliveredEmail(order: LifecycleOrder, origin: string): LifecycleEmail {
  const data: DeliveredEmailData = {
    number: order.number,
    name: order.shippingName,
    myOrdersUrl: myOrdersUrl(origin, order.locale, order.accessToken),
  };
  return {
    key: `order-delivered:${order.id}`,
    template: "order-delivered",
    locale: order.locale,
    to: order.email,
    orderId: order.id,
    data: { ...data },
  };
}

/** The stored data of «Tu reserva ya está aquí». */
export interface ReservationReadyEmailData {
  number: string;
  lines: EmailLine[];
  myOrdersUrl: string;
}

/** F-060 CA-11: one email per reservation, when all of it has its stock. */
export function reservationReadyEmail(
  order: LifecycleOrder,
  lines: readonly EmailLine[],
  origin: string,
): LifecycleEmail {
  const data: ReservationReadyEmailData = {
    number: order.number,
    lines: lines.map((line) => ({ name: line.name, quantity: line.quantity, image: line.image })),
    myOrdersUrl: myOrdersUrl(origin, order.locale, order.accessToken),
  };
  return {
    key: `reservation-ready:${order.id}`,
    template: "reservation-ready",
    locale: order.locale,
    to: order.email,
    orderId: order.id,
    data: { ...data },
  };
}

/* -------------------------------------------------------------------------------------------- */
/* «Mis pedidos»: what the customer is told                                                      */
/* -------------------------------------------------------------------------------------------- */

/** The states of the panel, in the six things a customer cares about. */
export type CustomerStatus =
  "received" | "reserved" | "preparing" | "shipped" | "delivered" | "cancelled";

const CUSTOMER_STATUS: Record<string, CustomerStatus> = {
  paid: "received",
  reserved: "reserved",
  preparing: "preparing",
  shipped: "shipped",
  delivered: "delivered",
  // Refunds and exchanges are told by their own emails (F-043, F-044); here the order is shown
  // as it last was for the parcel.
  exchange: "delivered",
  cancelled: "cancelled",
  refunded: "cancelled",
};

export function customerStatus(status: string): CustomerStatus {
  return CUSTOMER_STATUS[status] ?? "received";
}

/** A line of «Mis pedidos»: sent, on its way to be sent, waiting for stock, or given back. */
export type CustomerLineStatus = "pending" | "reserved" | "shipped" | "refunded";

export function customerLineStatus(status: string): CustomerLineStatus {
  return status === "shipped" || status === "refunded" || status === "reserved"
    ? status
    : "pending";
}

/** Only web links leave for the customer's browser. */
export function safeTrackingUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
