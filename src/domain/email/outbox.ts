/**
 * F-006: the outbox rules (CA-3, CA-4, CA-7 and the bounce edge case). Pure: the server code in
 * `src/lib/email/` reads and writes the rows, these functions decide what happens to them.
 */

/** Templates the outbox can send. Later features add theirs here. */
export const TEMPLATE_IDS = [
  "test",
  "admin-password-reset",
  "contact-message",
  "contact-received",
  "order-confirmation",
  "order-new-admin",
  // F-041: a parcel left, and the whole order arrived.
  "order-shipped",
  "order-delivered",
  // F-007: customer accounts (verify the email, reset the password, a sign-up for a known email).
  "account-verify",
  "account-reset",
  "account-exists",
  // F-063: a variant the customer asked about is back.
  "restock",
  // F-014 CA-5: the daily stock digest to the shop.
  "stock-digest",
  // F-043 CA-5: money given back.
  "refund",
  // F-042 CA-6: the order changed before shipping.
  "order-edited",
  "order-payment-expired",
  // F-060 CA-11: a reservation has its stock.
  "reservation-ready",
  // F-061: past its latest date (wait or cancel), and the shop's new date.
  "reservation-overdue",
  "reservation-new-date",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === "string" && (TEMPLATE_IDS as readonly string[]).includes(value);
}

export const EMAIL_STATUSES = [
  "pending",
  "sending",
  "sent",
  "captured",
  "failed",
  "bounced",
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

/** Panel labels (the admin is in Spanish). */
export const STATUS_LABELS: Record<EmailStatus, string> = {
  pending: "Pendiente",
  sending: "Enviando",
  sent: "Enviado",
  captured: "Capturado",
  failed: "Fallido",
  bounced: "Rebotado",
};

export const TEMPLATE_LABELS: Record<TemplateId, string> = {
  test: "Email de prueba",
  "admin-password-reset": "Restablecer contraseña del panel",
  "contact-message": "Consulta desde la web",
  "contact-received": "Acuse de una consulta",
  "order-confirmation": "Confirmación de pedido",
  "order-new-admin": "Pedido nuevo (aviso a la tienda)",
  "order-shipped": "Pedido en camino",
  "order-delivered": "Pedido entregado (petición de opinión)",
  "account-verify": "Verificar el email de una cuenta",
  "account-reset": "Restablecer la contraseña de una cuenta",
  "account-exists": "Aviso: ya tienes cuenta",
  restock: "Aviso: vuelve un producto",
  "stock-digest": "Resumen diario de stock (aviso a la tienda)",
  refund: "Reembolso",
  "order-edited": "Pedido modificado",
  "order-payment-expired": "Edición deshecha por falta de pago",
  "reservation-ready": "Reserva con stock, en preparación",
  "reservation-overdue": "Reserva vencida: esperar o cancelar",
  "reservation-new-date": "Nueva fecha de una reserva",
};

/** F-052 D-7: a contact message is answered to the customer; every other email, to the shop. */
export function replyToFor(
  template: string,
  data: Record<string, unknown> | null,
  contactEmail: string | null,
): string | null {
  if (template === "contact-message" && typeof data?.email === "string" && data.email) {
    return data.email;
  }
  return contactEmail;
}

const MINUTE = 60_000;

/** CA-3: wait before each retry. The first send plus these 5 retries cover about 17 hours. */
export const RETRY_DELAYS_MS = [10, 30, 60, 180, 720].map((minutes) => minutes * MINUTE);

/** CA-3: total attempts (the first send and 5 retries). */
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** How long a worker holds a row while sending it; after that another worker may take it. */
export const LEASE_MS = 5 * MINUTE;

/** D-9: emails older than this are deleted. */
export const RETENTION_DAYS = 365;

/** Wait after the `attempt`-th failed attempt (1-based), or `null` when no retry is left. */
export function retryDelay(attempt: number): number | null {
  return RETRY_DELAYS_MS[attempt - 1] ?? null;
}

/** What the provider answered. `status` is the HTTP status; absent for network errors. */
export type SendResult =
  | { ok: true; providerId: string | null; captured: boolean }
  | { ok: false; status?: number; error: string };

/** Network errors, 429 and 5xx are worth retrying; any other 4xx will fail the same way again. */
export function classifyFailure(result: { status?: number }): "retry" | "permanent" {
  const { status } = result;
  if (status === undefined || status === 429 || status >= 500) return "retry";
  return "permanent";
}

export interface OutboxState {
  status: EmailStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
  providerId: string | null;
  sentAt: Date | null;
}

/** The row after an attempt. `alert` is true when the email just failed for good (CA-3). */
export function afterAttempt(
  attemptsBefore: number,
  result: SendResult,
  now: Date,
): OutboxState & { alert: boolean } {
  const attempts = attemptsBefore + 1;
  if (result.ok) {
    return {
      status: result.captured ? "captured" : "sent",
      attempts,
      nextAttemptAt: null,
      lastError: null,
      providerId: result.providerId,
      sentAt: now,
      alert: false,
    };
  }
  const delay = classifyFailure(result) === "retry" ? retryDelay(attempts) : null;
  const base = { attempts, lastError: result.error, providerId: null, sentAt: null };
  if (delay === null) return { ...base, status: "failed", nextAttemptAt: null, alert: true };
  return {
    ...base,
    status: "pending",
    nextAttemptAt: new Date(now.getTime() + delay),
    alert: false,
  };
}

/** Bounce edge case: a bounced or complained-about email is never retried, whatever its state. */
export function isBounceEvent(type: unknown): boolean {
  return type === "email.bounced" || type === "email.complained";
}

type Source = Record<string, string | undefined>;

/**
 * CA-7, D-4: emails leave only in production, with delivery switched on (after the domain is
 * verified, N-01/N-11) and the provider configured. Everything else is captured.
 */
export function deliveryMode(source: Source): "deliver" | "capture" {
  const ready =
    source.VERCEL_ENV === "production" &&
    source.EMAIL_DELIVERY === "on" &&
    Boolean(source.RESEND_API_KEY) &&
    Boolean(source.EMAIL_FROM);
  return ready ? "deliver" : "capture";
}

/** D-8: the idempotency key of the n-th resend of an email. */
export function resendKey(key: string, count: number): string {
  return `${key}#reenvio-${count}`;
}

/** D-9: the cut-off date for deletion. */
export function retentionCutoff(now: Date): Date {
  return new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * MINUTE);
}
