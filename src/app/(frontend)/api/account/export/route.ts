import config from "@payload-config";
import { getPayload } from "payload";

import { exportAccount } from "@/lib/account-data";
import { currentCustomer } from "@/lib/auth/customer";

/**
 * F-034 CA-7, plan D-6: the signed-in customer's data as a JSON download. Only with the session
 * cookie (same origin, `SameSite=Lax`); never cached anywhere.
 */
export async function GET(): Promise<Response> {
  const customer = await currentCustomer();
  if (!customer) {
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const now = new Date();
  const document = await exportAccount(await getPayload({ config }), customer, now);
  return new Response(JSON.stringify(document, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="sijou-${now.toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
