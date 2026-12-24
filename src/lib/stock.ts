import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { describeActor } from "@/domain/audit/diff";
import {
  allocate,
  expiryDay,
  expiryTimestamp,
  type Lot,
  type Pool,
  type Take,
  zurichToday,
} from "@/domain/stock/lots";
import { goesOnOffer, mustRetire } from "@/domain/stock/offers";
import { restocked } from "@/domain/stock/restock";
import {
  type FieldError,
  type Reason,
  type Reference,
  validateAdjustment,
  validateLotEntry,
} from "@/domain/stock/movements";

import { resolveSettings } from "@/domain/settings/settings";

import { assignReservations, lockQueue } from "./reservations";
import { notifyRestocked, unitsAvailable } from "./restock-notices";

/**
 * Every change to stock quantities (F-013, constitution IV, ADR-06). Each operation runs in one
 * Postgres transaction, locks the lot rows it reads with `FOR UPDATE`, and writes one
 * `stock_movements` row per lot it changes. Plain SQL on purpose (plan D-4): Payload's Local API
 * cannot lock rows, and no Payload hook may run between the read and the write.
 *
 * Nothing else writes `lots.quantity_available`: the field is read-only in Payload, the
 * collections refuse API creates, and the database refuses negative quantities.
 */

type Db = Payload["db"]["drizzle"];
/** A transaction from `db.transaction()`, also accepted from a caller (F-033). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A refused operation, with errors per form field in Spanish. */
export class StockError extends Error {
  constructor(readonly errors: FieldError[]) {
    super(errors.map((e) => e.message).join(" "));
    this.name = "StockError";
  }
}

export interface StockLot extends Lot {
  variantId: number;
  quantityInitial: number;
}

interface LotRow extends Record<string, unknown> {
  id: number;
  variant_id: number;
  code: string;
  quantity_initial: number;
  quantity_available: number;
  received_at: Date | string;
  expires_at: Date | string | null;
  offer_since: Date | string | null;
}

const iso = (value: Date | string) =>
  (value instanceof Date ? value : new Date(value)).toISOString();

function toLot(row: LotRow): StockLot {
  return {
    id: Number(row.id),
    variantId: Number(row.variant_id),
    code: row.code,
    quantityInitial: Number(row.quantity_initial),
    quantityAvailable: Number(row.quantity_available),
    receivedAt: iso(row.received_at),
    expiresAt: row.expires_at === null ? null : expiryDay(iso(row.expires_at)),
    onOffer: row.offer_since !== null,
  };
}

const LOT_COLUMNS = sql`id, variant_id, code, quantity_initial, quantity_available, received_at, expires_at, offer_since`;

/** CA-3 in SQL: the same order as `fefoOrder`, so rows are always locked in one order. */
const FEFO = sql`expires_at ASC NULLS LAST, received_at ASC, id ASC`;

interface Movement {
  variantId: number;
  variantSku: string;
  lotId: number;
  lotCode: string;
  delta: number;
  quantityAfter: number;
  reason: Reason;
  comment?: string | null;
  refType: Reference;
  refId?: string | null;
  actor: { actorId: number | null; actorEmail: string | null };
}

/** CA-6: one immutable row per change. */
async function insertMovement(tx: Tx, m: Movement): Promise<void> {
  await tx.execute(sql`
    INSERT INTO stock_movements
      (at, variant_id, variant_sku, lot_id, lot_code, delta, quantity_after, reason, comment,
       ref_type, ref_id, actor_id, actor_email)
    VALUES
      (now(), ${m.variantId}, ${m.variantSku}, ${m.lotId}, ${m.lotCode}, ${m.delta},
       ${m.quantityAfter}, ${m.reason}, ${m.comment ?? null}, ${m.refType}, ${m.refId ?? null},
       ${m.actor.actorId}, ${m.actor.actorEmail})`);
}

async function variantInfo(
  tx: Tx,
  variantId: number,
): Promise<{ sku: string; productId: number | null; pack: boolean } | null> {
  const { rows } = await tx.execute<{
    sku: string;
    product_id: number | null;
    kind: string | null;
  }>(sql`
    SELECT v.sku, v.product_id, p.kind FROM variants v LEFT JOIN products p ON p.id = v.product_id
    WHERE v.id = ${variantId}`);
  const row = rows[0];
  return row
    ? {
        sku: row.sku,
        productId: row.product_id === null ? null : Number(row.product_id),
        pack: row.kind === "pack",
      }
    : null;
}

export const PACK_HAS_NO_STOCK = "Un pack no tiene stock propio: da entrada a sus componentes.";

export interface LotEntry {
  variantId: number;
  code: unknown;
  quantity: unknown;
  /** `YYYY-MM-DD` or empty. */
  expiresAt?: unknown;
  /** ISO timestamp; now when absent. */
  receivedAt?: string;
}

/** F-014 D-6: the `offerDaysBeforeExpiry` setting, in plain SQL like the rest of this module. */
async function offerDays(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ days: number | string | null }>(
    sql`SELECT offer_days_before_expiry AS days FROM settings LIMIT 1`,
  );
  const days = rows[0]?.days;
  return resolveSettings({
    offerDaysBeforeExpiry: days === null || days === undefined ? null : Number(days),
  }).offerDaysBeforeExpiry;
}

/** F-014 D-2: a lot moves, whole, to «Ofertas»; the movement keeps its quantity (delta 0). */
async function putOnOffer(tx: Tx, lot: StockLot, sku: string, refType: Reference) {
  await tx.execute(
    sql`UPDATE lots SET offer_since = now(), updated_at = now() WHERE id = ${lot.id}`,
  );
  await insertMovement(tx, {
    variantId: lot.variantId,
    variantSku: sku,
    lotId: lot.id,
    lotCode: lot.code,
    delta: 0,
    quantityAfter: lot.quantityAvailable,
    reason: "offer",
    comment: `${lot.quantityAvailable} uds. pasan a Ofertas`,
    refType,
    refId: String(lot.id),
    actor: { actorId: null, actorEmail: null },
  });
}

/** HU-1, CA-1, CA-1b, CA-6: a new lot and its receipt movement. */
export async function receiveLot(
  payload: Payload,
  user: unknown,
  entry: LotEntry,
): Promise<{ lot: StockLot; expired: boolean; onOffer: boolean }> {
  const today = zurichToday();
  const { errors, expired } = validateLotEntry(entry, today);
  if (errors.length > 0) throw new StockError(errors);
  const code = String(entry.code).trim();
  const quantity = entry.quantity as number;
  const expiresAt =
    typeof entry.expiresAt === "string" && entry.expiresAt !== ""
      ? expiryTimestamp(entry.expiresAt)
      : null;
  const receivedAt = entry.receivedAt ?? new Date().toISOString();

  const result = await payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const variant = await variantInfo(tx, entry.variantId);
    if (variant === null)
      throw new StockError([{ path: "variant", message: "La variante no existe." }]);
    // F-015 CA-3: a pack's stock comes from its components.
    if (variant.pack) throw new StockError([{ path: "variant", message: PACK_HAS_NO_STOCK }]);
    const sku = variant.sku;
    // D-2: unique per variant. The UNIQUE constraint backs this up under concurrency.
    const { rows: taken } = await tx.execute(
      sql`SELECT 1 FROM lots WHERE variant_id = ${entry.variantId} AND code = ${code}`,
    );
    if (taken.length > 0) {
      throw new StockError([
        { path: "code", message: "Esta variante ya tiene un lote con este código." },
      ]);
    }
    // F-063 D-3: the variant's units before this lot, to tell a comeback. No extra locks: the
    // notices are locked and closed in `notifyRestocked`, so a race never sends one twice.
    const before = await unitsAvailable(tx, entry.variantId);
    const { rows } = await tx.execute<LotRow>(sql`
      INSERT INTO lots (variant_id, code, quantity_initial, quantity_available, received_at, expires_at)
      VALUES (${entry.variantId}, ${code}, ${quantity}, ${quantity}, ${receivedAt}, ${expiresAt})
      RETURNING ${LOT_COLUMNS}`);
    const lot = toLot(rows[0] as LotRow);
    await insertMovement(tx, {
      variantId: lot.variantId,
      variantSku: sku,
      lotId: lot.id,
      lotCode: lot.code,
      delta: quantity,
      quantityAfter: quantity,
      reason: "receipt",
      refType: "lot",
      refId: String(lot.id),
      actor: describeActor(user),
    });
    // F-014 D-6: a lot already within the offer window goes straight to «Ofertas».
    const onOffer = goesOnOffer(lot, today, await offerDays(tx));
    if (onOffer) await putOnOffer(tx, lot, sku, "lot");
    // F-060 CA-9: reservations first; the notices only when something is left for sale.
    await assignReservations(payload, tx, entry.variantId);
    if (restocked(before, await unitsAvailable(tx, entry.variantId))) {
      await notifyRestocked(payload, tx, entry.variantId);
    }
    return { lot: { ...lot, onOffer }, expired, onOffer, productId: variant.productId };
  });
  // F-021 D-3: after the commit, so a listing rebuilt at once already sees the new units.
  expireProductStock(result.productId);
  return { lot: result.lot, expired: result.expired, onOffer: result.onOffer };
}

export interface Adjustment {
  lotId: number;
  delta: unknown;
  reason: unknown;
  comment?: unknown;
}

/** HU-2, CA-4, CA-5, CA-6: a manual change to one lot, with its reason. */
export async function adjustLot(
  payload: Payload,
  user: unknown,
  adjustment: Adjustment,
): Promise<StockLot> {
  const { after, productId } = await payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const { rows } = await tx.execute<LotRow>(
      sql`SELECT ${LOT_COLUMNS} FROM lots WHERE id = ${adjustment.lotId} FOR UPDATE`,
    );
    const row = rows[0];
    if (!row) throw new StockError([{ path: "lot", message: "El lote no existe." }]);
    const lot = toLot(row);
    const errors = validateAdjustment(adjustment, lot.quantityAvailable);
    if (errors.length > 0) throw new StockError(errors);
    const delta = adjustment.delta as number;
    // F-063 D-3: only a positive change can bring a variant back.
    const before = delta > 0 ? await unitsAvailable(tx, lot.variantId) : 0;
    const { rows: updated } = await tx.execute<LotRow>(sql`
      UPDATE lots SET quantity_available = quantity_available + ${delta}, updated_at = now()
      WHERE id = ${lot.id} RETURNING ${LOT_COLUMNS}`);
    const after = toLot(updated[0] as LotRow);
    const comment = typeof adjustment.comment === "string" ? adjustment.comment.trim() : "";
    const variant = await variantInfo(tx, lot.variantId);
    await insertMovement(tx, {
      variantId: lot.variantId,
      variantSku: variant?.sku ?? "",
      lotId: lot.id,
      lotCode: lot.code,
      delta,
      quantityAfter: after.quantityAvailable,
      reason: adjustment.reason as Reason,
      comment: comment || null,
      refType: "adjustment",
      actor: describeActor(user),
    });
    if (delta > 0) await assignReservations(payload, tx, lot.variantId);
    if (delta > 0 && restocked(before, await unitsAvailable(tx, lot.variantId))) {
      await notifyRestocked(payload, tx, lot.variantId);
    }
    return { after, productId: variant?.productId ?? null };
  });
  expireProductStock(productId);
  return after;
}

export interface Consumption {
  variantId: number;
  quantity: number;
  reason: Extract<Reason, "sale" | "expiry" | "exchange">;
  refType: Extract<Reference, "order" | "expiry">;
  refId?: string | null;
  /** F-014 D-3: normal lots by default; «Ofertas» sells from offer lots only (phase 2). */
  pool?: Pool;
}

export type ConsumeResult =
  { ok: true; takes: Take[]; productId: number | null } | { ok: false; missing: number };

/**
 * CA-3, CA-5, CA-8: takes `quantity` units of a variant, earliest expiry first. All or nothing:
 * when there are not enough units, nothing changes. The lots are locked, so two sales of the
 * last unit never both succeed. Pass `tx` to join the caller's transaction (F-033 saves the
 * order in the same one, and calls `expireProductStock(result.productId)` after committing);
 * by the system, so no actor.
 */
export async function consume(
  payload: Payload,
  consumption: Consumption,
  tx?: Tx,
): Promise<ConsumeResult> {
  const run = async (t: Tx): Promise<ConsumeResult> => {
    const { rows } = await t.execute<LotRow>(sql`
      SELECT ${LOT_COLUMNS} FROM lots
      WHERE variant_id = ${consumption.variantId} AND quantity_available > 0
      ORDER BY ${FEFO} FOR UPDATE`);
    const lots = rows.map(toLot);
    const allocation = allocate(lots, consumption.quantity, zurichToday(), consumption.pool);
    if (!allocation.ok) return allocation;
    const variant = await variantInfo(t, consumption.variantId);
    const sku = variant?.sku ?? "";
    for (const take of allocation.takes) {
      const lot = lots.find((l) => l.id === take.lotId) as StockLot;
      const { rows: updated } = await t.execute<{ quantity_available: number }>(sql`
        UPDATE lots SET quantity_available = quantity_available - ${take.quantity}, updated_at = now()
        WHERE id = ${take.lotId} RETURNING quantity_available`);
      await insertMovement(t, {
        variantId: consumption.variantId,
        variantSku: sku,
        lotId: lot.id,
        lotCode: lot.code,
        delta: -take.quantity,
        quantityAfter: Number(updated[0]?.quantity_available),
        reason: consumption.reason,
        refType: consumption.refType,
        refId: consumption.refId ?? null,
        actor: { actorId: null, actorEmail: null },
      });
    }
    return { ...allocation, productId: variant?.productId ?? null };
  };
  // F-021 D-3: inside a caller's transaction the caller expires `stockTag` after its commit.
  if (tx) return run(tx);
  const result = await payload.db.drizzle.transaction(run);
  if (result.ok) expireProductStock(result.productId);
  return result;
}

/** F-044 CA-3: units of a returned order line put back where they came from. */
export interface Return {
  variantId: number;
  quantity: number;
  orderId: number;
  actor: { actorId: number | null; actorEmail: string | null };
  /** F-043 D-4: a lot of the same variant chosen by the admin, instead of the sale's. */
  lotId?: number | null;
}

/**
 * F-044 CA-3, plan D-2: puts returned units back into the lots that the order's sale took them
 * from (its `sale` movements for the variant, less what was already returned), one `return`
 * movement per lot. Refused (`missing`) when the sale left fewer units than that. Joins the
 * caller's transaction, which expires `stockTag` of `productId` after its commit.
 */
export async function returnToLots(
  payload: Payload,
  tx: Tx,
  back: Return,
): Promise<
  { ok: true; productId: number | null } | { ok: false; missing: number; wrongLot?: true }
> {
  const ref = String(back.orderId);
  if (back.lotId) {
    // F-043 D-4: any lot of the variant that has not expired.
    const { rows: chosen } = await tx.execute<{ id: number }>(sql`
      SELECT id FROM lots
      WHERE id = ${back.lotId} AND variant_id = ${back.variantId}
        AND (expires_at IS NULL OR expires_at > now())
      FOR UPDATE`);
    if (chosen.length === 0) return { ok: false, missing: back.quantity, wrongLot: true };
  }
  const { rows: sold } = await tx.execute<{ lot_id: number; units: number }>(sql`
    SELECT lot_id, sum(-delta)::int AS units
    FROM stock_movements
    WHERE ref_type = 'order' AND ref_id = ${ref} AND variant_id = ${back.variantId}
      AND reason IN ('sale', 'return')
    GROUP BY lot_id HAVING sum(-delta) > 0 ORDER BY lot_id`);
  let left = back.quantity;
  const plan: { lotId: number; quantity: number }[] = [];
  if (back.lotId) {
    plan.push({ lotId: back.lotId, quantity: left });
    left = 0;
  }
  for (const row of sold) {
    if (left === 0) break;
    const quantity = Math.min(left, Number(row.units));
    plan.push({ lotId: Number(row.lot_id), quantity });
    left -= quantity;
  }
  if (left > 0) return { ok: false, missing: left };
  const variant = await variantInfo(tx, back.variantId);
  const before = await unitsAvailable(tx, back.variantId);
  for (const step of plan) {
    const { rows } = await tx.execute<{ code: string; quantity_available: number }>(sql`
      UPDATE lots SET quantity_available = quantity_available + ${step.quantity}, updated_at = now()
      WHERE id = ${step.lotId} RETURNING code, quantity_available`);
    const lot = rows[0];
    if (!lot) return { ok: false, missing: step.quantity };
    await insertMovement(tx, {
      variantId: back.variantId,
      variantSku: variant?.sku ?? "",
      lotId: step.lotId,
      lotCode: lot.code,
      delta: step.quantity,
      quantityAfter: Number(lot.quantity_available),
      reason: "return",
      refType: "order",
      refId: ref,
      actor: back.actor,
    });
  }
  // F-060 CA-9: units that come back serve the reservations of other orders first.
  await assignReservations(payload, tx, back.variantId, { except: back.orderId });
  // F-063: a sold-out variant that comes back tells the customers waiting for it.
  if (restocked(before, await unitsAvailable(tx, back.variantId))) {
    await notifyRestocked(payload, tx, back.variantId);
  }
  return { ok: true, productId: variant?.productId ?? null };
}

/** F-014: what the daily job did to one lot. */
export interface LotChange {
  lot: StockLot;
  sku: string;
  productId: number | null;
}

/**
 * F-014 CA-4, CA-7, D-4: writes off a lot whose expiry day is over (on offer or not). Locked and
 * checked again inside its transaction, so a second run finds nothing to do. Null when there was
 * nothing to retire.
 */
export async function retireLot(payload: Payload, lotId: number): Promise<LotChange | null> {
  const change = await payload.db.drizzle.transaction(async (tx) => {
    const { rows } = await tx.execute<LotRow>(
      sql`SELECT ${LOT_COLUMNS} FROM lots WHERE id = ${lotId} FOR UPDATE`,
    );
    const lot = rows[0] ? toLot(rows[0]) : null;
    if (lot === null || !mustRetire(lot, zurichToday())) return null;
    const variant = await variantInfo(tx, lot.variantId);
    const sku = variant?.sku ?? "";
    await tx.execute(
      sql`UPDATE lots SET quantity_available = 0, updated_at = now() WHERE id = ${lot.id}`,
    );
    await insertMovement(tx, {
      variantId: lot.variantId,
      variantSku: sku,
      lotId: lot.id,
      lotCode: lot.code,
      delta: -lot.quantityAvailable,
      quantityAfter: 0,
      reason: "expiry",
      refType: "expiry",
      refId: String(lot.id),
      actor: { actorId: null, actorEmail: null },
    });
    return { lot, sku, productId: variant?.productId ?? null };
  });
  if (change) expireProductStock(change.productId);
  return change;
}

/**
 * F-014 CA-1, CA-7, D-2: moves a lot near its expiry, whole, to «Ofertas». Locked and checked
 * again inside its transaction. Null when the lot no longer qualifies.
 */
export async function offerLot(
  payload: Payload,
  lotId: number,
  days: number,
): Promise<LotChange | null> {
  const change = await payload.db.drizzle.transaction(async (tx) => {
    const { rows } = await tx.execute<LotRow>(
      sql`SELECT ${LOT_COLUMNS} FROM lots WHERE id = ${lotId} FOR UPDATE`,
    );
    const lot = rows[0] ? toLot(rows[0]) : null;
    if (lot === null || !goesOnOffer(lot, zurichToday(), days)) return null;
    const variant = await variantInfo(tx, lot.variantId);
    const sku = variant?.sku ?? "";
    await putOnOffer(tx, lot, sku, "expiry");
    return { lot: { ...lot, onOffer: true }, sku, productId: variant?.productId ?? null };
  });
  if (change) expireProductStock(change.productId);
  return change;
}

/** CA-7: a variant's lots, in FEFO order. */
export async function lotsOf(payload: Payload, variantId: number): Promise<StockLot[]> {
  const { rows } = await payload.db.drizzle.execute<LotRow>(
    sql`SELECT ${LOT_COLUMNS} FROM lots WHERE variant_id = ${variantId} ORDER BY ${FEFO}`,
  );
  return rows.map(toLot);
}

/** All lots of several variants in one query, keyed by variant (list columns, the shop later). */
export async function lotsByVariant(
  payload: Payload,
  variantIds: readonly number[],
): Promise<Map<number, StockLot[]>> {
  const byVariant = new Map<number, StockLot[]>(variantIds.map((id) => [id, []]));
  if (variantIds.length === 0) return byVariant;
  const { rows } = await payload.db.drizzle.execute<LotRow>(sql`
    SELECT ${LOT_COLUMNS} FROM lots
    WHERE variant_id IN (${sql.join(
      variantIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    ORDER BY ${FEFO}`);
  for (const lot of rows.map(toLot)) byVariant.get(lot.variantId)?.push(lot);
  return byVariant;
}

/** D-3: true when any of these variants has stock history. */
export async function hasMovements(
  payload: Payload,
  variantIds: readonly number[],
): Promise<boolean> {
  if (variantIds.length === 0) return false;
  const { rows } = await payload.db.drizzle.execute(sql`
    SELECT 1 FROM stock_movements
    WHERE variant_id IN (${sql.join(
      variantIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    LIMIT 1`);
  return rows.length > 0;
}
