import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";

import { EMPTY_CART } from "@/domain/cart/cart";
import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { currentCustomer, saveAccountCart, SESSION_COOKIES } from "@/lib/auth/customer";
import { CART_COOKIE } from "@/lib/cart";
import { CART_COUNT_COOKIE } from "@/lib/cart-count";
import { CHECKOUT_COOKIE, checkoutSummary } from "@/lib/checkout";
import { paymentsMode } from "@/lib/stripe";

/**
 * F-032 CA-7, CA-8: where Stripe sends the customer back. The session is checked on the server:
 * paid (or on its way) empties this browser's cart (F-033 CA-9) and shows the confirmation;
 * anything else goes back to the cart, untouched.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const rawLocale = params.get("locale");
  const locale = isLocale(rawLocale) ? rawLocale : defaultLocale;
  const sessionId = params.get("session_id");
  const to = (path: string) => NextResponse.redirect(new URL(path, request.nextUrl.origin), 303);
  const cart = getPathname({ locale, href: "/cart" });
  if (paymentsMode() === "off") return to(cart);

  const summary = await checkoutSummary(sessionId);
  if (!summary || summary.outcome === "open" || summary.outcome === "expired") return to(cart);

  const jar = await cookies();
  // Only the browser that opened the session loses its cart: a pasted link clears nothing.
  if (jar.get(CHECKOUT_COOKIE)?.value === sessionId) {
    jar.delete({ name: CART_COOKIE, path: "/" });
    jar.delete({ name: CART_COUNT_COOKIE, path: "/" });
    jar.delete({ name: CHECKOUT_COOKIE, path: "/" });
    // F-007 D-9: the account's copy too, or the next sign-in would bring back what was paid.
    if (SESSION_COOKIES.some((name) => jar.get(name))) {
      const customer = await currentCustomer();
      if (customer) await saveAccountCart(customer.id, EMPTY_CART);
    }
  }
  const confirmation = getPathname({ locale, href: "/checkout/confirmation" });
  return to(`${confirmation}?session_id=${encodeURIComponent(sessionId ?? "")}`);
}
