import config from "@payload-config";
import { connection, type NextRequest } from "next/server";
import { getPayload } from "payload";

import { HANDLED_EVENTS } from "@/domain/orders/orders";
import { serverEnv } from "@/env";
import { reportAlert } from "@/lib/observability";
import { handleStripeEvent } from "@/lib/orders";
import { paymentsMode, stripeClient } from "@/lib/stripe";

export const maxDuration = 30;

/**
 * F-033: Stripe tells us a payment went through, and the order is created here, never on the
 * confirmation page. The signature is checked against the untouched body (CA-1): unsigned, badly
 * signed or stale calls get a 400 and nothing is read from them. The same event twice does
 * nothing (CA-2). A failure answers 500 with nothing written, and Stripe retries (CA-8).
 */
export async function POST(request: NextRequest): Promise<Response> {
  await connection();
  const secret = serverEnv().STRIPE_WEBHOOK_SECRET;
  if (!secret || paymentsMode() === "off") return new Response("Not configured", { status: 503 });

  const body = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });
  let event;
  try {
    event = await stripeClient().webhooks.constructEventAsync(body, signature, secret);
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }
  if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) {
    return Response.json({ received: true, result: "ignored" });
  }

  try {
    const outcome = await handleStripeEvent(await getPayload({ config }), event);
    return Response.json({ received: true, result: outcome.result });
  } catch (error) {
    reportAlert("stripe-webhook", `Stripe event ${event.id} (${event.type}) failed`, {
      event: event.id,
      type: event.type,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Response("Order not created", { status: 500 });
  }
}
