import "server-only";

import { createHash } from "node:crypto";

import config from "@payload-config";
import { cookies } from "next/headers";
import { sql } from "@payloadcms/db-postgres";
import { getPayload } from "payload";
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
  orderTotal,
  returnOutcome,
  SESSION_SECONDS,
  sessionParams,
} from "@/domain/checkout/checkout";
import { expiryTimestamp } from "@/domain/stock/lots";
import { formatDate } from "@/i18n/formats";
import { applyCredit } from "@/domain/credit/credit";
import { toRappen } from "@/domain/products/price";
import { serverEnv } from "@/env";
import { captureError } from "@/lib/observability";
import type { Locale } from "@/i18n/locales";

import { currentCustomer } from "./auth/customer";
import { type CartView, cartView } from "./cart";
import { availableCredit, holdCredit, releaseHold } from "./credit";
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

/**
 * F-070: a Stripe idempotency key built from database ids, scoped to this site. Environments that
 * share a Stripe account and mode (previews, staging) repeat ids, and Stripe would refuse the
 * second one's request as a reuse of the key with other parameters.
 */
export const siteKey = (key: string): string =>
  `${createHash("sha256").update(siteOrigin()).digest("hex").slice(0, 12)}-${key}`;

export interface PreparedCheckout {
  view: CartView;
  /** CA-1: why the cart cannot be paid as the customer saw it. Empty = pay. */
  problems: CheckoutProblem[];
  /** What the Stripe session will hold; `null` while there are problems. */
  input: CheckoutInput | null;
}

/** F-045 CA-4: whether the customer wants the credit, and the session already open, if any. */
export interface CreditChoice {
  wanted: boolean;
  /** The browser's open session: the credit it holds is still this customer's to use. */
  openSession: string | null;
}

/**
 * CA-1: the cart read again in full and without cache (prices, promotions, stock, country,
 * packaging, shipping rules) just before paying. With `credit`, the signed-in customer's store
 * credit is applied (F-045 CA-4).
 */
export async function prepareCheckout(
  locale: Locale,
  now = Date.now(),
  credit: CreditChoice | null = null,
): Promise<PreparedCheckout> {
  const [view, t] = await Promise.all([
    cartView(locale, { fresh: true }),
    getTranslations({ locale, namespace: "Checkout" }),
  ]);
  const { quote, choice, country } = view.shipping;
  // F-060 CA-5, D-3: only a cart with reservations needs to know who is paying.
  const reserving = view.lines.some((line) => line.reserve);
  const customer = reserving ? await currentCustomer() : null;
  const problems = checkoutProblems({
    lines: view.lines,
    country: choice.kind,
    quoted: quote?.kind === "quote" && country !== null,
    packaging: view.packaging.choice.kind,
    signedIn: customer !== null,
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
      // F-014 D-12: Stripe's line says it is an offer, and until when it keeps.
      detail:
        [
          line.details?.variant,
          line.offerDetails &&
            t("offerLine", {
              date: formatDate(new Date(expiryTimestamp(line.offerDetails.expiresAt)), locale),
            }),
          line.reservedUntil &&
            t("reserveLine", {
              date: formatDate(new Date(expiryTimestamp(line.reservedUntil)), locale),
            }),
        ]
          .filter(Boolean)
          .join(" · ") || null,
      quantity: line.quantity,
      price: line.price,
      original: line.original,
      // F-014 D-11: the offer is the discount, never on top of a promotion.
      promotionId: line.offer ? null : (line.details?.promotionId ?? null),
      ...(line.offer ? { offer: true } : {}),
      // F-060 CA-13: the date the customer sees now is the one the order keeps.
      ...(line.reservedUntil
        ? { reservedUntil: line.reservedUntil, variant: line.details?.variant ?? null }
        : {}),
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
    ...(customer ? { customerEmail: customer.email.trim().toLowerCase() } : {}),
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
      credit: t("credit"),
    },
    credit: credit ? await creditFor(orderTotal(parts), credit, now) : null,
  };
  return { view, problems: [], input };
}

/** F-045 CA-4: the credit the cart offers to use: 0 for a guest or a customer without credit. */
export async function cartCredit(): Promise<number> {
  const customer = await currentCustomer();
  if (!customer) return 0;
  const opened = await readCheckoutCookie();
  return availableCredit(
    await getPayload({ config }),
    customer.email,
    isSessionId(opened) ? opened : null,
  );
}

/** F-045 CA-4: the credit a signed-in customer uses on this purchase; null for a guest. */
async function creditFor(total: number, choice: CreditChoice, now: number) {
  if (!choice.wanted) return null;
  const customer = await currentCustomer();
  if (!customer) return null;
  const payload = await getPayload({ config });
  const available = await availableCredit(
    payload,
    customer.email,
    isSessionId(choice.openSession) ? choice.openSession : null,
    new Date(now),
  );
  const { credit } = applyCredit(total, available, true);
  return credit > 0 ? { email: customer.email.trim().toLowerCase(), amount: credit } : null;
}

export interface OpenSession {
  id: string;
  clientSecret: string;
  /** F-045: Rappen of store credit the session takes off. */
  credit?: number;
}

/** A session can still be paid: open, ours, for this very cart, and not about to expire. */
function usable(
  session: Stripe.Checkout.Session,
  fingerprint: string,
  now: number,
  credit: number | undefined,
): boolean {
  return (
    session.status === "open" &&
    // F-045: «Pagar» asks for the credit it would apply now; the payment page takes what it has.
    (credit === undefined || Number(session.metadata?.credit ?? 0) === credit) &&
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
  credit?: number,
): Promise<OpenSession | null> {
  if (!isSessionId(sessionId)) return null;
  try {
    const session = await sessions.retrieve(sessionId);
    return usable(session, fingerprint, now, credit) && session.client_secret
      ? {
          id: session.id,
          clientSecret: session.client_secret,
          credit: Number(session.metadata?.credit ?? 0),
        }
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
  credit: CreditStripe = liveCreditStripe(),
): Promise<OpenSession> {
  const coupon = input.credit ? await creditCoupon(input, credit) : undefined;
  const params = sessionParams(
    input.credit && coupon ? { ...input, credit: { ...input.credit, coupon } } : input,
  );
  const session = await sessions.create(params);
  const expected = chargedTotal(input);
  if (session.amount_total !== expected || !session.client_secret) {
    throw new Error(
      `Stripe session ${session.id} totals ${String(session.amount_total)}, expected ${expected}`,
    );
  }
  if (input.credit) {
    // D-8: the credit is held while the session can be paid; spent meanwhile, nobody pays it.
    const held = await holdCredit(await getPayload({ config }), {
      sessionId: session.id,
      email: input.credit.email,
      amount: input.credit.amount,
      expiresAt: new Date((input.expiresAt + HOLD_MARGIN_SECONDS) * 1000),
    });
    if (!held) {
      await credit.expireSession(session.id);
      throw new Error(`Credit of session ${session.id} is no longer available`);
    }
  }
  return { id: session.id, clientSecret: session.client_secret };
}

/** D-8: the hold outlives its session by an hour, for a webhook that arrives late. */
const HOLD_MARGIN_SECONDS = 60 * 60;

/** F-045: the parts of Stripe the credit needs; tests pass an in-memory one. */
export interface CreditStripe {
  createCoupon(params: Stripe.CouponCreateParams, idempotencyKey: string): Promise<{ id: string }>;
  expireSession(id: string): Promise<unknown>;
}

export function liveCreditStripe(): CreditStripe {
  return {
    createCoupon: (params, idempotencyKey) =>
      stripeClient().coupons.create(params, { idempotencyKey }),
    expireSession: (id) => stripeClient().checkout.sessions.expire(id),
  };
}

/**
 * CA-4, D-7: a one-use coupon of exactly the credit, named «Saldo a favor» in the customer's
 * language, which Stripe shows as a discount line. It cannot be used after its session.
 */
async function creditCoupon(input: CheckoutInput, stripe: CreditStripe): Promise<string> {
  const credit = input.credit!;
  const coupon = await stripe.createCoupon(
    {
      amount_off: credit.amount,
      currency: "chf",
      duration: "once",
      max_redemptions: 1,
      redeem_by: input.expiresAt + HOLD_MARGIN_SECONDS,
      name: (input.labels.credit ?? "Store credit").slice(0, 40),
      metadata: { site: input.site, cart: input.fingerprint },
    },
    `credit-${input.fingerprint}-${credit.amount}-${input.expiresAt}`,
  );
  return coupon.id;
}

/**
 * D-8: a session the browser leaves for another gives its credit back once Stripe says it can
 * no longer be paid. If Stripe cannot expire it (it was paid meanwhile), the hold stays.
 */
export async function abandonSession(
  sessionId: string | undefined,
  keep: string,
  credit: CreditStripe = liveCreditStripe(),
): Promise<void> {
  if (!isSessionId(sessionId) || sessionId === keep) return;
  const payload = await getPayload({ config });
  const { rows } = await payload.db.drizzle.execute(
    sql`SELECT 1 FROM credit_holds WHERE session_id = ${sessionId}`,
  );
  if (rows.length === 0) return;
  try {
    await credit.expireSession(sessionId);
    await releaseHold(payload.db.drizzle, sessionId);
  } catch (error) {
    captureError(error, { feature: "checkout", step: "abandon" });
  }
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
  /** F-045: store credit taken off; `total` is what Stripe charged. */
  credit: number;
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
    session = await sessions.retrieve(sessionId, { expand: ["line_items.data.price.product"] });
  } catch {
    return null;
  }
  // A session of another environment on the same Stripe account is not this shop's.
  if (!session.metadata?.cart || session.metadata.site !== siteOrigin()) return null;
  // F-045 D-9: with credit the shipping is a line, and the lines show their price before it.
  const items = session.line_items?.data ?? [];
  const isShipping = (item: Stripe.LineItem) => {
    const product = item.price?.product;
    return (
      typeof product === "object" && "metadata" in product && product.metadata.kind === "shipping"
    );
  };
  return {
    outcome: returnOutcome(session),
    lines: items
      .filter((item) => !isShipping(item))
      .map((item) => ({
        name: item.description ?? "",
        quantity: item.quantity ?? 1,
        amount: item.amount_subtotal,
      })),
    shipping:
      (session.total_details?.amount_shipping ?? 0) +
      items.filter(isShipping).reduce((sum, item) => sum + item.amount_subtotal, 0),
    credit: session.total_details?.amount_discount ?? 0,
    total: session.amount_total ?? 0,
    email: maskEmail(session.customer_details?.email),
    locale: session.metadata.locale ?? null,
  };
}
