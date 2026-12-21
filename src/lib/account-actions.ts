"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  type AuthError,
  type AuthField,
  checkEmailOnly,
  checkNewPassword,
  checkSignIn,
  checkSignUp,
  safeNext,
} from "@/domain/auth/auth";
import { EMPTY_CART, mergeCarts } from "@/domain/cart/cart";
import { clientIp } from "@/domain/contact/spam";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { attemptKey, recordFailure, tooManyFailures } from "@/lib/auth/attempts";
import { readAccountCart, saveAccountCart } from "@/lib/auth/customer";
import { setAccountHint } from "@/lib/auth/hint";
import { getAuth } from "@/lib/auth/server";
import { readCart, writeCart } from "@/lib/cart";

export type AccountState =
  | {
      status: "idle" | "sent" | "done" | "limited" | "wrong" | "unverified" | "expired" | "failed";
    }
  | { status: "invalid"; errors: Partial<Record<AuthField, AuthError>> };

const localeOf = (form: FormData): Locale => {
  const raw = form.get("locale");
  return typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
};

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/**
 * The IP's key for one kind of attempt: sign-ins and sign-ups count apart from the requests
 * that send an email, so asking for a link does not lock anyone out of signing in.
 */
async function ipKey(kind: "sign-in" | "sign-up" | "email"): Promise<string> {
  const request = await headers();
  const ip = clientIp(request.get("x-forwarded-for"), request.get("x-real-ip"));
  return attemptKey("ip", `${kind}:${ip}`);
}

/**
 * F-070 CA-2: emails sent to one address, whoever asks (a key apart from the sign-in failures, so
 * nobody locks a customer out by asking for emails in their name).
 */
const mailKey = (email: string) => attemptKey("email", `mail:${email}`);

const accountPath = (locale: Locale) => getPathname({ locale, href: "/account" });

/**
 * CA-1, CA-5: email and password. The answer to a wrong email or password is the same; past
 * 5 failures in 15 minutes for the IP or the account, nobody gets in from there for a while.
 * On success the guest cart joins the account's (F-030 CA-1, D-9).
 */
export async function signIn(_: AccountState, form: FormData): Promise<AccountState> {
  const locale = localeOf(form);
  const check = checkSignIn((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const { email, password } = check.value;
  const now = new Date();
  const keys = [await ipKey("sign-in"), attemptKey("email", email)];
  if (await tooManyFailures(keys, now)) return { status: "limited" };

  const auth = await getAuth();
  let userId: string;
  try {
    const result = await auth.api.signInEmail({
      body: { email, password, rememberMe: true },
      headers: await headers(),
    });
    userId = result.user.id;
  } catch (error) {
    if (error instanceof APIError && error.body?.code === "EMAIL_NOT_VERIFIED") {
      return { status: "unverified" };
    }
    if (error instanceof APIError) {
      await recordFailure(keys, now);
      return { status: "wrong" };
    }
    throw error;
  }

  const merged = mergeCarts(await readAccountCart(userId), await readCart());
  await writeCart(merged);
  await saveAccountCart(userId, merged);
  await setAccountHint(true);
  redirect(safeNext(form.get("next"), accountPath(locale)));
}

/** CA-2, D-6: the same answer whether or not the email already has an account. */
export async function signUp(_: AccountState, form: FormData): Promise<AccountState> {
  const locale = localeOf(form);
  const check = checkSignUp((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const now = new Date();
  const { email, password, name } = check.value;
  // F-070 CA-2: every attempt counts (a new or a known address both send an email), so nobody
  // can create accounts or flood an inbox in a loop.
  const keys = [await ipKey("sign-up"), mailKey(email)];
  if (await tooManyFailures(keys, now)) return { status: "limited" };
  await recordFailure(keys, now);
  const auth = await getAuth();
  try {
    await auth.api.signUpEmail({
      body: { email, password, name, locale },
      headers: await headers(),
    });
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
    return { status: "failed" };
  }
  return { status: "sent" };
}

/** Edge case: an expired or used link offers a new one; the answer never says if it exists. */
export async function resendVerification(_: AccountState, form: FormData): Promise<AccountState> {
  const check = checkEmailOnly((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const now = new Date();
  const keys = [await ipKey("email"), mailKey(check.value.email)];
  if (await tooManyFailures(keys, now)) return { status: "limited" };
  await recordFailure(keys, now);
  const auth = await getAuth();
  try {
    await auth.api.sendVerificationEmail({ body: { email: check.value.email } });
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
  }
  return { status: "sent" };
}

/** CA-2: the button on the verification page. A good link signs the person in. */
export async function verifyEmail(_: AccountState, form: FormData): Promise<AccountState> {
  const locale = localeOf(form);
  const token = text(form, "token");
  const auth = await getAuth();
  try {
    await auth.api.verifyEmail({ query: { token }, headers: await headers() });
  } catch (error) {
    if (error instanceof APIError) return { status: "expired" };
    throw error;
  }
  await setAccountHint(true);
  redirect(`${accountPath(locale)}?verified=1`);
}

/** CA-3, D-5: the same answer whether or not the email has an account. */
export async function requestReset(_: AccountState, form: FormData): Promise<AccountState> {
  const check = checkEmailOnly((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const now = new Date();
  const keys = [await ipKey("email"), mailKey(check.value.email)];
  if (await tooManyFailures(keys, now)) return { status: "limited" };
  await recordFailure(keys, now);
  const auth = await getAuth();
  try {
    await auth.api.requestPasswordReset({ body: { email: check.value.email } });
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
  }
  return { status: "sent" };
}

/** CA-3: a link works once and for an hour; every session of the account is closed. */
export async function resetPassword(_: AccountState, form: FormData): Promise<AccountState> {
  const check = checkNewPassword((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const auth = await getAuth();
  try {
    await auth.api.resetPassword({
      body: { token: text(form, "token"), newPassword: check.value.password },
    });
  } catch (error) {
    if (error instanceof APIError) return { status: "expired" };
    throw error;
  }
  return { status: "done" };
}

/** CA-9: signing out also takes the cart off this device (it stays in the account). */
export async function signOut(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const auth = await getAuth();
  await auth.api.signOut({ headers: await headers() });
  await writeCart(EMPTY_CART);
  await setAccountHint(false);
  redirect(accountPath(locale));
}
