"use server";

import config from "@payload-config";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getPayload } from "payload";

import { RESERVATION_ATTEMPT_LIMIT } from "@/domain/auth/auth";
import { clientIp } from "@/domain/contact/spam";
import { type Choice, isChoice, reservationUrl } from "@/domain/orders/reservation-choices";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { attemptKey, recordFailure, tooManyFailures } from "@/lib/auth/attempts";
import { currentCustomer } from "@/lib/auth/customer";
import { choiceOfLine, chooseReservation } from "@/lib/reservation-choices";

/** F-061: plain forms, without JavaScript of their own; each one ends in a redirect. */

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};
const localeOf = (form: FormData): Locale => {
  const raw = text(form, "locale");
  return isLocale(raw) ? raw : defaultLocale;
};
const choiceIn = (form: FormData): Choice | null => {
  const raw = text(form, "choice");
  return isChoice(raw) ? raw : null;
};

/** CA-3: the confirm button of the link's page, the only thing that chooses. */
export async function confirmChoice(form: FormData): Promise<void> {
  const page = reservationUrl("", localeOf(form), text(form, "token"));
  const choice = choiceIn(form);
  if (!choice) redirect(`${page}?result=choose`);
  const request = await headers();
  const ip = clientIp(request.get("x-forwarded-for"), request.get("x-real-ip"));
  const key = attemptKey("ip", `reservation:${ip}`);
  const now = new Date();
  if (await tooManyFailures([key], now, RESERVATION_ATTEMPT_LIMIT)) {
    redirect(`${page}?result=limited`);
  }
  await recordFailure([key], now);
  const customer = await currentCustomer();
  const result = await chooseReservation(
    await getPayload({ config }),
    text(form, "token"),
    choice,
    { email: customer?.email ?? null, now },
  );
  // Done or closed, the page itself says how the reservation is now.
  redirect(result === "failed" ? `${page}?result=failed&choice=${choice}` : page);
}

/** D-8: an option of the account, on a line of the session's own orders: to the page above. */
export async function chooseFromAccount(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const account = getPathname({ locale, href: "/account" });
  const customer = await currentCustomer();
  if (!customer) redirect(account);
  const token = await choiceOfLine(
    await getPayload({ config }),
    customer.email,
    text(form, "line"),
  );
  redirect(token ? reservationUrl("", locale, token, choiceIn(form)) : account);
}
