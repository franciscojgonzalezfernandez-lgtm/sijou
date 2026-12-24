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
import { finishSignUp, startSignUp } from "@/lib/auth/sign-up";
import { readCart, writeCart } from "@/lib/cart";

export type AccountState =
  | {
      status:
        | "idle"
        | "sent"
        | "done"
        | "limited"
        | "wrong"
        | "unverified"
        | "expired"
        | "exists"
        | "failed";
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

  await welcome(userId);
  redirect(safeNext(form.get("next"), accountPath(locale)));
}

/** After signing in: the guest cart joins the account's (F-030 CA-1, D-9). */
async function welcome(userId: string): Promise<void> {
  const merged = mergeCarts(await readAccountCart(userId), await readCart());
  await writeCart(merged);
  await saveAccountCart(userId, merged);
  await setAccountHint(true);
}

/**
 * CA-2, D-6 (changed 21-12-2026, F-070 H-12): the name and the email only; the email brings a
 * link to choose the password, and the account exists from then on. The answer is the same
 * whether or not the address already has an account. Every attempt counts, per IP and per
 * address, so nobody floods an inbox in a loop (F-070 CA-2).
 */
export async function signUp(_: AccountState, form: FormData): Promise<AccountState> {
  const locale = localeOf(form);
  const check = checkSignUp((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const now = new Date();
  const { email, name } = check.value;
  const keys = [await ipKey("sign-up"), mailKey(email)];
  if (await tooManyFailures(keys, now)) return { status: "limited" };
  await recordFailure(keys, now);
  const next = safeNext(form.get("next"), "");
  await startSignUp({ email, name, locale, ...(next && { next }) });
  return { status: "sent" };
}

/**
 * CA-2: the page of the email's link. The password is checked before the link is used, so a
 * short one can be fixed with the same link; then the account is created, confirmed, and the
 * person is signed in.
 */
export async function createAccount(_: AccountState, form: FormData): Promise<AccountState> {
  const locale = localeOf(form);
  const check = checkNewPassword((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const { password } = check.value;
  const created = await finishSignUp(text(form, "token"), password);
  if (created.status !== "created") return { status: created.status };

  const auth = await getAuth();
  await auth.api.signInEmail({
    body: { email: created.email, password, rememberMe: true },
    headers: await headers(),
  });
  await welcome(created.userId);
  // F-060 CA-4: back to what they were reserving when they had to sign up.
  redirect(created.next ?? `${accountPath(locale)}?verified=1`);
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
