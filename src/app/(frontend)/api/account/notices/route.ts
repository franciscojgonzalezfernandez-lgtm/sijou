import config from "@payload-config";
import { getPayload } from "payload";

import { currentCustomer } from "@/lib/auth/customer";
import { openNoticeVariants } from "@/lib/restock-notices";

/** F-063 CA-3, plan D-6: the variants with an open notice, for the buttons of the product page. */
export async function GET(): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  const customer = await currentCustomer();
  if (!customer) return new Response(null, { status: 401, headers });
  const ids = await openNoticeVariants(await getPayload({ config }), customer.id);
  return Response.json({ ids }, { headers });
}
