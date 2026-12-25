import { randomBytes, randomUUID } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { expireProductStock } from "@/collections/shared";
import { isAccessToken, myOrdersUrl } from "@/domain/orders/lifecycle-emails";
import type { LineStatus } from "@/domain/orders/management";
import {
  type CancelLine,
  cancelRefund,
  type Choice,
  type ChoiceView,
  choiceView,
  mayChoose,
  newDateEmail,
  newDateError,
  overdueEmail,
} from "@/domain/orders/reservation-choices";
import { expiryTimestamp, zurichToday } from "@/domain/stock/lots";

import { enqueueEmail } from "./email/outbox";
import { reportAlert } from "./observability";
import { type Actor, lifecycleOrder, OrderError, siteOrigin } from "./order-management";
import { liveStripe, type StripeApi } from "./orders";
import { refundInside } from "./refunds";
import { lockQueue } from "./reservations";
import type { Tx } from "./stock";

/**
 * F-061: reservations past their latest date. The daily pass asks the customer once per line and
 * date; the choice, a lot arriving and the panel's new date all take the queue's lock, so
 * whoever comes second sees what the first one did (D-6).
 */

type Db = Pick<Tx, "execute">;

/** A line's latest day in Zurich, as SQL. */
const UNTIL = sql`(line.reserved_until AT TIME ZONE 'Europe/Zurich')::date`;

/** Shown as the author of the refund, in the panel and the credit ledger. */
const CUSTOMER: Actor = { email: "Cliente" };

interface Overdue extends Record<string, unknown> {
  order_id: number;
  line_id: string;
  until: string;
}

/** The choice of a line and date, made the first time it is needed; its secret token. */
async function ensureChoice(db: Db, line: Overdue): Promise<string> {
  await db.execute(sql`
    INSERT INTO reservation_choices (order_id, line_id, until, token, request_id)
    VALUES (${line.order_id}, ${line.line_id}, ${line.until},
      ${randomBytes(32).toString("base64url")}, ${randomUUID()})
    ON CONFLICT (line_id, until) DO NOTHING`);
  const { rows } = await db.execute<{ token: string }>(sql`
    SELECT token FROM reservation_choices
    WHERE line_id = ${line.line_id} AND until = ${line.until}::date`);
  return rows[0]!.token;
}

export interface OverdueLine {
  number: string;
  product: string;
  units: number;
  until: string;
}

interface LineRow extends Overdue {
  number: string;
  name: string;
  units: string | number;
}

/**
 * CA-2, CA-6, CA-8: emails the customer of each overdue line, once per line and date
 * (`notified_at`, and the outbox's unique key behind it), unless they deleted their data (F-034). Returns the new ones, for the digest.
 */
export async function notifyOverdue(
  payload: Payload,
  today: string = zurichToday(),
): Promise<OverdueLine[]> {
  const { rows } = await payload.db.drizzle.execute<Overdue>(sql`
    SELECT o.id AS order_id, line.id AS line_id, ${UNTIL}::text AS until
    FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
    LEFT JOIN reservation_choices AS c ON c.line_id = line.id AND c.until = ${UNTIL}
    WHERE o.status = 'reserved' AND line.status = 'reserved' AND ${UNTIL} < ${today}::date
      AND c.notified_at IS NULL AND c.choice IS NULL AND o.email NOT LIKE '%@invalid'
    ORDER BY o.created_at, o.id, line._order`);
  const told: OverdueLine[] = [];
  for (const candidate of rows) {
    const line = await payload.db.drizzle.transaction(async (tx) => {
      await lockQueue(tx);
      // Read again under the lock: a lot, a choice or another run may have come first.
      const { rows: found } = await tx.execute<LineRow>(sql`
        SELECT o.id AS order_id, line.id AS line_id, ${UNTIL}::text AS until, o.number, line.name,
               line.quantity - coalesce(line.refunded_quantity, 0) AS units
        FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
        WHERE line.id = ${candidate.line_id} AND o.status = 'reserved'
          AND line.status = 'reserved' AND ${UNTIL} = ${candidate.until}::date
        FOR UPDATE OF o`);
      const current = found[0];
      if (!current) return null;
      const token = await ensureChoice(tx, current);
      const { rowCount } = await tx.execute(sql`
        UPDATE reservation_choices SET notified_at = now()
        WHERE token = ${token} AND notified_at IS NULL AND choice IS NULL`);
      const order = await lifecycleOrder(tx, Number(current.order_id));
      if ((rowCount ?? 0) === 0 || !order) return null;
      const units = Number(current.units);
      const { line_id: id, name, until } = current;
      await enqueueEmail(
        payload,
        overdueEmail(order, { id, name, units, until }, token, siteOrigin()),
        tx,
      );
      return { number: current.number, product: name, units, until };
    });
    if (line) told.push(line);
  }
  return told;
}

/** CA-1: the reserved lines whose latest day comes within `days` days. */
export async function linesAtRisk(
  payload: Payload,
  today: string,
  days: number,
): Promise<OverdueLine[]> {
  const { rows } = await payload.db.drizzle.execute<LineRow>(sql`
    SELECT o.number, line.name, ${UNTIL}::text AS until,
           line.quantity - coalesce(line.refunded_quantity, 0) AS units
    FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
    WHERE o.status = 'reserved' AND line.status = 'reserved'
      AND ${UNTIL} >= ${today}::date AND ${UNTIL} <= ${today}::date + ${days}::int
    ORDER BY ${UNTIL}, o.created_at, o.id, line._order`);
  return rows.map((row) => ({
    number: row.number,
    product: row.name,
    units: Number(row.units),
    until: row.until,
  }));
}

interface ChoiceRow extends Record<string, unknown> {
  id: number;
  order_id: number;
  line_id: string;
  until: string;
  choice: Choice | null;
  request_id: string;
  number: string;
  email: string;
  name: string;
  units: string | number;
  quantity: string | number;
  line_status: LineStatus;
  line_until: string | null;
}

async function readRow(db: Db, token: string): Promise<ChoiceRow | null> {
  const { rows } = await db.execute<ChoiceRow>(sql`
    SELECT c.id, c.order_id, c.line_id, c.until::text AS until, c.choice, c.request_id,
           o.number, o.email, line.name, line.quantity,
           line.quantity - coalesce(line.refunded_quantity, 0) AS units,
           line.status AS line_status, ${UNTIL}::text AS line_until
    FROM reservation_choices AS c
    JOIN orders AS o ON o.id = c.order_id
    JOIN orders_lines AS line ON line._parent_id = o.id AND line.id = c.line_id
    WHERE c.token = ${token}`);
  return rows[0] ?? null;
}

const viewOf = (row: ChoiceRow): ChoiceView =>
  choiceView({
    choice: row.choice,
    lineStatus: row.line_status,
    until: row.until,
    lineUntil: row.line_until,
  });

const sameEmail = (a: string, b: string | null) => a.toLowerCase() === b?.toLowerCase();

export interface ChoicePage {
  view: ChoiceView;
  number: string;
  product: string;
  units: number;
  until: string;
  /** The line's date now, once the shop has set a new one. */
  newDate: string | null;
  /** Whether `email` (a verified session) is the order's customer. */
  owner: boolean;
}

/** CA-3: what the page of a link shows; null when the link is not one of ours. */
export async function readChoice(
  payload: Payload,
  token: string,
  email: string | null,
): Promise<ChoicePage | null> {
  if (!isAccessToken(token)) return null;
  const row = await readRow(payload.db.drizzle, token);
  if (!row) return null;
  const view = viewOf(row);
  return {
    view,
    number: row.number,
    product: row.name,
    // A refunded line has no units left: the page still says how many they were.
    units: Number(row.units) || Number(row.quantity),
    until: row.until,
    newDate: view === "newDate" ? row.line_until : null,
    owner: sameEmail(row.email, email),
  };
}

/** `done`; `closed`: nothing left to choose (the page says why); `failed`: no refund, try later. */
export type ChoiceResult = "done" | "closed" | "failed";

/**
 * CA-3…CA-5, D-5: writes the choice. Cancelling refunds the line in the same transaction, with
 * the choice's own idempotency key, so two clicks or a retry give the money back once. A refusal
 * (Stripe's, above all) saves nothing, leaves the line reserved and alerts the shop.
 */
export async function chooseReservation(
  payload: Payload,
  token: string,
  choice: Choice,
  {
    email = null,
    stripe,
    now = new Date(),
  }: { email?: string | null; stripe?: StripeApi; now?: Date } = {},
): Promise<ChoiceResult> {
  if (!isAccessToken(token)) return "closed";
  const productIds = new Set<number>();
  let result: ChoiceResult;
  try {
    result = await payload.db.drizzle.transaction(async (tx) => {
      await lockQueue(tx);
      const seen = await readRow(tx, token);
      if (!seen) return "closed";
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${seen.order_id} FOR UPDATE`);
      const row = (await readRow(tx, token))!;
      if (!mayChoose(viewOf(row), choice, sameEmail(row.email, email))) return "closed";
      if (choice === "cancel") {
        await cancelLine(payload, tx, row, stripe ?? liveStripe(), now, productIds);
      }
      await tx.execute(sql`
        UPDATE reservation_choices SET choice = ${choice}, chosen_at = ${now.toISOString()}
        WHERE id = ${row.id}`);
      return "done";
    });
  } catch (error) {
    if (!(error instanceof OrderError)) throw error;
    reportAlert("reservation-cancel", "A customer could not cancel an overdue reservation", {
      reason: error.message,
    });
    return "failed";
  }
  // F-021 D-3: after the commit.
  for (const id of productIds) expireProductStock(id);
  return result;
}

async function cancelLine(
  payload: Payload,
  tx: Tx,
  row: ChoiceRow,
  stripe: StripeApi,
  now: Date,
  productIds: Set<number>,
): Promise<void> {
  const orderId = Number(row.order_id);
  const { rows: lines } = await tx.execute<{
    id: string;
    kind: CancelLine["kind"];
    status: LineStatus;
    quantity: string | number;
    refunded: string | number;
  }>(sql`
    SELECT id, kind, status, quantity, coalesce(refunded_quantity, 0) AS refunded
    FROM orders_lines WHERE _parent_id = ${orderId} ORDER BY _order`);
  const { rows: shipping } = await tx.execute<{ left: boolean }>(sql`
    SELECT o.shipping > 0 AND NOT EXISTS (
      SELECT 1 FROM orders_refunds r WHERE r._parent_id = o.id AND r.shipping > 0) AS left
    FROM orders AS o WHERE o.id = ${orderId}`);
  const plan = cancelRefund(
    lines.map((line) => ({
      id: line.id,
      kind: line.kind,
      status: line.status,
      quantity: Number(line.quantity),
      refundedQuantity: Number(line.refunded),
    })),
    row.line_id,
    Boolean(shipping[0]?.left),
  );
  const refund = (input: typeof plan) =>
    // A savepoint: a refusal undoes only this attempt.
    tx.transaction((inner) =>
      refundInside(payload, inner, {
        actor: CUSTOMER,
        orderId,
        input: {
          requestId: row.request_id,
          ...input,
          reason: "El cliente cancela la reserva: pasó la fecha máxima.",
        },
        stripe,
        now,
        productIds,
      }),
    );
  try {
    await refund(plan);
  } catch (error) {
    // The packaging's lot expired or is not known: the money goes back without that unit.
    const shelf =
      error instanceof OrderError && error.errors.some((refusal) => refusal.path === "lines");
    if (!shelf || !plan.lines.some((line) => line.restock)) throw error;
    await refund({ ...plan, lines: plan.lines.map((line) => ({ ...line, restock: false })) });
  }
}

/**
 * D-8: the link of one overdue line of the account, made if the daily pass has not come yet.
 * Null when the line is not this customer's, or is not overdue.
 */
export async function choiceOfLine(
  payload: Payload,
  email: string,
  lineId: string,
  today: string = zurichToday(),
): Promise<string | null> {
  const db = payload.db.drizzle;
  const { rows } = await db.execute<Overdue>(sql`
    SELECT o.id AS order_id, line.id AS line_id, ${UNTIL}::text AS until
    FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
    WHERE line.id = ${lineId} AND lower(o.email) = lower(${email}) AND o.status = 'reserved'
      AND line.status = 'reserved' AND ${UNTIL} < ${today}::date`);
  return rows[0] ? ensureChoice(db, rows[0]) : null;
}

/**
 * CA-5, D-7: the shop's new latest date for a variant's overdue lines, and only for those. Each
 * order keeps a note of it. Who chose to wait gets one email with the date (decision 2).
 */
export async function setNewDate(
  payload: Payload,
  actor: Actor,
  variantId: number,
  value: unknown,
  now = new Date(),
): Promise<{ lines: number; emails: number }> {
  const today = zurichToday(now);
  const error = newDateError(value, today);
  if (error) throw new OrderError([{ path: "until", message: error }]);
  const until = value as string;
  return payload.db.drizzle.transaction(async (tx) => {
    await lockQueue(tx);
    const { rows } = await tx.execute<LineRow & { choice: Choice | null }>(sql`
      SELECT o.id AS order_id, line.id AS line_id, ${UNTIL}::text AS until, o.number, line.name,
             line.quantity - coalesce(line.refunded_quantity, 0) AS units, c.choice
      FROM orders_lines AS line JOIN orders AS o ON o.id = line._parent_id
      LEFT JOIN reservation_choices AS c ON c.line_id = line.id AND c.until = ${UNTIL}
      WHERE o.status = 'reserved' AND line.status = 'reserved' AND line.variant_id = ${variantId}
        AND ${UNTIL} < ${today}::date
      ORDER BY o.created_at, o.id, line._order FOR UPDATE OF o`);
    if (rows.length === 0) {
      throw new OrderError(
        [{ path: "until", message: "Esta variante no tiene reservas vencidas." }],
        409,
      );
    }
    let emails = 0;
    for (const row of rows) {
      const orderId = Number(row.order_id);
      await tx.execute(sql`
        UPDATE orders_lines SET reserved_until = ${expiryTimestamp(until)}
        WHERE _parent_id = ${orderId} AND id = ${row.line_id}`);
      await tx.execute(sql`
        INSERT INTO orders_notes (_order, _parent_id, id, text, author, at)
        VALUES (
          (SELECT coalesce(max(_order), 0) + 1 FROM orders_notes WHERE _parent_id = ${orderId}),
          ${orderId}, ${randomUUID()},
          ${`Nueva fecha máxima de «${row.name}»: ${until} (antes, ${row.until}).`},
          ${actor.email}, ${now.toISOString()})`);
      if (row.choice !== "wait") continue;
      const order = await lifecycleOrder(tx, orderId);
      if (!order) continue;
      await enqueueEmail(
        payload,
        newDateEmail(
          order,
          { id: row.line_id, name: row.name, units: Number(row.units), until },
          myOrdersUrl(siteOrigin(), order.locale, order.accessToken),
        ),
        tx,
      );
      emails += 1;
    }
    return { lines: rows.length, emails };
  });
}
