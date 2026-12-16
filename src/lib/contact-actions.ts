"use server";

import config from "@payload-config";
import { headers } from "next/headers";
import { getPayload } from "payload";
import { sql } from "@payloadcms/db-postgres";

import { checkContact, type Field, type FieldError } from "@/domain/contact/form";
import { clientIp, ipKey, spamVerdict, stampAge } from "@/domain/contact/spam";
import { serverEnv } from "@/env";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { enqueueEmail } from "@/lib/email/outbox";
import { getSettings } from "@/lib/settings";

export type ContactState =
  | { status: "idle" | "sent" | "limited" | "failed" }
  | { status: "invalid"; errors: Partial<Record<Field, FieldError>> };

/**
 * F-052: the contact form. Nothing is stored but the two queued emails (CA-6); a bot is answered
 * as if it had worked (CA-3, D-4).
 */
export async function sendContact(_: ContactState, form: FormData): Promise<ContactState> {
  const raw = form.get("locale");
  const locale: Locale = typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
  const now = new Date();
  const secret = serverEnv().PAYLOAD_SECRET;
  const request = await headers();
  const ip = ipKey(secret, clientIp(request.get("x-forwarded-for"), request.get("x-real-ip")));

  const payload = await getPayload({ config });
  const { rows } = await payload.db.drizzle.execute<{ count: number }>(sql`
    SELECT count(*)::int AS count FROM emails
    WHERE template = 'contact-message' AND data->>'ip' = ${ip}
      AND created_at > ${new Date(now.getTime() - 3_600_000).toISOString()}`);
  const verdict = spamVerdict({
    honeypot: form.get("website"),
    ageSeconds: stampAge(secret, form.get("stamp"), now),
    sentLastHour: Number(rows[0]?.count ?? 0),
  });
  if (verdict === "bot") return { status: "sent" };

  const check = checkContact((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  if (verdict === "limited") return { status: "limited" };

  const { contactEmail } = await getSettings();
  if (!contactEmail) return { status: "failed" };
  const message = check.value;
  const id = `${now.getTime()}-${crypto.randomUUID()}`;
  await payload.db.drizzle.transaction(async (tx) => {
    await enqueueEmail(
      payload,
      {
        key: `contact-message:${id}`,
        template: "contact-message",
        locale: "es",
        to: contactEmail,
        data: { ...message, locale, ip },
      },
      tx,
    );
    await enqueueEmail(
      payload,
      {
        key: `contact-received:${id}`,
        template: "contact-received",
        locale,
        to: message.email,
      },
      tx,
    );
  });
  return { status: "sent" };
}
