import config from "@payload-config";
import { connection, type NextRequest } from "next/server";
import { getPayload } from "payload";

import { isCronAuthorized } from "@/domain/email/cron";
import { processOutbox, purgeOld } from "@/lib/email/outbox";
import { revertExpiredPayments } from "@/lib/order-payments";
import { purgeStripeEvents } from "@/lib/orders";

export const maxDuration = 60;

/** Stop claiming new batches after this, so the run ends well inside maxDuration. */
const BUDGET_MS = 45_000;
const BATCH = 20;

/**
 * F-006 D-3: the Vercel schedule (every 10 minutes, vercel.json) sends what is due: retries and
 * anything `after()` did not get to. Also deletes emails older than 12 months (D-9) and undoes
 * the edits whose payment expired (F-042 plan D-14).
 */
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  if (!isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const payload = await getPayload({ config });
  // F-042 plan D-14: unpaid edits are undone first, so their emails go out in this same run.
  const payments = await revertExpiredPayments(payload);
  const started = Date.now();
  const total = { processed: 0, sent: 0, captured: 0, retrying: 0, failed: 0 };
  for (;;) {
    const batch = await processOutbox(payload, { limit: BATCH });
    for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += batch[key];
    if (batch.processed < BATCH || Date.now() - started > BUDGET_MS) break;
  }
  const purged = await purgeOld(payload);
  // F-033: old Stripe event ids go in the same daily pass.
  const events = await purgeStripeEvents(payload);
  return Response.json({ ...total, purged, events, payments });
}
