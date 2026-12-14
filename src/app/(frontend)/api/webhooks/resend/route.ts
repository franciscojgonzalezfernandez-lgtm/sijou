import config from "@payload-config";
import { connection, type NextRequest } from "next/server";
import { getPayload } from "payload";

import { isBounceEvent } from "@/domain/email/outbox";
import { verifyWebhook } from "@/domain/email/webhook";
import { markBounced } from "@/lib/email/outbox";

/**
 * F-006 bounce edge case: Resend tells us when an email bounced or was marked as spam; that email
 * is never retried. Signed with Svix (RESEND_WEBHOOK_SECRET): unsigned or stale calls get a 400.
 * Idempotent: the same event twice changes nothing.
 */
export async function POST(request: NextRequest): Promise<Response> {
  await connection();
  const body = await request.text();
  const valid = verifyWebhook(
    {
      id: request.headers.get("svix-id"),
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature"),
    },
    body,
    process.env.RESEND_WEBHOOK_SECRET ?? "",
    new Date(),
  );
  if (!valid) return new Response("Invalid signature", { status: 400 });

  let event: { type?: unknown; data?: { email_id?: unknown } };
  try {
    event = JSON.parse(body) as typeof event;
  } catch {
    return new Response("Invalid body", { status: 400 });
  }
  const emailId = event.data?.email_id;
  if (isBounceEvent(event.type) && typeof emailId === "string") {
    await markBounced(await getPayload({ config }), emailId);
  }
  return Response.json({ ok: true });
}
