import type { RestockType } from "@/domain/products/status";
import { isVisibleInStore } from "@/domain/products/status";

/**
 * F-063: «Avísame cuando vuelva». Pure rules; `src/lib/restock-notices.ts` reads and writes.
 */

/** More open notices than anyone needs; keeps one account from growing the table without end. */
export const MAX_OPEN_NOTICES = 100;

/** CA-4, plan D-3: a variant came back when it had no units and now has some. */
export function restocked(before: number, after: number): boolean {
  return before <= 0 && after > 0;
}

export interface NoticeTarget {
  status: string | null | undefined;
  kind: string | null | undefined;
  restockType: RestockType | null | undefined;
  /** The variant is active. */
  active: boolean;
  /** Units available today. */
  available: number;
}

/**
 * CA-1, plan D-2: the button shows (and the action is accepted) on an active, sold-out variant of
 * a visible product that comes back: not limited editions, not packs (their stock is their
 * components').
 */
export function canSubscribe(target: NoticeTarget): boolean {
  return (
    isVisibleInStore(target.status, target.kind) &&
    target.kind !== "pack" &&
    (target.restockType ?? "replenishable") === "replenishable" &&
    target.active &&
    target.available <= 0
  );
}
