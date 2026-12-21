import type { BetterAuthOptions } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import type { Pool } from "pg";

import { PASSWORD_MIN } from "@/domain/auth/auth";

/** The three emails Better Auth asks the shop to send (plan D-4, D-6). */
export type AccountEmail = "account-verify" | "account-reset" | "account-exists";

export interface AccountEmailRequest {
  kind: AccountEmail;
  user: { id: string; email: string; name: string; locale?: string | null };
  /** The single-use secret of the link; none for the «you already have an account» notice. */
  token: string | null;
}

/** 30 days (D-3). */
export const SESSION_SECONDS = 60 * 60 * 24 * 30;
/** CA-3: a reset link lives one hour. */
export const RESET_SECONDS = 60 * 60;
/** A verification link lives a day: people open their email later than they reset passwords. */
export const VERIFY_SECONDS = 60 * 60 * 24;

const timestamps = { createdAt: "created_at", updatedAt: "updated_at" } as const;

/**
 * F-007 (plan D-1 to D-8): Better Auth for customers, in our Postgres, with its own cookie.
 * Administrators keep Payload's auth: a customer session never reaches Payload's `req.user`.
 *
 * There is no public `/api/auth` route: the shop calls `auth.api` from its Server Actions, so
 * only the flows the shop uses exist.
 */
export function authOptions(deps: {
  pool: Pool;
  secret: string;
  baseURL: string;
  send: (request: AccountEmailRequest) => Promise<void>;
}) {
  return {
    appName: "Sijôu",
    baseURL: deps.baseURL,
    secret: deps.secret,
    database: deps.pool,
    // No usage data leaves the shop.
    telemetry: { enabled: false },
    user: {
      modelName: "auth_user",
      fields: { emailVerified: "email_verified", ...timestamps },
      additionalFields: {
        // The language of the account's emails.
        locale: { type: "string", required: false },
        // D-9: the cart, as the `cart` cookie holds it.
        cart: { type: "string", required: false, input: false },
      },
    },
    session: {
      modelName: "auth_session",
      fields: {
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        userId: "user_id",
        ...timestamps,
      },
      expiresIn: SESSION_SECONDS,
      updateAge: 60 * 60 * 24,
    },
    account: {
      modelName: "auth_account",
      fields: {
        accountId: "account_id",
        providerId: "provider_id",
        userId: "user_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        ...timestamps,
      },
    },
    verification: {
      modelName: "auth_verification",
      fields: { expiresAt: "expires_at", ...timestamps },
    },
    emailAndPassword: {
      enabled: true,
      // CA-4 (changed 21-12-2026, F-070 H-11): a new password has at least 12 characters. The
      // shop's own forms check it first (with a clear message); this is the last line.
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: 1000,
      // CA-2: no session until the email is verified.
      requireEmailVerification: true,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_SECONDS,
      sendResetPassword: ({ user, token }) =>
        deps.send({ kind: "account-reset", user: accountUser(user), token }),
      // D-6: the same answer as a new sign-up, and a notice to the address's owner.
      onExistingUserSignUp: ({ user }) =>
        deps.send({ kind: "account-exists", user: accountUser(user), token: null }),
    },
    emailVerification: {
      // F-070 H-12: the shop's own sign-up sends the link (`lib/auth/sign-up.ts`); Better Auth's
      // sign-up endpoint is not exposed.
      sendOnSignUp: false,
      expiresIn: VERIFY_SECONDS,
      sendVerificationEmail: ({ user, token }) =>
        deps.send({ kind: "account-verify", user: accountUser(user), token }),
    },
    advanced: {
      cookiePrefix: "sijou",
      useSecureCookies: deps.baseURL.startsWith("https://"),
    },
    databaseHooks: {
      session: {
        create: {
          // Constitution VI: no IP address or browser string stored in clear.
          before: (session) =>
            Promise.resolve({ data: { ...session, ipAddress: null, userAgent: null } }),
        },
      },
    },
    plugins: [nextCookies()],
  } satisfies BetterAuthOptions;
}

function accountUser(user: { id: string; email: string; name: string } & Record<string, unknown>) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    locale: typeof user.locale === "string" ? user.locale : null,
  };
}
