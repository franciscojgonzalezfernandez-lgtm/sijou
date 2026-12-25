import type { RestockType } from "@/domain/products/status";
import { isVisibleInStore } from "@/domain/products/status";

/**
 * F-060: prepaid reservations. Pure rules; `src/lib/reservations.ts` reads and writes. The queue
 * is every reserved line of a variant, oldest order first.
 */

export interface ReservationTarget {
  status: string | null | undefined;
  kind: string | null | undefined;
  restockType: RestockType | null | undefined;
  /** The variant is active. */
  active: boolean;
  /** Normal units that can be sold today (lots on offer do not count, F-014 D-3). */
  available: number;
  /** `YYYY-MM-DD`: the latest day the shop promises to send it, or null without a promise. */
  restockBy: string | null;
}

/**
 * CA-1, plan D-1: an active, sold-out variant of a visible product that comes back, with its
 * latest date still ahead (that day included). Never a pack, packaging or a limited edition.
 */
export function canReserve(target: ReservationTarget, today: string): boolean {
  return (
    isVisibleInStore(target.status, target.kind) &&
    target.kind !== "pack" &&
    target.kind !== "packaging" &&
    (target.restockType ?? "replenishable") === "replenishable" &&
    target.active &&
    target.available <= 0 &&
    target.restockBy !== null &&
    target.restockBy >= today
  );
}

/** CA-1, CA-2: the latest day of a variant that can be reserved today, or null. */
export function reserveUntil(target: ReservationTarget, today: string): string | null {
  return canReserve(target, today) ? target.restockBy : null;
}

/**
 * CA-9, CA-10: which lines of the queue `units` serve, in order. A line is never split: one that
 * does not fit whole keeps its place and the next one that fits is served. Returns their indexes.
 */
export function serveQueue(units: number, queue: readonly { quantity: number }[]): number[] {
  let left = units;
  const served: number[] = [];
  queue.forEach((line, index) => {
    if (line.quantity > left) return;
    left -= line.quantity;
    served.push(index);
  });
  return served;
}

/**
 * CA-11, plan D-10: a reservation is ready to prepare once no line waits for stock and at least
 * one product is there to be sent.
 */
export function reservationReady(
  lines: readonly { kind: "product" | "packaging"; status: string }[],
): boolean {
  return (
    !lines.some((line) => line.status === "reserved") &&
    lines.some((line) => line.kind === "product" && line.status === "allocated")
  );
}

export type ReservationDue = "onTime" | "atRisk" | "overdue";

/** F-062 D-5: days before the latest date a reservation counts as at risk (F-061 CA-1). */
export const RESERVATION_WARNING_DAYS = 7;

/**
 * F-062 CA-4, F-061 D-1: overdue from the day after its latest day; at risk while `days` days or
 * fewer are left, the day itself included. Zurich days, `YYYY-MM-DD`.
 */
export function reservationDue(
  reservedUntil: string | null,
  today: string,
  days: number = RESERVATION_WARNING_DAYS,
): ReservationDue {
  if (reservedUntil === null) return "onTime";
  if (reservedUntil < today) return "overdue";
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + days);
  return reservedUntil <= limit.toISOString().slice(0, 10) ? "atRisk" : "onTime";
}

export const DEMAND_SORTS = ["reservas", "unidades", "antiguedad"] as const;
export type DemandSort = (typeof DEMAND_SORTS)[number];

/** The panel's order, from its URL. Most reservations first unless it says otherwise (D-3). */
export function demandSort(value: unknown): DemandSort {
  return DEMAND_SORTS.find((sort) => sort === value) ?? "reservas";
}

/** F-062 CA-1: what customers wait for in one variant. */
export interface Demand {
  variantId: number;
  reservations: number;
  units: number;
  /** ISO instant of the oldest reservation, or null when there are only restock notices. */
  oldest: string | null;
  notices: number;
}

/** CA-2, D-3: a total, stable order. «antiguedad» puts the longest wait first. */
export function sortDemand<T extends Demand>(rows: readonly T[], sort: DemandSort): T[] {
  // ISO instants sort as text, and «~» goes after any digit: no reservation, last.
  const age = (a: T, b: T) => {
    const [x, y] = [a.oldest ?? "~", b.oldest ?? "~"];
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const reservations = (a: T, b: T) => b.reservations - a.reservations;
  const units = (a: T, b: T) => b.units - a.units;
  const first = { reservas: reservations, unidades: units, antiguedad: age }[sort];
  return rows.toSorted(
    (a, b) =>
      first(a, b) ||
      reservations(a, b) ||
      units(a, b) ||
      age(a, b) ||
      b.notices - a.notices ||
      a.variantId - b.variantId,
  );
}
