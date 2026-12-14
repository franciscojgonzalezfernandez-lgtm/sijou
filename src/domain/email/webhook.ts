import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * F-006: Resend signs its webhooks with Svix. The signature is the base64 HMAC-SHA256 of
 * `${id}.${timestamp}.${body}` with the secret's bytes (the part after `whsec_`, base64). The
 * header may carry several space-separated `v1,<signature>` entries (during key rotation).
 */

/** Replay protection: events older or newer than this are refused. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export interface WebhookHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

function sign(secret: string, content: string): Buffer {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return createHmac("sha256", key).update(content).digest();
}

export function verifyWebhook(
  headers: WebhookHeaders,
  body: string,
  secret: string,
  now: Date,
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(now.getTime() / 1000 - seconds) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = sign(secret, `${id}.${timestamp}.${body}`);
  return signature.split(" ").some((entry) => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Test helper and documentation of the format: the header value for a body. */
export function signWebhook(id: string, timestamp: string, body: string, secret: string): string {
  return `v1,${sign(secret, `${id}.${timestamp}.${body}`).toString("base64")}`;
}
