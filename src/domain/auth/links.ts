import type { Locale } from "@/i18n/locales";
import { routing } from "@/i18n/routing";

/** The account pages an email links to. */
export type LinkPage = "/account/verify" | "/account/reset";

/** F-007 D-4: the absolute link of an account email, in the person's language. */
export function accountLink(origin: string, locale: Locale, page: LinkPage, token: string): string {
  const path = routing.pathnames[page][locale];
  return `${origin.replace(/\/$/, "")}/${locale}${path}?token=${encodeURIComponent(token)}`;
}
