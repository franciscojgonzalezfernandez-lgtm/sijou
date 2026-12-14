import type { EmailAdapter } from "payload";

import { serverEnv } from "@/env";

import { enqueueEmail } from "./outbox";

/**
 * F-006 D-6: Payload's own emails (the panel's "forgot password") go through the outbox too, so
 * they are captured outside production and logged like every other email. Payload only hands us
 * an HTML string, so `Users.auth.forgotPassword` puts a marker in the subject and the reset URL in
 * the body; this adapter turns that into the `admin-password-reset` template.
 */

export const ADMIN_RESET_MARKER = "admin-password-reset";

/**
 * The reset link. Built from the configured site URL, never from the request's Host header, so a
 * forged header cannot point the link at another site (password-reset poisoning).
 */
export function adminResetURL(token: string): string {
  return `${serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/admin/reset/${encodeURIComponent(token)}`;
}

function recipient(to: unknown): string | null {
  if (typeof to === "string") return to;
  if (to && typeof to === "object" && "address" in to && typeof to.address === "string") {
    return to.address;
  }
  return null;
}

export const outboxEmailAdapter: EmailAdapter = ({ payload }) => ({
  name: "sijou-outbox",
  defaultFromAddress: "hello@example.invalid",
  defaultFromName: "Sijôu",
  async sendEmail(message) {
    const to = recipient(message.to);
    if (message.subject !== ADMIN_RESET_MARKER || !to || typeof message.html !== "string") {
      // No other Payload email is used (no verification, no invitations): drop it loudly.
      payload.logger.warn(`Dropped a Payload email without an outbox template: ${message.subject}`);
      return null;
    }
    return enqueueEmail(payload, {
      key: `${ADMIN_RESET_MARKER}:${to}:${Date.now()}`,
      template: "admin-password-reset",
      locale: "es",
      to,
      data: { url: message.html },
      sensitive: true,
    });
  },
});
