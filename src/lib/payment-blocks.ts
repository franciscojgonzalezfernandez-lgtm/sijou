import { sql } from "@payloadcms/db-postgres";

import { blocksOrder, type PaymentStatus } from "@/domain/orders/edits";

import type { Tx } from "./stock";

/**
 * F-042 plan D-11: true while the order has a pending (or stuck) payment of an edit. The callers
 * refuse shipments, refunds, exchanges and edits with `PENDING_PAYMENT_MESSAGE`.
 */
export async function paymentBlocks(db: Pick<Tx, "execute">, orderId: number): Promise<boolean> {
  const { rows } = await db.execute<{ status: PaymentStatus }>(
    sql`SELECT status FROM order_payments WHERE order_id = ${orderId}`,
  );
  return rows.some((row) => blocksOrder(row.status));
}
