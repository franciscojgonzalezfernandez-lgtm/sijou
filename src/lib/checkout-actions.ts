"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { CHECKOUT_SESSION_LIMIT } from "@/domain/auth/auth";
import { clientIp } from "@/domain/contact/spam";
import { resolvePackaging } from "@/domain/packaging/packaging";
import { setCountry, setPackaging, type Cart } from "@/domain/cart/cart";
import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { attemptKey, recordFailure, tooManyFailures } from "@/lib/auth/attempts";
import { captureError } from "@/lib/observability";

import { writeCart, type CartView } from "./cart";
import {
  abandonSession,
  createCheckoutSession,
  prepareCheckout,
  readCheckoutCookie,
  reusableSession,
  writeCheckoutCookie,
} from "./checkout";
import { paymentsEnabled } from "./stripe";

/** F-070 CA-2: new checkout sessions are counted per IP, kept as a keyed hash (F-007 D-7). */
async function checkoutKey(): Promise<string> {
  const request = await headers();
  const ip = clientIp(request.get("x-forwarded-for"), request.get("x-real-ip"));
  return attemptKey("ip", `checkout:${ip}`);
}

/** D-4 of F-030: the cart with the corrections its page shows (what `acknowledgeCart` saves). */
function corrected(view: CartView): Cart {
  let fixed = view.corrected;
  if (view.shipping.choice.kind === "removed") fixed = setCountry(fixed, null);
  if (
    resolvePackaging(view.packaging.options, fixed.packaging).kind === "removed" ||
    view.packaging.choice.kind === "removed"
  ) {
    fixed = setPackaging(fixed, null);
  }
  return fixed;
}

/**
 * «Pagar» (F-032 CA-1, CA-2). Reads the whole cart again on the server. If it is not what the
 * customer saw, goes back to the cart, which shows what changed line by line. From that page
 * (`seen`), paying accepts the new prices and quantities, so the customer is never sent back
 * twice for the same change, with or without JavaScript. Otherwise opens (or reuses, D-5) the Stripe session and
 * goes to the payment page.
 */
export async function startCheckout(formData: FormData): Promise<void> {
  const raw = formData.get("locale");
  const locale = typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
  const cartPath = getPathname({ locale, href: "/cart" });
  if (!paymentsEnabled()) redirect(cartPath);

  const opened = await readCheckoutCookie();
  // F-045 CA-4: the box is only there for a signed-in customer with credit, ticked by default.
  const credit = { wanted: formData.get("credit") === "1", openSession: opened ?? null };
  let { view, problems, input } = await prepareCheckout(locale, Date.now(), credit);
  if (!input && formData.get("seen") === "1" && !problems.includes("empty")) {
    await writeCart(corrected(view));
    // Only prices and quantities are accepted for the customer. A country or a packaging that
    // is no longer offered has to be chosen again, on the cart.
    if (problems.every((problem) => problem === "lines" || problem === "account")) {
      ({ view, problems, input } = await prepareCheckout(locale, Date.now(), credit));
    }
  }
  // F-060 CA-5: the cart is right, but a reservation needs an account. Then, back to the cart.
  if (!input && problems.length === 1 && problems[0] === "account") {
    const account = getPathname({ locale, href: "/account" });
    redirect(`${account}?reserve=1&next=${encodeURIComponent(cartPath)}`);
  }
  if (!input) {
    redirect(problems.includes("empty") ? cartPath : `${cartPath}?changed=1`);
  }

  let sessionId: string | null = null;
  try {
    const reused = await reusableSession(
      opened,
      input.fingerprint,
      undefined,
      undefined,
      input.credit?.amount ?? 0,
    );
    if (reused) {
      sessionId = reused.id;
    } else {
      // F-070 CA-2: past the limit, the customer sees the same «try again in a few minutes».
      const now = new Date();
      const key = await checkoutKey();
      if (!(await tooManyFailures([key], now, CHECKOUT_SESSION_LIMIT))) {
        sessionId = (await createCheckoutSession(input)).id;
        await recordFailure([key], now);
      }
    }
    // F-045 D-8: the session this browser leaves gives back the credit it held.
    if (sessionId) await abandonSession(opened, sessionId);
  } catch (error) {
    captureError(error, { feature: "checkout" });
    sessionId = null;
  }
  if (!sessionId) redirect(`${cartPath}?payment=unavailable`);
  await writeCheckoutCookie(sessionId);
  redirect(getPathname({ locale, href: "/checkout" }));
}
