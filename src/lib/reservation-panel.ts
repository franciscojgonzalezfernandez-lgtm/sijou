import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import type { Choice } from "@/domain/orders/reservation-choices";
import {
  type Demand,
  type DemandSort,
  type ReservationDue,
  reservationDue,
  sortDemand,
} from "@/domain/orders/reservations";
import { expiryDay, zurichToday } from "@/domain/stock/lots";

import { describeVariants } from "./restock-notices";

/**
 * F-062: the «Reservas» panel. Read from the orders every time (plan: nothing is stored). Only
 * for administrators: the views that call it check the session, it returns customers' data.
 */

const iso = (value: string | Date) => new Date(value).toISOString();
const day = (value: string | Date | null) => (value === null ? null : expiryDay(iso(value)));

export interface VariantNames {
  product: string;
  /** Its values («50 ml»); empty for a product with one variant. */
  variant: string;
}

export interface DemandRow extends Demand, VariantNames {
  /** The closest latest day among its reservations, `YYYY-MM-DD`. */
  until: string | null;
  due: ReservationDue;
}

async function namesOf(
  payload: Payload,
  variantIds: readonly number[],
): Promise<(variantId: number) => VariantNames> {
  const about = await describeVariants(payload, variantIds, "es");
  return (variantId) => {
    const { product, variant } = about.get(variantId) ?? {
      product: `Variante ${variantId}`,
      variant: "",
    };
    return { product, variant };
  };
}

/** CA-1, D-2: every variant with reservations or open restock notices (F-063 CA-8). */
export async function reservationDemand(
  payload: Payload,
  sort: DemandSort,
  days: number,
  today: string = zurichToday(),
): Promise<DemandRow[]> {
  const { rows } = await payload.db.drizzle.execute<{
    variant_id: number;
    reservations: string | number;
    units: string | number;
    oldest: string | Date | null;
    until: string | Date | null;
    notices: string | number;
  }>(sql`
    WITH reserved AS (
      SELECT line.variant_id,
             count(DISTINCT o.id) AS reservations,
             sum(line.quantity - coalesce(line.refunded_quantity, 0)) AS units,
             min(o.created_at) AS oldest,
             min(line.reserved_until) AS until
      FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
      WHERE o.status = 'reserved' AND line.status = 'reserved' AND line.variant_id IS NOT NULL
      GROUP BY line.variant_id
    ), waiting AS (
      SELECT variant_id, count(*) AS notices
      FROM restock_notices WHERE notified_at IS NULL GROUP BY variant_id
    )
    SELECT variant_id, coalesce(reservations, 0) AS reservations, coalesce(units, 0) AS units,
           oldest, until, coalesce(notices, 0) AS notices
    FROM reserved FULL JOIN waiting USING (variant_id)`);
  const names = await namesOf(
    payload,
    rows.map((row) => Number(row.variant_id)),
  );
  return sortDemand(
    rows.map((row) => {
      const variantId = Number(row.variant_id);
      const until = day(row.until);
      return {
        variantId,
        ...names(variantId),
        reservations: Number(row.reservations),
        units: Number(row.units),
        oldest: row.oldest === null ? null : iso(row.oldest),
        until,
        due: reservationDue(until, today, days),
        notices: Number(row.notices),
      };
    }),
    sort,
  );
}

export interface QueueEntry {
  orderId: number;
  lineId: string;
  number: string;
  customer: string;
  email: string;
  units: number;
  /** ISO instant of the reservation. */
  at: string;
  until: string | null;
  due: ReservationDue;
  /** F-061 CA-7: what the customer chose about this date. */
  choice: Choice | null;
}

export interface VariantQueue extends VariantNames {
  variantId: number;
  notices: number;
  queue: QueueEntry[];
}

/** CA-3, D-4: one variant's queue, in the order `assignReservations` serves it. */
export async function reservationQueue(
  payload: Payload,
  variantId: number,
  days: number,
  today: string = zurichToday(),
): Promise<VariantQueue | null> {
  if (!Number.isSafeInteger(variantId) || variantId < 1 || variantId > 2_147_483_647) return null;
  const db = payload.db.drizzle;
  const { rows: found } = await db.execute<{ notices: string | number }>(sql`
    SELECT (SELECT count(*) FROM restock_notices
            WHERE variant_id = variants.id AND notified_at IS NULL) AS notices
    FROM variants WHERE id = ${variantId}`);
  if (!found[0]) return null;
  const { rows } = await db.execute<{
    order_id: number;
    line_id: string;
    number: string;
    customer: string | null;
    email: string;
    units: string | number;
    created_at: string | Date;
    reserved_until: string | Date | null;
    choice: Choice | null;
  }>(sql`
    SELECT o.id AS order_id, line.id AS line_id, o.number, o.shipping_name AS customer, o.email,
           line.quantity - coalesce(line.refunded_quantity, 0) AS units,
           o.created_at, line.reserved_until, c.choice
    FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
    LEFT JOIN reservation_choices AS c ON c.line_id = line.id
      AND c.until = (line.reserved_until AT TIME ZONE 'Europe/Zurich')::date
    WHERE o.status = 'reserved' AND line.status = 'reserved' AND line.variant_id = ${variantId}
    ORDER BY o.created_at, o.id, line._order`);
  const names = await namesOf(payload, [variantId]);
  return {
    variantId,
    ...names(variantId),
    notices: Number(found[0].notices),
    queue: rows.map((row) => {
      const until = day(row.reserved_until);
      return {
        orderId: Number(row.order_id),
        lineId: row.line_id,
        number: row.number,
        customer: row.customer ?? "",
        email: row.email,
        units: Number(row.units),
        at: iso(row.created_at),
        until,
        due: reservationDue(until, today, days),
        choice: row.choice,
      };
    }),
  };
}
