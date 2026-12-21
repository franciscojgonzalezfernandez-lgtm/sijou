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

type Db = Pick<Tx, "execute">;

/** Credit held by open Stripe sessions (plan D-8), except `except`'s. */
async function heldBy(db: Db, email: string, now: Date, except?: string | null): Promise<number> {
  const { rows } = await db.execute<{ total: string | number | null }>(sql`
    SELECT sum(amount) AS total FROM credit_holds
    WHERE email = ${email} AND expires_at > ${now.toISOString()}
      AND session_id IS DISTINCT FROM ${except ?? null}`);
  return Number(rows[0]?.total ?? 0);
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
  // A charge cannot take credit an open checkout is about to use (D-8).
  const held = movement.amount < 0 ? await heldBy(tx, email, movement.at ?? new Date()) : 0;
  if (!keepsPositive(balance - held, movement.amount)) {
    throw new CreditError([
      {
        path: "amount",
        message:
          held > 0
            ? `El saldo de ${email} es ${(balance / 100).toFixed(2)} CHF, de los que ${(held / 100).toFixed(2)} CHF están reservados en un pago abierto: no puede quedar en negativo.`
            : `El saldo de ${email} es ${(balance / 100).toFixed(2)} CHF: no puede quedar en negativo.`,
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

/* -------------------------------------------------------------------------------------------- */
/* Phase 2: the checkout (CA-4, CA-5, CA-7, plan D-8)                                            */
/* -------------------------------------------------------------------------------------------- */

/** CA-4: what the customer can still use: the balance minus what other open payments hold. */
export async function availableCredit(
  payload: Payload,
  email: string,
  exceptSession: string | null = null,
  now = new Date(),
): Promise<number> {
  const key = creditEmail(email);
  const [balance, held] = await Promise.all([
    creditBalance(payload, key),
    heldBy(payload.db.drizzle, key, now, exceptSession),
  ]);
  return Math.max(0, balance - held);
}

/**
 * F-042 plan D-10: the same, inside a transaction that is about to spend it: the balance is locked
 * until the transaction ends, so two payments never spend the same credit.
 */
export async function lockedAvailableCredit(tx: Tx, email: string, now: Date): Promise<number> {
  const key = creditEmail(email);
  const balance = await lockedBalance(tx, key);
  return Math.max(0, balance - (await heldBy(tx, key, now)));
}

export interface Hold {
  sessionId: string;
  email: string;
  amount: number;
  expiresAt: Date;
}

/**
 * D-8: holds the credit of a Stripe session just opened. False when it is no longer there (spent
 * by another payment in the meantime): the session must not be paid.
 */
export async function holdCredit(payload: Payload, hold: Hold, now = new Date()): Promise<boolean> {
  const email = creditEmail(hold.email);
  return payload.db.drizzle.transaction(async (tx) => {
    const balance = await lockedBalance(tx, email);
    const held = await heldBy(tx, email, now, hold.sessionId);
    if (balance - held < hold.amount) return false;
    await tx.execute(sql`
      INSERT INTO credit_holds (session_id, email, amount, expires_at)
      VALUES (${hold.sessionId}, ${email}, ${hold.amount}, ${hold.expiresAt.toISOString()})
      ON CONFLICT (session_id) DO UPDATE SET amount = excluded.amount, expires_at = excluded.expires_at`);
    return true;
  });
}

/** D-8: a delayed payment method keeps the credit held until the money arrives or fails. */
export async function extendHold(db: Db, sessionId: string, until: Date): Promise<void> {
  await db.execute(sql`
    UPDATE credit_holds SET expires_at = greatest(expires_at, ${until.toISOString()})
    WHERE session_id = ${sessionId}`);
}

/** CA-5: a failed or abandoned payment gives its credit back: nothing was used. */
export async function releaseHold(db: Db, sessionId: string): Promise<void> {
  await db.execute(sql`DELETE FROM credit_holds WHERE session_id = ${sessionId}`);
}

/**
 * CA-5: the purchase uses its credit, in the order's transaction. Returns how much was taken:
 * less than asked only if the balance went down while the payment was open (an alert, never a
 * negative balance, plan D-3).
 */
export async function consumeCredit(
  tx: Tx,
  use: { sessionId: string; email: string; amount: number; orderId: number; at: Date },
): Promise<number> {
  const email = creditEmail(use.email);
  const balance = await lockedBalance(tx, email);
  await releaseHold(tx, use.sessionId);
  const taken = Math.max(0, Math.min(use.amount, balance));
  if (taken > 0) {
    await tx.execute(sql`
      INSERT INTO credit_movements (email, amount, reason, order_id, comment, author, created_at)
      VALUES (${email}, ${-taken}, 'purchase', ${use.orderId}, null, 'Sistema',
        ${use.at.toISOString()})`);
  }
  return taken;
}
