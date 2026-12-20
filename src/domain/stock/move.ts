import { fefoOrder, isExpired, type Lot } from "./lots";
import type { FieldError, ManualReason } from "./movements";

/**
 * F-019: one «Mover stock» form instead of «Registrar lote» + «Ajustar stock». The form decides
 * which F-013 endpoint to call; the endpoints still validate, lock and log (constitution IV).
 */
export type Direction = "add" | "remove";

/** The lot field's value for a lot that does not exist yet (only when adding). */
export const NEW_LOT = "new";

/** CA-2, CA-3: reasons each mode offers, in the order the admin lists them. */
export function moveReasons(direction: Direction, newLot: boolean): readonly ManualReason[] {
  if (newLot) return [];
  return direction === "add"
    ? ["receipt", "correction", "other"]
    : ["breakage", "gift", "correction", "other"];
}

/** CA-2: adding starts on a new lot and on goods receipt; CA-3: removing has no default reason. */
export function defaultReason(direction: Direction): ManualReason | "" {
  return direction === "add" ? "receipt" : "";
}

/**
 * CA-2, CA-3: the lot preselected for a mode. Adding → a new lot. Removing → the first lot that
 * would be sold (FEFO, not expired, with units); else the first with units; else none.
 */
export function defaultLot(direction: Direction, lots: readonly Lot[], today: string): string {
  if (direction === "add") return NEW_LOT;
  const ordered = fefoOrder(lots).filter((lot) => lot.quantityAvailable > 0);
  const lot = ordered.find((l) => !isExpired(l, today)) ?? ordered[0];
  return lot ? String(lot.id) : "";
}

export interface Move {
  direction: Direction;
  /** A lot id, or `NEW_LOT`. */
  lot: string;
  quantity: string;
  code: string;
  expiresAt: string;
  reason: string;
  comment: string;
}

export type MoveRequest =
  { ok: true; path: string; body: Record<string, unknown> } | { ok: false; errors: FieldError[] };

/**
 * CA-2…CA-4: the request for a move. The quantity is always typed positive and the mode sets the
 * sign. Only what the browser can check is checked here; the server checks the rest.
 */
export function moveRequest(move: Move, variantId: number): MoveRequest {
  const errors: FieldError[] = [];
  const newLot = move.lot === NEW_LOT;
  if (move.lot === "" || (newLot && move.direction === "remove")) {
    errors.push({ path: "lot", message: "Elige el lote." });
  }
  const quantity = move.quantity.trim() === "" ? Number.NaN : Number(move.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) {
    errors.push({ path: "quantity", message: "Indica un número entero de unidades, 1 o más." });
  }
  if (errors.length > 0) return { ok: false, errors };
  if (newLot) {
    return {
      ok: true,
      path: "/receive",
      body: { variant: variantId, code: move.code, quantity, expiresAt: move.expiresAt },
    };
  }
  return {
    ok: true,
    path: `/${move.lot}/adjust`,
    body: {
      delta: move.direction === "add" ? quantity : -quantity,
      reason: move.reason,
      comment: move.comment,
    },
  };
}

/** Server errors of an adjustment speak of `delta`; the form calls that field Cantidad. */
export function moveErrors(errors: readonly FieldError[] | undefined): Record<string, string> {
  return Object.fromEntries(
    (errors ?? []).map((e) => [e.path === "delta" ? "quantity" : e.path, e.message]),
  );
}

/** `day` plus `days` calendar days, both `YYYY-MM-DD`. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type LotTone = "expired" | "soon" | "ok";

/** CA-7: a lot is «Caduca pronto» from `warningDays` before its expiry day until that day. */
export function lotTone(lot: Pick<Lot, "expiresAt">, today: string, warningDays: number): LotTone {
  if (lot.expiresAt === null) return "ok";
  if (lot.expiresAt < today) return "expired";
  return lot.expiresAt <= addDays(today, warningDays) ? "soon" : "ok";
}

export type StockTone = "out" | "low" | "ok";

/** CA-7, CA-10: 0 is «Agotado», up to the low-stock threshold is low. */
export function stockTone(available: number, lowThreshold: number): StockTone {
  if (available <= 0) return "out";
  return available <= lowThreshold ? "low" : "ok";
}

export interface StockSummary {
  available: number;
  expired: number;
  soon: number;
  /** F-014: units sold only in «Ofertas» (not counted in `available`). */
  offer: number;
  /** Lots that still hold units. */
  lots: number;
}

/** CA-7: the figures at the top of the Stock block. */
export function stockSummary(
  lots: readonly Lot[],
  today: string,
  warningDays: number,
): StockSummary {
  const summary: StockSummary = { available: 0, expired: 0, soon: 0, offer: 0, lots: 0 };
  for (const lot of lots) {
    if (lot.quantityAvailable <= 0) continue;
    summary.lots += 1;
    const tone = lotTone(lot, today, warningDays);
    if (tone === "expired") {
      summary.expired += lot.quantityAvailable;
      continue;
    }
    if (tone === "soon") summary.soon += lot.quantityAvailable;
    if (lot.onOffer === true) summary.offer += lot.quantityAvailable;
    else summary.available += lot.quantityAvailable;
  }
  return summary;
}
