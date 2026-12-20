import config from "@payload-config";
import { connection, type NextRequest } from "next/server";
import { getPayload } from "payload";

import { isCronAuthorized } from "@/domain/email/cron";
import { runStockDaily } from "@/lib/stock-daily";

export const maxDuration = 300;

/**
 * F-014 D-5: the daily stock pass (vercel.json, 03:00 UTC): retires expired lots, moves lots near
 * their expiry to «Ofertas», checks low stock and queues the admin digest. Safe to run again.
 */
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  if (!isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const payload = await getPayload({ config });
  return Response.json(await runStockDaily(payload));
}
