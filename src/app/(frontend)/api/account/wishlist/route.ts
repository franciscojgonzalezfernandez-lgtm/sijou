import config from "@payload-config";
import { getPayload } from "payload";

import { currentCustomer } from "@/lib/auth/customer";
import { wishedIds } from "@/lib/wishlist";

/** F-034 CA-3, plan D-11: the ids of the signed-in customer's saved products, for the hearts. */
export async function GET(): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  const customer = await currentCustomer();
  if (!customer) return new Response(null, { status: 401, headers });
  const ids = await wishedIds(await getPayload({ config }), customer.id);
  return Response.json({ ids }, { headers });
}
