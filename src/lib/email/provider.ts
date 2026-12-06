import type { SendResult } from "@/domain/email/outbox";
import { scrubString } from "@/domain/observability/scrub";

/** One email ready to leave. */
export interface OutgoingEmail {
  /** Outbox row id: Resend's idempotency key, so a retry after a cut never sends twice. */
  id: number;
  from: string;
  replyTo: string | null;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailProvider {
  send(email: OutgoingEmail): Promise<SendResult>;
}

/** CA-7, D-4: nothing leaves; the panel shows the email as it would arrive. */
export const captureProvider: EmailProvider = {
  send: () => Promise.resolve({ ok: true, providerId: null, captured: true }),
};

const RESEND_URL = "https://api.resend.com/emails";

/** D-2: Resend's REST API, without its SDK. Errors are stored without personal data. */
export function resendProvider(apiKey: string, fetchImpl: typeof fetch = fetch): EmailProvider {
  return {
    async send(email) {
      try {
        const response = await fetchImpl(RESEND_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `sijou-email-${email.id}`,
          },
          body: JSON.stringify({
            from: email.from,
            to: [email.to],
            subject: email.subject,
            html: email.html,
            text: email.text,
            ...(email.replyTo ? { reply_to: email.replyTo } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) {
          const json = (await response.json().catch(() => ({}))) as { id?: unknown };
          return {
            ok: true,
            providerId: typeof json.id === "string" ? json.id : null,
            captured: false,
          };
        }
        const detail = (await response.text().catch(() => "")).slice(0, 300);
        return {
          ok: false,
          status: response.status,
          error: scrubString(`Resend ${response.status}: ${detail}`),
        };
      } catch (error) {
        return { ok: false, error: scrubString(`Network error: ${String(error)}`) };
      }
    },
  };
}
