import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { zurichToday } from "@/domain/stock/lots";
import { addDays } from "@/domain/stock/move";
import {
  type Digest,
  type DigestLot,
  type DigestVariant,
  digestIsEmpty,
  lowStockChanges,
} from "@/domain/stock/offers";
import { resolveSettings } from "@/domain/settings/settings";
import { serverEnv } from "@/env";

import { enqueueEmail } from "./email/outbox";
import { linesAtRisk, notifyOverdue } from "./reservation-choices";
import { offerLot, retireLot } from "./stock";

/**
 * F-014 D-5: the daily stock pass. Each lot changes in its own transaction (`retireLot`,
 * `offerLot`), locked and checked again, so running twice changes nothing twice (CA-7) and a
 * missed day is caught up by the next run: the queries pick whatever is still pending.
 */

/** A lot's expiry day in Zurich, as SQL. */
const EXPIRY_DAY = sql`(l.expires_at AT TIME ZONE 'Europe/Zurich')::date`;

/** Product names are read in Spanish, the panel's language (constitution VIII). */
const NAME = sql`coalesce((SELECT pl.name FROM products_locales pl
  WHERE pl._parent_id = p.id AND pl._locale = 'es'), v.sku)`;

interface DigestLotRow extends Record<string, unknown> {
  product: string;
  sku: string;
  lot: string;
  units: number | string;
  day: string | Date;
}

const dayText = (value: string | Date) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

const toDigestLot = (row: DigestLotRow): DigestLot => ({
  product: row.product,
  sku: row.sku,
  lot: row.lot,
  units: Number(row.units),
  expiresAt: dayText(row.day),
});

export interface DailyResult {
  day: string;
  retired: number;
  offered: number;
  lowStock: number;
  /** F-061: customers asked today because their date passed. */
  overdue: number;
  digest: boolean;
}

async function lotIds(payload: Payload, where: ReturnType<typeof sql>): Promise<number[]> {
  const { rows } = await payload.db.drizzle.execute<{ id: number }>(sql`
    SELECT l.id FROM lots l WHERE ${where}
    ORDER BY l.expires_at ASC, l.received_at ASC, l.id ASC`);
  return rows.map((row) => Number(row.id));
}

/** CA-4, D-4: lots with units whose expiry day is over. */
async function retireExpired(payload: Payload, today: string): Promise<number> {
  const ids = await lotIds(
    payload,
    sql`l.quantity_available > 0 AND l.expires_at IS NOT NULL AND ${EXPIRY_DAY} < ${today}::date`,
  );
  let retired = 0;
  for (const id of ids) if (await retireLot(payload, id)) retired += 1;
  return retired;
}

/** CA-1: normal lots with units whose expiry falls within the next `days` days. */
async function moveToOffers(payload: Payload, today: string, days: number): Promise<number> {
  const ids = await lotIds(
    payload,
    sql`l.offer_since IS NULL AND l.quantity_available > 0 AND l.expires_at IS NOT NULL
      AND ${EXPIRY_DAY} >= ${today}::date AND ${EXPIRY_DAY} <= ${addDays(today, days)}::date`,
  );
  let offered = 0;
  for (const id of ids) if (await offerLot(payload, id, days)) offered += 1;
  return offered;
}

/**
 * CA-6, D-7: active variants of published products (not packs: their stock is their
 * components'), with their normal units; alerts the new ones once and forgets the recovered.
 */
async function checkLowStock(
  payload: Payload,
  today: string,
  threshold: number,
): Promise<DigestVariant[]> {
  const db = payload.db.drizzle;
  const { rows } = await db.execute<{
    variant_id: number;
    product: string;
    sku: string;
    units: number | string;
  }>(sql`
    SELECT v.id AS variant_id, v.sku, ${NAME} AS product,
      coalesce((SELECT sum(l.quantity_available) FROM lots l
        WHERE l.variant_id = v.id AND l.offer_since IS NULL
          AND (l.expires_at IS NULL OR ${EXPIRY_DAY} >= ${today}::date)), 0) AS units
    FROM variants v JOIN products p ON p.id = v.product_id
    WHERE v.active IS NOT FALSE AND p.status = 'published' AND p.kind <> 'pack'
    ORDER BY v.id`);
  const { rows: alertedRows } = await db.execute<{ variant_id: number }>(
    sql`SELECT variant_id FROM low_stock_alerts`,
  );
  const alerted = new Set(alertedRows.map((row) => Number(row.variant_id)));
  const { alert, clear } = lowStockChanges(
    rows.map((row) => ({ variantId: Number(row.variant_id), available: Number(row.units) })),
    alerted,
    threshold,
  );
  if (clear.length > 0) {
    await db.execute(
      sql`DELETE FROM low_stock_alerts WHERE variant_id IN (${sql.join(
        clear.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  }
  const fresh: DigestVariant[] = [];
  for (const id of alert) {
    // ON CONFLICT: two overlapping runs alert once.
    const { rows: inserted } = await db.execute(sql`
      INSERT INTO low_stock_alerts (variant_id) VALUES (${id})
      ON CONFLICT (variant_id) DO NOTHING RETURNING variant_id`);
    const row = rows.find((r) => Number(r.variant_id) === id);
    if (inserted.length > 0 && row) {
      fresh.push({ product: row.product, sku: row.sku, units: Number(row.units) });
    }
  }
  return fresh;
}

/** CA-5: lots moved to «Ofertas» today (by this run, an earlier one or at entry). */
async function offeredToday(payload: Payload, today: string): Promise<DigestLot[]> {
  const { rows } = await payload.db.drizzle.execute<DigestLotRow>(sql`
    SELECT ${NAME} AS product, v.sku, l.code AS lot, m.quantity_after AS units, ${EXPIRY_DAY} AS day
    FROM stock_movements m
      JOIN lots l ON l.id = m.lot_id
      JOIN variants v ON v.id = l.variant_id
      JOIN products p ON p.id = v.product_id
    WHERE m.reason = 'offer' AND (m.at AT TIME ZONE 'Europe/Zurich')::date = ${today}::date
    ORDER BY ${EXPIRY_DAY}, l.id`);
  return rows.map(toDigestLot);
}

/** CA-5: lots with units expiring within the next `days` days. */
async function expiringSoon(payload: Payload, today: string, days: number): Promise<DigestLot[]> {
  const { rows } = await payload.db.drizzle.execute<DigestLotRow>(sql`
    SELECT ${NAME} AS product, v.sku, l.code AS lot, l.quantity_available AS units,
      ${EXPIRY_DAY} AS day
    FROM lots l JOIN variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
    WHERE l.quantity_available > 0 AND l.expires_at IS NOT NULL
      AND ${EXPIRY_DAY} >= ${today}::date AND ${EXPIRY_DAY} <= ${addDays(today, days)}::date
    ORDER BY ${EXPIRY_DAY}, l.id`);
  return rows.map(toDigestLot);
}

/** CA-5, D-8: one digest per day and recipient; none when there is nothing to tell. */
async function sendDigest(
  payload: Payload,
  digest: Digest,
  recipients: readonly string[],
  days: { warningDays: number; reservationDays: number },
): Promise<boolean> {
  if (digestIsEmpty(digest) || recipients.length === 0) return false;
  const adminUrl = `${serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/admin`;
  for (const to of recipients) {
    await enqueueEmail(payload, {
      key: `stock-digest:${digest.day}:${to}`,
      template: "stock-digest",
      locale: "es",
      to,
      data: { ...digest, ...days, adminUrl },
    });
  }
  return true;
}

/**
 * D-5: retire, move to offers, check low stock, ask the customers of overdue reservations
 * (F-061 CA-2), then the digest. `recipients` replaces the
 * settings' alert emails (tests).
 */
export async function runStockDaily(
  payload: Payload,
  options: { recipients?: readonly string[] } = {},
): Promise<DailyResult> {
  const today = zurichToday();
  const settings = resolveSettings(await payload.findGlobal({ slug: "settings", depth: 0 }));
  const retired = await retireExpired(payload, today);
  const offered = await moveToOffers(payload, today, settings.offerDaysBeforeExpiry);
  const lowStock = await checkLowStock(payload, today, settings.lowStockThreshold);
  const overdue = await notifyOverdue(payload, today);
  const digest: Digest = {
    day: today,
    offered: await offeredToday(payload, today),
    expiring: await expiringSoon(payload, today, settings.expiryWarningDays),
    lowStock,
    atRisk: await linesAtRisk(payload, today, settings.reservationWarningDays),
    overdue,
  };
  const sent = await sendDigest(payload, digest, options.recipients ?? settings.alertEmails, {
    warningDays: settings.expiryWarningDays,
    reservationDays: settings.reservationWarningDays,
  });
  return {
    day: today,
    retired,
    offered,
    lowStock: lowStock.length,
    overdue: overdue.length,
    digest: sent,
  };
}
