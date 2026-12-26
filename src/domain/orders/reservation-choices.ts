import type { TemplateId } from "@/domain/email/outbox";
import { isDay } from "@/domain/stock/lots";
import type { Locale } from "@/i18n/locales";

import type { LifecycleOrder } from "./lifecycle-emails";
import type { LineStatus } from "./management";

/**
 * F-061: a reservation past its latest date. Pure: `src/lib/reservation-choices.ts` reads and
 * writes. The customer chooses between waiting and cancelling, on a page behind a secret link.
 */

export const CHOICES = ["wait", "cancel"] as const;
export type Choice = (typeof CHOICES)[number];

export const isChoice = (value: unknown): value is Choice =>
  (CHOICES as readonly unknown[]).includes(value);

/** D-4: the page that asks (also in `src/i18n/routing.ts`). */
export const RESERVATION_SEGMENT: Record<Locale, string> = {
  es: "reserva",
  en: "reservation",
  de: "reservierung",
};

/** The link of a choice, with one of the two marked. Opening it changes nothing. */
export function reservationUrl(
  origin: string,
  locale: Locale,
  token: string,
  choice: Choice | null = null,
): string {
  const path = `/${locale}/${RESERVATION_SEGMENT[locale]}/${encodeURIComponent(token)}`;
  return `${origin.replace(/\/$/, "")}${path}${choice ? `?choice=${choice}` : ""}`;
}

/** What the page shows: `open` asks; `waiting` was chosen; the rest have nothing to choose. */
export type ChoiceView = "open" | "waiting" | "cancelled" | "served" | "newDate";

export interface ChoiceState {
  choice: Choice | null;
  lineStatus: LineStatus;
  /** The date this choice is about, and the line's date now (`YYYY-MM-DD`). */
  until: string;
  lineUntil: string | null;
}

export function choiceView({ choice, lineStatus, until, lineUntil }: ChoiceState): ChoiceView {
  if (choice === "cancel" || lineStatus === "refunded") return "cancelled";
  if (lineStatus !== "reserved") return "served";
  if (lineUntil !== until) return "newDate";
  return choice === "wait" ? "waiting" : "open";
}

/**
 * CA-3, D-7: the link chooses once. Who chose to wait may still cancel while there is no new
 * date, but only from the account (`owner`: signed in as the order's customer).
 */
export function mayChoose(view: ChoiceView, choice: Choice, owner: boolean): boolean {
  return view === "open" || (view === "waiting" && choice === "cancel" && owner);
}

export interface CancelLine {
  id: string;
  kind: "product" | "packaging";
  status: LineStatus;
  quantity: number;
  refundedQuantity: number;
}

/**
 * CA-4 and decision 1: what cancelling one reserved line gives back. All its units and, when no
 * other product is left in the order, the packaging and the shipping too: nothing will be sent.
 * The packaging was taken from the stock with the payment, so it goes back to it.
 */
export function cancelRefund(
  lines: readonly CancelLine[],
  lineId: string,
  shippingLeft: boolean,
): { lines: { lineId: string; quantity: number; restock: boolean }[]; shipping: boolean } {
  const last = !lines.some(
    (line) => line.kind === "product" && line.id !== lineId && line.status !== "refunded",
  );
  return {
    lines: lines
      .filter(
        (line) =>
          line.id === lineId || (last && line.kind === "packaging" && line.status !== "refunded"),
      )
      .map((line) => ({
        lineId: line.id,
        quantity: line.quantity - line.refundedQuantity,
        restock: line.kind === "packaging",
      })),
    shipping: last && shippingLeft,
  };
}

/** CA-5: the error of a new latest date, or null. It has to be ahead, that day included. */
export function newDateError(value: unknown, today: string): string | null {
  if (!isDay(value)) return "Elige una fecha.";
  return value < today ? "La nueva fecha no puede haber pasado ya." : null;
}

/** One reserved line, for its emails. */
export interface ReservedLine {
  id: string;
  name: string;
  units: number;
  /** `YYYY-MM-DD`. */
  until: string;
}

interface ReservationEmail {
  key: string;
  template: TemplateId;
  locale: Locale;
  to: string;
  orderId: number;
  data: Record<string, unknown>;
}

/** CA-2, D-3: one email per line and date, with its two links. */
export function overdueEmail(
  order: LifecycleOrder,
  line: ReservedLine,
  token: string,
  origin: string,
): ReservationEmail {
  return {
    key: `reservation-overdue:${line.id}:${line.until}`,
    template: "reservation-overdue",
    locale: order.locale,
    to: order.email,
    orderId: order.id,
    data: {
      number: order.number,
      name: line.name,
      units: line.units,
      until: line.until,
      waitUrl: reservationUrl(origin, order.locale, token, "wait"),
      cancelUrl: reservationUrl(origin, order.locale, token, "cancel"),
    },
  };
}

/** Decision 2: the answer to who chose to wait, once per line and new date. */
export function newDateEmail(
  order: LifecycleOrder,
  line: ReservedLine,
  myOrdersUrl: string,
): ReservationEmail {
  return {
    key: `reservation-new-date:${line.id}:${line.until}`,
    template: "reservation-new-date",
    locale: order.locale,
    to: order.email,
    orderId: order.id,
    data: {
      number: order.number,
      name: line.name,
      units: line.units,
      until: line.until,
      myOrdersUrl,
    },
  };
}
