import { createHmac } from "node:crypto";

import config from "@payload-config";
import { betterAuth } from "better-auth";
import { getPayload, type Payload } from "payload";

import { accountLink } from "@/domain/auth/links";
import { serverEnv } from "@/env";
import { defaultLocale, isLocale } from "@/i18n/locales";
import { enqueueEmail } from "@/lib/email/outbox";

import { type AccountEmailRequest, authOptions } from "./options";

const siteOrigin = (): string => serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");

/** Better Auth's own secret, derived from the app's: one secret less to manage. */
const authSecret = (secret: string) =>
  createHmac("sha256", secret).update("sijou-customer-auth").digest("base64url");

/**
 * D-4: Better Auth makes the link's secret; the shop builds the link to its own page (the
 * person confirms there with a button, so a mail scanner that opens links uses nothing up) and
 * queues the email in the person's language.
 */
async function sendAccountEmail(payload: Payload, request: AccountEmailRequest): Promise<void> {
  const locale = isLocale(request.user.locale) ? request.user.locale : defaultLocale;
  const page = request.kind === "account-reset" ? "/account/reset" : "/account/verify";
  const url = request.token ? accountLink(siteOrigin(), locale, page, request.token) : null;
  await enqueueEmail(payload, {
    key: `${request.kind}:${request.user.id}:${Date.now()}`,
    template: request.kind,
    locale,
    to: request.user.email,
    data: url ? { url } : {},
    // The link is a secret: once sent, the outbox forgets it (F-006).
    sensitive: url !== null,
  });
}

function create(payload: Payload) {
  const env = serverEnv();
  return betterAuth(
    authOptions({
      pool: payload.db.pool,
      secret: authSecret(env.PAYLOAD_SECRET),
      baseURL: siteOrigin(),
      send: (request) => sendAccountEmail(payload, request),
    }),
  );
}

export type Auth = ReturnType<typeof create>;

let instance: Promise<Auth> | undefined;

/** The customers' Better Auth, on Payload's connection pool. */
export function getAuth(): Promise<Auth> {
  instance ??= getPayload({ config }).then(create);
  return instance;
}

/** F-007 CA-2: an account email sent by the shop itself (the new sign-up flow, F-070 H-12). */
export async function sendAccountMail(request: AccountEmailRequest): Promise<void> {
  await sendAccountEmail(await getPayload({ config }), request);
}
