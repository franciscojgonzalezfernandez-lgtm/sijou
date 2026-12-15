import "server-only";

import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import type Stripe from "stripe";

import {
  cartFingerprint,
  chargedTotal,
  type CheckoutInput,
  type CheckoutOutcome,
  type CheckoutProblem,
  checkoutProblems,
  maskEmail,
  returnOutcome,
  SESSION_SECONDS,
  sessionParams,
} from "@/domain/checkout/checkout";
import { toRappen } from "@/domain/products/price";
import { serverEnv } from "@/env";
import { captureError } from "@/lib/observability";
import type { Locale } from "@/i18n/locales";

import { type CartView, cartView } from "./cart";
import { stripeClient } from "./stripe";

/** The Stripe session opened for this browser's cart (D-5). `httpOnly`, half an hour. */
export const CHECKOUT_COOKIE = "checkout";

/** Only what the checkout uses of the Stripe client, so tests can pass a double. */
export type SessionsApi = Pick<Stripe["checkout"]["sessions"], "create" | "retrieve">;

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;

export const isSessionId = (value: unknown): value is string =>
  typeof value === "string" && value.length < 200 && SESSION_ID.test(value);

/** What `metadata.site` of our sessions holds. */
export const siteOrigin = (): string => serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");

export interface PreparedCheckout {
  view: CartView;
  /** CA-1: why the cart cannot be paid as the customer saw it. Empty = pay. */
  problems: CheckoutProblem[];
  /** What the Stripe session will hold; `null` while there are problems. */
  input: CheckoutInput | null;
}

/**
 * CA-1: the cart read again in full and without cache (prices, promotions, stock, country,
 * packaging, shipping rules) just before paying.
 */
export async function prepareCheckout(locale: Locale, now = Date.now()): Promise<PreparedCheckout> {
  const [view, t] = await Promise.all([
    cartView(locale, { fresh: true }),
    getTranslations({ locale, namespace: "Checkout" }),
  ]);
  const { quote, choice, country } = view.shipping;
  const problems = checkoutProblems({
    lines: view.lines,
    country: choice.kind,
    quoted: quote?.kind === "quote" && country !== null,
    packaging: view.packaging.choice.kind,
  });
  if (problems.length > 0 || quote?.kind !== "quote" || country === null) {
    return { view, problems: problems.length > 0 ? problems : ["country"], input: null };
  }

  const packaging = view.packaging.choice;
  const parts = {
    lines: view.lines.map((line) => ({
      variantId: line.variantId,
      // `details` is only missing on an unavailable line, which is a problem above.
      name: line.details?.name ?? "",
      detail: line.details?.variant ?? null,
      quantity: line.quantity,
      price: line.price,
      original: line.original,
      promotionId: line.details?.promotionId ?? null,
    })),
    packaging:
      packaging.kind === "chosen"
        ? {
            variantId: packaging.option.variantId,
            name: `${t("packaging")}: ${packaging.option.name}`,
            price: toRappen(packaging.option.price),
          }
        : null,
    shipping: { zone: quote.zone, charged: quote.charged },
    country,
    locale,
  };
  const origin = siteOrigin();
  const input: CheckoutInput = {
    ...parts,
    site: origin,
    fingerprint: cartFingerprint(parts),
    returnUrl: `${origin}/api/checkout/return?locale=${locale}&session_id={CHECKOUT_SESSION_ID}`,
    expiresAt: Math.floor(now / 1000) + SESSION_SECONDS,
    labels: {
      shipping: t("shipping"),
      company: t("fieldCompany"),
      vatId: t("fieldVatId"),
      phone: t("fieldPhone"),
    },
  };
  return { view, problems: [], input };
}

export interface OpenSession {
  id: string;
  clientSecret: string;
}

/** A session can still be paid: open, ours, for this very cart, and not about to expire. */
function usable(session: Stripe.Checkout.Session, fingerprint: string, now: number): boolean {
  return (
    session.status === "open" &&
    session.metadata?.cart === fingerprint &&
    session.metadata.site === siteOrigin() &&
    session.client_secret !== null &&
    session.expires_at * 1000 > now + 5 * 60_000
  );
}

/**
 * D-5: the session this browser already opened for this cart, if it can still be paid. A changed
 * cart has another fingerprint, so its old session is never reused.
 */
export async function reusableSession(
  sessionId: string | undefined,
  fingerprint: string,
  sessions: SessionsApi = stripeClient().checkout.sessions,
  now = Date.now(),
): Promise<OpenSession | null> {
  if (!isSessionId(sessionId)) return null;
  try {
    const session = await sessions.retrieve(sessionId);
    return usable(session, fingerprint, now) && session.client_secret
      ? { id: session.id, clientSecret: session.client_secret }
      : null;
  } catch (error) {
    // Not reusable is not an error for the customer, but Stripe failing is worth knowing.
    captureError(error, { feature: "checkout", step: "reuse" });
    return null;
  }
}

/**
 * CA-2: opens the Stripe session with the server's amounts. Constitution IV: if Stripe's total is
 * not ours to the Rappen, nobody pays it.
 */
export async function createCheckoutSession(
  input: CheckoutInput,
  sessions: SessionsApi = stripeClient().checkout.sessions,
): Promise<OpenSession> {
  const session = await sessions.create(sessionParams(input));
  const expected = chargedTotal(input);
  if (session.amount_total !== expected || !session.client_secret) {
    throw new Error(
      `Stripe session ${session.id} totals ${String(session.amount_total)}, expected ${expected}`,
    );
  }
  return { id: session.id, clientSecret: session.client_secret };
}

export async function readCheckoutCookie(): Promise<string | undefined> {
  return (await cookies()).get(CHECKOUT_COOKIE)?.value;
}

/** Only from a Server Action or a route handler. */
export async function writeCheckoutCookie(sessionId: string | null): Promise<void> {
  const jar = await cookies();
  if (sessionId === null) {
    jar.delete({ name: CHECKOUT_COOKIE, path: "/" });
    return;
  }
  jar.set(CHECKOUT_COOKIE, sessionId, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: serverEnv().NEXT_PUBLIC_SITE_URL.startsWith("https:"),
    maxAge: SESSION_SECONDS,
  });
}

export interface CheckoutSummaryLine {
  name: string;
  quantity: number;
  /** Rappen. */
  amount: number;
}

export interface CheckoutSummary {
  outcome: CheckoutOutcome;
  lines: CheckoutSummaryLine[];
  /** Rappen. */
  shipping: number;
  total: number;
  email: string | null;
  locale: string | null;
}

/**
 * CA-7: what a session that came back shows: paid, processing or not finished, with its summary.
 * `null` when the id is not a session of this shop. The email is masked: the URL is not a secret.
 */
export async function checkoutSummary(
  sessionId: unknown,
  sessions: SessionsApi = stripeClient().checkout.sessions,
): Promise<CheckoutSummary | null> {
  if (!isSessionId(sessionId)) return null;
  let session: Stripe.Checkout.Session;
  try {
    session = await sessions.retrieve(sessionId, { expand: ["line_items"] });
  } catch {
    return null;
  }
  // A session of another environment on the same Stripe account is not this shop's.
  if (!session.metadata?.cart || session.metadata.site !== siteOrigin()) return null;
  return {
    outcome: returnOutcome(session),
    lines: (session.line_items?.data ?? []).map((item) => ({
      name: item.description ?? "",
      quantity: item.quantity ?? 1,
      amount: item.amount_total,
    })),
    shipping: session.total_details?.amount_shipping ?? 0,
    total: session.amount_total ?? 0,
    email: maskEmail(session.customer_details?.email),
    locale: session.metadata.locale ?? null,
  };
}
