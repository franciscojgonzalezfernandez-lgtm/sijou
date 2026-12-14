"use server";

import { redirect } from "next/navigation";

import { resolvePackaging } from "@/domain/packaging/packaging";
import { setCountry, setPackaging } from "@/domain/cart/cart";
import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { captureError } from "@/lib/observability";

import { writeCart } from "./cart";
import {
  createCheckoutSession,
  prepareCheckout,
  readCheckoutCookie,
  reusableSession,
  writeCheckoutCookie,
} from "./checkout";
import { paymentsEnabled } from "./stripe";

/**
 * «Pagar» (F-032 CA-1, CA-2). Reads the whole cart again on the server. If it is not what the
 * customer saw, saves the corrected cart and goes back to it with a notice. Otherwise opens (or
 * reuses, D-5) the Stripe session and goes to the payment page. Works without JavaScript.
 */
export async function startCheckout(formData: FormData): Promise<void> {
  const raw = formData.get("locale");
  const locale = typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
  const cartPath = getPathname({ locale, href: "/cart" });
  if (!paymentsEnabled()) redirect(cartPath);

  const { view, problems, input } = await prepareCheckout(locale);
  if (!input) {
    // D-4 of F-030: the corrections the customer is about to see are saved now.
    let fixed = view.corrected;
    if (view.shipping.choice.kind === "removed") fixed = setCountry(fixed, null);
    if (
      resolvePackaging(view.packaging.options, fixed.packaging).kind === "removed" ||
      view.packaging.choice.kind === "removed"
    ) {
      fixed = setPackaging(fixed, null);
    }
    await writeCart(fixed);
    redirect(problems.includes("empty") ? cartPath : `${cartPath}?changed=1`);
  }

  let sessionId: string;
  try {
    const open =
      (await reusableSession(await readCheckoutCookie(), input.fingerprint)) ??
      (await createCheckoutSession(input));
    sessionId = open.id;
  } catch (error) {
    captureError(error, { feature: "checkout" });
    redirect(`${cartPath}?payment=unavailable`);
  }
  await writeCheckoutCookie(sessionId);
  redirect(getPathname({ locale, href: "/checkout" }));
}
