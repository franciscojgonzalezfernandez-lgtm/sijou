import { isExpired, type Lot } from "./lots";
import { addDays } from "./move";

/**
 * Stock automations and «Ofertas» (F-014). A lot near its expiry moves, whole, to the offer pool
 * (D-2); an expired lot is written off (D-4); a variant at or under the low-stock threshold
 * alerts once until it recovers (D-7).
 */

export const MIN_OFFER_DISCOUNT = 5;
export const MAX_OFFER_DISCOUNT = 90;
export const DEFAULT_OFFER_DISCOUNT = 30;

/** D-1: a whole percentage from 5 to 90. */
export function isValidOfferDiscount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_OFFER_DISCOUNT &&
    value <= MAX_OFFER_DISCOUNT
  );
}

/** Swiss prices end in 0 or 5 Rappen. */
const STEP = 5;

/**
 * D-1: the offer price in CHF: the normal price less `percent`, rounded to 5 Rappen, never under
 * 0.05. An invalid percentage falls back to the default.
 */
export function offerPrice(price: number, percent: unknown): number {
  const discount = isValidOfferDiscount(percent) ? percent : DEFAULT_OFFER_DISCOUNT;
  const rappen = Math.round(price * 100);
  const reduced = Math.round((rappen * (100 - discount)) / 100 / STEP) * STEP;
  return Math.max(STEP, reduced) / 100;
}

/** CA-1, D-5: a normal lot with units whose expiry falls within the next `days` days. */
export function goesOnOffer(
  lot: Pick<Lot, "expiresAt" | "quantityAvailable" | "onOffer">,
  today: string,
  days: number,
): boolean {
  return (
    lot.onOffer !== true &&
    lot.quantityAvailable > 0 &&
    lot.expiresAt !== null &&
    !isExpired(lot, today) &&
    lot.expiresAt <= addDays(today, days)
  );
}

/** CA-4, D-4: a lot whose expiry day is over and that still holds units. */
export function mustRetire(lot: Pick<Lot, "expiresAt" | "quantityAvailable">, today: string) {
  return lot.quantityAvailable > 0 && isExpired(lot, today);
}

export interface VariantStock {
  variantId: number;
  /** Normal units: not expired, not on offer. */
  available: number;
}

/**
 * CA-6, D-7: which variants to alert (at or under the threshold, not alerted yet) and which to
 * forget (back over it, or no longer watched), so they can alert again.
 */
export function lowStockChanges(
  stocks: readonly VariantStock[],
  alerted: ReadonlySet<number>,
  threshold: number,
): { alert: number[]; clear: number[] } {
  const alert: number[] = [];
  const clear: number[] = [];
  const watched = new Set<number>();
  for (const { variantId, available } of stocks) {
    watched.add(variantId);
    const low = available <= threshold;
    if (low && !alerted.has(variantId)) alert.push(variantId);
    if (!low && alerted.has(variantId)) clear.push(variantId);
  }
  for (const id of alerted) if (!watched.has(id)) clear.push(id);
  return { alert, clear };
}

export interface DigestLot {
  product: string;
  sku: string;
  lot: string;
  units: number;
  /** `YYYY-MM-DD`. */
  expiresAt: string;
}

export interface DigestVariant {
  product: string;
  sku: string;
  units: number;
}

/** F-061 CA-1, CA-2: a reserved line near its latest date, or past it. */
export interface DigestReservation {
  number: string;
  product: string;
  units: number;
  /** `YYYY-MM-DD`. */
  until: string;
}

/** CA-5, D-8: the daily email to the admin. */
export interface Digest {
  day: string;
  offered: DigestLot[];
  expiring: DigestLot[];
  lowStock: DigestVariant[];
  atRisk: DigestReservation[];
  /** Overdue since the last run: their customers have just been asked. */
  overdue: DigestReservation[];
}

/** CA-5: nothing to tell, so no email. */
export function digestIsEmpty(digest: Digest): boolean {
  const { offered, expiring, lowStock, atRisk, overdue } = digest;
  return [offered, expiring, lowStock, atRisk, overdue].every((rows) => rows.length === 0);
}
