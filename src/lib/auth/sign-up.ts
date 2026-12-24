import "server-only";

import { randomBytes, randomUUID } from "node:crypto";

import type { Locale } from "@/i18n/locales";

import { VERIFY_SECONDS } from "./options";
import { getAuth, sendAccountMail } from "./server";

/**
 * F-007 CA-2, changed on 21-12-2026 (F-070 H-12, ASVS 2.5): nobody creates an account for an
 * address they cannot read. Signing up only sends a link; the account is created when the link
 * is opened and the person chooses the password there. So nobody can register someone else's
 * email with a password of their own and wait for the owner to confirm it, and unconfirmed
 * sign-ups leave no account behind.
 */

const identifier = (token: string) => `sign-up:${token}`;

interface Pending {
  email: string;
  name: string;
  locale: Locale;
  /** F-060 CA-4: a path of this site to go back to, already checked (`safeNext`). */
  next?: string;
}

/**
 * The first step: a link for a new address, or the «you already have an account» notice for a
 * confirmed one. The answer is the same either way (D-6): it never says if an account exists.
 */
export async function startSignUp(pending: Pending): Promise<void> {
  const auth = await getAuth();
  const context = await auth.$context;
  const existing = await context.internalAdapter.findUserByEmail(pending.email);
  if (existing?.user.emailVerified) {
    const { user } = existing;
    const locale: unknown = (user as Record<string, unknown>).locale;
    await sendAccountMail({
      kind: "account-exists",
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        locale: typeof locale === "string" ? locale : pending.locale,
      },
      token: null,
    });
    return;
  }
  const token = randomBytes(32).toString("base64url");
  await context.internalAdapter.createVerificationValue({
    identifier: identifier(token),
    value: JSON.stringify(pending),
    expiresAt: new Date(Date.now() + VERIFY_SECONDS * 1000),
  });
  await sendAccountMail({
    kind: "account-verify",
    user: {
      id: `new-${randomUUID()}`,
      email: pending.email,
      name: pending.name,
      locale: pending.locale,
    },
    token,
  });
}

export type FinishedSignUp =
  | { status: "created"; userId: string; email: string; next: string | null }
  | { status: "expired" }
  | { status: "exists" };

/**
 * The second step, from the link: the link is used up (once, even with two clicks at a time) and
 * the account is created confirmed, with the chosen password. An unconfirmed account that an
 * older sign-up left on the address is replaced: whoever made it never proved the address.
 */
export async function finishSignUp(token: string, password: string): Promise<FinishedSignUp> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { status: "expired" };
  const auth = await getAuth();
  const context = await auth.$context;
  const found = await context.internalAdapter.consumeVerificationValue(identifier(token));
  if (!found) return { status: "expired" };
  const pending = JSON.parse(found.value) as Pending;

  const existing = await context.internalAdapter.findUserByEmail(pending.email);
  if (existing?.user.emailVerified) return { status: "exists" };
  if (existing) await context.internalAdapter.deleteUser(existing.user.id);

  const user = await context.internalAdapter.createUser(
    { email: pending.email, name: pending.name, emailVerified: true, locale: pending.locale },
    { method: "email-password" },
  );
  await context.internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await context.password.hash(password),
  });
  return { status: "created", userId: user.id, email: user.email, next: pending.next ?? null };
}
