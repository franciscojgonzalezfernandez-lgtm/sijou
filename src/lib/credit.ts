import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { describeActor } from "@/domain/audit/diff";
import {
  type CreditReason,
  balanceOf,
  creditEmail,
  keepsPositive,
  parseAdjustment,
} from "@/domain/credit/credit";
import type { FieldError } from "@/domain/orders/management";

import type { Tx } from "./stock";

/**
 * F-045: the credit ledger. Every write locks the email for its transaction, reads the balance
 * and refuses to leave it below 0 (plan D-3), so two writes at once cannot spend it twice.
 */

export class CreditError extends Error {
  constructor(readonly errors: FieldError[]) {
    super(errors.map((error) => error.message).join(" "));
    this.name = "CreditError";
  }
}

export interface CreditMovement {
  id: number;
  amount: number;
  reason: CreditReason;
  orderNumber: string | null;
  createdAt: string;
}

async function lockedBalance(tx: Tx, email: string): Promise<number> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`credit:${email}`}))`);
  const { rows } = await tx.execute<{ total: string | number | null }>(
    sql`SELECT sum(amount) AS total FROM credit_movements WHERE email = ${email}`,
  );
  return Number(rows[0]?.total ?? 0);
}

export interface NewMovement {
  email: string;
  amount: number;
  reason: CreditReason;
  orderId?: number | null;
  comment?: string | null;
  author: string;
  at?: Date;
}

/**
 * Adds one movement inside the caller's transaction and returns the balance after it. Throws
 * `CreditError` when it would leave the balance below 0.
 */
export async function addMovement(tx: Tx, movement: NewMovement): Promise<number> {
  const email = creditEmail(movement.email);
  const balance = await lockedBalance(tx, email);
  if (!keepsPositive(balance, movement.amount)) {
    throw new CreditError([
      {
        path: "amount",
        message: `El saldo de ${email} es ${(balance / 100).toFixed(2)} CHF: no puede quedar en negativo.`,
      },
    ]);
  }
  await tx.execute(sql`
    INSERT INTO credit_movements (email, amount, reason, order_id, comment, author, created_at)
    VALUES (${email}, ${movement.amount}, ${movement.reason}, ${movement.orderId ?? null},
      ${movement.comment ?? null}, ${movement.author}, ${(movement.at ?? new Date()).toISOString()})`);
  return balance + movement.amount;
}

/** CA-9: a manual adjustment from the panel. */
export async function adjustCredit(
  payload: Payload,
  user: unknown,
  input: Record<string, unknown>,
): Promise<{ balance: number }> {
  const parsed = parseAdjustment(input);
  if (!parsed.ok) throw new CreditError(parsed.errors);
  const { email, amount, comment } = parsed.adjustment;
  const author = describeActor(user).actorEmail ?? "Panel";
  const balance = await payload.db.drizzle.transaction((tx) =>
    addMovement(tx, { email, amount, reason: "manual", comment, author }),
  );
  return { balance };
}

/** CA-1: the balance of an email (0 without movements). */
export async function creditBalance(payload: Payload, email: string): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ total: string | number | null }>(
    sql`SELECT sum(amount) AS total FROM credit_movements WHERE email = ${creditEmail(email)}`,
  );
  return Number(rows[0]?.total ?? 0);
}

/** CA-8: an email's movements, newest first, with the balance. */
export async function creditOf(
  payload: Payload,
  email: string,
): Promise<{ balance: number; movements: CreditMovement[] }> {
  const { rows } = await payload.db.drizzle.execute<{
    id: number;
    amount: string | number;
    reason: CreditReason;
    number: string | null;
    created_at: string | Date;
  }>(sql`
    SELECT movement.id, movement.amount, movement.reason, orders.number, movement.created_at
    FROM credit_movements AS movement LEFT JOIN orders ON orders.id = movement.order_id
    WHERE movement.email = ${creditEmail(email)}
    ORDER BY movement.created_at DESC, movement.id DESC`);
  const movements = rows.map((row) => ({
    id: Number(row.id),
    amount: Number(row.amount),
    reason: row.reason,
    orderNumber: row.number,
    createdAt: new Date(row.created_at).toISOString(),
  }));
  return { balance: balanceOf(movements), movements };
}
