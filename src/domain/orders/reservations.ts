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
