import { sql } from "@payloadcms/db-postgres";
import { after } from "next/server";
import type { Payload } from "payload";

import {
  LEASE_MS,
  afterAttempt,
  deliveryMode,
  isTemplateId,
  resendKey,
  retentionCutoff,
  type SendResult,
  type TemplateId,
  replyToFor,
} from "@/domain/email/outbox";
import { resolveSettings, isValidEmail, type Settings } from "@/domain/settings/settings";
import { renderEmail, type RenderedEmail } from "@/emails/render";
import { isLocale, type Locale } from "@/i18n/locales";
import { reportAlert } from "@/lib/observability";
import type { Tx } from "@/lib/stock";

import { captureProvider, resendProvider, type EmailProvider } from "./provider";

/**
 * F-006: the outbox (ADR-07, plan D-1). Plain SQL, like the stock (F-013): an email is queued in
 * the caller's transaction (CA-2), rows are claimed with SKIP LOCKED and a lease, and nothing else
 * writes the `emails` table (the collection is read-only in Payload).
 */

/** A refused panel action, with its HTTP status and a Spanish message for the admin. */
export class EmailError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "EmailError";
  }
}

export interface NewEmail {
  /** CA-4: one email per key, ever. */
  key: string;
  template: TemplateId;
  locale: Locale;
  to: string;
  data?: Record<string, unknown>;
  /** D-6: the body holds a secret; it is cleared once sent and cannot be resent. */
  sensitive?: boolean;
  requestedBy?: string | null;
  resendOf?: number | null;
  /** F-041 CA-6: the order the email is about, for its detail in the panel. */
  orderId?: number | null;
}

/** Runs the outbox after the response, inside a request; elsewhere the schedule picks it up. */
function processSoon(payload: Payload): void {
  try {
    after(() => processOutbox(payload).then(() => undefined));
  } catch {
    // Outside a request (scripts, tests): the 10-minute schedule sends it (D-3).
  }
}

/**
 * CA-2, CA-4: queues an email. With `tx` it is part of the caller's transaction, so it is only
 * sent if that commits. Returns `created: false` when the key was already queued.
 */
export async function enqueueEmail(
  payload: Payload,
  email: NewEmail,
  tx?: Tx,
): Promise<{ id: number; created: boolean }> {
  if (!email.key || email.key.length > 300) throw new Error("Email key must be 1-300 characters");
  if (!isTemplateId(email.template))
    throw new Error(`Unknown email template: ${String(email.template)}`);
  if (!isLocale(email.locale)) throw new Error(`Unknown email locale: ${String(email.locale)}`);
  if (!isValidEmail(email.to)) throw new Error("Invalid recipient address");

  const run = async (t: Tx) => {
    const { rows } = await t.execute<{ id: number }>(sql`
      INSERT INTO emails
        (idempotency_key, template, locale, "to", data, status, attempts, next_attempt_at,
         sensitive, requested_by, resend_of_id, order_id, updated_at, created_at)
      VALUES
        (${email.key}, ${email.template}, ${email.locale}, ${email.to.trim()},
         ${JSON.stringify(email.data ?? {})}::jsonb, 'pending', 0, now(),
         ${email.sensitive ?? false}, ${email.requestedBy ?? null}, ${email.resendOf ?? null},
         ${email.orderId ?? null}, now(), now())
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id`);
    if (rows[0]) return { id: Number(rows[0].id), created: true };
    const existing = await t.execute<{ id: number }>(
      sql`SELECT id FROM emails WHERE idempotency_key = ${email.key}`,
    );
    return { id: Number(existing.rows[0]!.id), created: false };
  };

  const result = tx ? await run(tx) : await payload.db.drizzle.transaction(run);
  if (result.created) processSoon(payload);
  return result;
}

async function readSettings(payload: Payload): Promise<Settings> {
  return resolveSettings(await payload.findGlobal({ slug: "settings", depth: 0 }));
}

interface ClaimedRow extends Record<string, unknown> {
  id: number;
  template: string;
  locale: string;
  to: string;
  data: Record<string, unknown> | null;
  attempts: number;
  sensitive: boolean;
}

function defaultProvider(): EmailProvider {
  return deliveryMode(process.env) === "deliver"
    ? resendProvider(process.env.RESEND_API_KEY!)
    : captureProvider;
}

/** Fallback sender while capturing (EMAIL_FROM is only set with the real domain, N-01). */
const CAPTURE_FROM = "Sijôu <hello@example.invalid>";

export interface ProcessResult {
  processed: number;
  sent: number;
  captured: number;
  retrying: number;
  failed: number;
}

/**
 * CA-3: sends what is due. Claims up to `limit` rows in one statement (pending and due, or
 * `sending` with an expired lease), so two workers never take the same email; renders each one
 * in its language and hands it to the provider; stores the outcome. One failing email never
 * stops the others.
 */
export async function processOutbox(
  payload: Payload,
  { limit = 20, now = new Date(), provider = defaultProvider() } = {},
): Promise<ProcessResult> {
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  const { rows } = await payload.db.drizzle.execute<ClaimedRow>(sql`
    UPDATE emails SET status = 'sending', locked_until = ${leaseUntil.toISOString()}
    WHERE id IN (
      SELECT id FROM emails
      WHERE (status = 'pending' AND next_attempt_at <= ${now.toISOString()})
         OR (status = 'sending' AND locked_until < ${now.toISOString()})
      ORDER BY next_attempt_at ASC NULLS FIRST, id ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING id, template, locale, "to", data, attempts, sensitive`);

  const result: ProcessResult = { processed: 0, sent: 0, captured: 0, retrying: 0, failed: 0 };
  if (rows.length === 0) return result;
  const settings = await readSettings(payload);
  const from = process.env.EMAIL_FROM || CAPTURE_FROM;

  for (const row of rows) {
    let subject: string | null = null;
    let outcome: SendResult;
    try {
      const rendered = await renderRow(row, settings);
      subject = rendered.subject;
      outcome = await provider.send({
        id: Number(row.id),
        from,
        replyTo: replyToFor(row.template, row.data, settings.contactEmail),
        to: row.to,
        ...rendered,
      });
    } catch (error) {
      outcome = { ok: false, error: `Render error: ${String(error)}` };
    }
    const state = afterAttempt(Number(row.attempts), outcome, now);
    // F-070: a secret link is forgotten once it is sent, and also once sending gives up.
    const clearData = row.sensitive && state.status !== "pending";
    await payload.db.drizzle.execute(sql`
      UPDATE emails SET
        status = ${state.status}, attempts = ${state.attempts},
        next_attempt_at = ${state.nextAttemptAt?.toISOString() ?? null},
        last_error = ${state.lastError}, provider_id = ${state.providerId},
        sent_at = ${state.sentAt?.toISOString() ?? null}, locked_until = NULL,
        subject = COALESCE(${subject}, subject),
        data = CASE WHEN ${clearData} THEN NULL ELSE data END,
        updated_at = now()
      WHERE id = ${row.id} AND status = 'sending'`);
    result.processed += 1;
    if (state.status === "sent") result.sent += 1;
    else if (state.status === "captured") result.captured += 1;
    else if (state.status === "pending") result.retrying += 1;
    else result.failed += 1;
    if (state.alert) {
      // CA-3 (F-005 D-5): no address in the alert, only what identifies the row.
      reportAlert(
        "email-failed",
        `Email ${row.id} (${row.template}) failed after ${state.attempts} attempts: ${state.lastError ?? ""}`,
        { emailId: Number(row.id), template: row.template },
      );
    }
  }
  return result;
}

function renderRow(row: ClaimedRow, settings: Settings): Promise<RenderedEmail> {
  if (!isTemplateId(row.template) || !isLocale(row.locale)) {
    throw new Error(`Unknown template or locale: ${row.template}/${row.locale}`);
  }
  return renderEmail(row.template, { locale: row.locale, settings, data: row.data ?? {} });
}

/** Bounce edge case: a bounced or complained-about email is never retried. Idempotent. */
export async function markBounced(payload: Payload, providerId: string): Promise<boolean> {
  const { rows } = await payload.db.drizzle.execute(sql`
    UPDATE emails SET status = 'bounced', next_attempt_at = NULL, locked_until = NULL,
      updated_at = now()
    WHERE provider_id = ${providerId} AND status <> 'bounced'
    RETURNING id`);
  return rows.length > 0;
}

interface StoredRow extends Record<string, unknown> {
  id: number;
  idempotency_key: string;
  template: string;
  locale: string;
  to: string;
  data: Record<string, unknown> | null;
  sensitive: boolean;
  order_id: number | null;
}

async function storedRow(payload: Payload, id: number): Promise<StoredRow> {
  const { rows } = await payload.db.drizzle.execute<StoredRow>(sql`
    SELECT id, idempotency_key, template, locale, "to", data, sensitive, order_id FROM emails
    WHERE id = ${id}`);
  if (!rows[0]) throw new EmailError("El email no existe.", 404);
  return rows[0];
}

export const SENSITIVE_HIDDEN =
  "Este email lleva un enlace secreto: su contenido no se muestra en el panel.";

export const SENSITIVE_NOT_RESENDABLE =
  "Este email llevaba un enlace secreto: no se puede reenviar. Pide uno nuevo.";

/** CA-6, D-8: a pending copy linked to the original, with a key of its own. */
export async function resendEmail(
  payload: Payload,
  id: number,
  actorEmail: string | null,
): Promise<{ id: number }> {
  const row = await storedRow(payload, id);
  if (row.sensitive) throw new EmailError(SENSITIVE_NOT_RESENDABLE, 400);
  if (!isTemplateId(row.template) || !isLocale(row.locale)) {
    throw new EmailError("La plantilla de este email ya no existe.", 400);
  }
  const { rows } = await payload.db.drizzle.execute<{ count: number }>(
    sql`SELECT count(*)::int AS count FROM emails WHERE resend_of_id = ${id}`,
  );
  const { id: copy } = await enqueueEmail(payload, {
    key: resendKey(row.idempotency_key, Number(rows[0]?.count ?? 0) + 1),
    template: row.template,
    locale: row.locale,
    to: row.to,
    data: row.data ?? {},
    requestedBy: actorEmail,
    resendOf: id,
    orderId: row.order_id === null ? null : Number(row.order_id),
  });
  return { id: copy };
}

/** D-10: a test email to the admin who asks, in the chosen language. */
export async function sendTestEmail(
  payload: Payload,
  to: string,
  locale: Locale,
  now = new Date(),
): Promise<{ id: number }> {
  const { id } = await enqueueEmail(payload, {
    key: `test:${to}:${locale}:${now.getTime()}`,
    template: "test",
    locale,
    to,
    data: { requestedAt: now.toISOString() },
    requestedBy: to,
  });
  return { id };
}

/** The panel's preview: the email as it was (or would be) sent. */
export async function renderStoredEmail(payload: Payload, id: number): Promise<RenderedEmail> {
  const row = await storedRow(payload, id);
  // F-070: a secret link (password reset, verification) is never shown in the panel, not even
  // before it is sent: whoever reads it could use it.
  if (row.sensitive || row.data === null) {
    throw new EmailError(SENSITIVE_HIDDEN, 410);
  }
  return renderRow(row as unknown as ClaimedRow, await readSettings(payload));
}

/** D-9: deletes emails older than 12 months. Returns how many. */
export async function purgeOld(payload: Payload, now = new Date()): Promise<number> {
  const { rows } = await payload.db.drizzle.execute(sql`
    DELETE FROM emails WHERE created_at < ${retentionCutoff(now).toISOString()} RETURNING id`);
  return rows.length;
}
