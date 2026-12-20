"use server";

import config from "@payload-config";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getPayload } from "payload";

import { confirmsDeletion } from "@/domain/account/account";
import { safeNext } from "@/domain/auth/auth";
import { EMPTY_CART } from "@/domain/cart/cart";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { deleteAccount, repeatOrder, saveAccountLocale } from "@/lib/account-data";
import { currentCustomer, SESSION_COOKIES } from "@/lib/auth/customer";
import { setAccountHint } from "@/lib/auth/hint";
import { cancelNotice, toggleNotice } from "@/lib/restock-notices";
import { removeWish, toggleWish } from "@/lib/wishlist";
import { readCart, writeCart } from "@/lib/cart";

/** F-034: the answers of the account's forms (CA-4, CA-5, CA-8). */
export type AccountToolState =
  | { status: "idle" | "saved" | "gone" | "invalid" }
  | { status: "wish"; saved: boolean }
  | { status: "notice"; open: boolean }
  | { status: "repeated"; added: string[]; short: string[]; missing: string[] };

const localeOf = (form: FormData): Locale => {
  const raw = form.get("locale");
  return typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
};

/** Plan D-8: without a session, back to the sign-in form. */
async function customerOrSignIn(locale: Locale) {
  const customer = await currentCustomer();
  if (!customer) redirect(getPathname({ locale, href: "/account" }));
  return customer;
}

/** CA-4, plan D-4: the order's lines that can still be bought, back in the cart. */
export async function repeatOrderAction(
  _: AccountToolState,
  form: FormData,
): Promise<AccountToolState> {
  const locale = localeOf(form);
  const customer = await customerOrSignIn(locale);
  const number = form.get("order");
  if (typeof number !== "string") return { status: "gone" };
  const payload = await getPayload({ config });
  const result = await repeatOrder(payload, customer, number, await readCart(), locale);
  if (!result) return { status: "gone" };
  await writeCart(result.cart);
  return { status: "repeated", added: result.added, short: result.short, missing: result.missing };
}

/** CA-5, plan D-5: the language of the account's emails. */
export async function saveLocaleAction(
  _: AccountToolState,
  form: FormData,
): Promise<AccountToolState> {
  const customer = await customerOrSignIn(localeOf(form));
  const preferred = form.get("preferred");
  if (typeof preferred !== "string" || !isLocale(preferred)) return { status: "invalid" };
  await saveAccountLocale(await getPayload({ config }), customer, preferred);
  return { status: "saved" };
}

/** CA-8, plan D-7: deletes the account once its email is typed again. */
export async function deleteAccountAction(
  _: AccountToolState,
  form: FormData,
): Promise<AccountToolState> {
  const locale = localeOf(form);
  const customer = await customerOrSignIn(locale);
  if (!confirmsDeletion(form.get("confirm"), customer.email)) return { status: "invalid" };
  await deleteAccount(await getPayload({ config }), customer);
  const jar = await cookies();
  for (const name of SESSION_COOKIES) jar.delete({ name, path: "/" });
  await writeCart(EMPTY_CART);
  await setAccountHint(false);
  redirect(`${getPathname({ locale, href: "/account" })}?deleted=1`);
}

/**
 * CA-3: saves a product to the wishlist, or removes it. Without a session, the sign-in form, back
 * to the page afterwards (`back` is checked like any `next`).
 */
export async function toggleWishAction(
  _: AccountToolState,
  form: FormData,
): Promise<AccountToolState> {
  const locale = localeOf(form);
  const customer = await currentCustomer();
  if (!customer) {
    const back = safeNext(form.get("back"), "");
    const account = getPathname({ locale, href: "/account" });
    redirect(back ? `${account}?next=${encodeURIComponent(back)}` : account);
  }
  const product = Number(form.get("product"));
  if (!Number.isSafeInteger(product) || product <= 0) return { status: "invalid" };
  const saved = await toggleWish(await getPayload({ config }), customer.id, product);
  return { status: "wish", saved };
}

/** CA-3: «Quitar» in the account's list; the page comes back without the product. */
export async function removeWishAction(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const customer = await customerOrSignIn(locale);
  const product = Number(form.get("product"));
  if (Number.isSafeInteger(product) && product > 0) {
    await removeWish(await getPayload({ config }), customer.id, product);
  }
  // The account page renders again without the product (no redirect: a hash-only one is ignored).
  refresh();
}

/**
 * F-063 CA-1…CA-3: «Avísame cuando vuelva» on a sold-out variant, or cancels it. Without a
 * session, the sign-in form and back to the product page.
 */
export async function toggleNoticeAction(
  _: AccountToolState,
  form: FormData,
): Promise<AccountToolState> {
  const locale = localeOf(form);
  const customer = await currentCustomer();
  if (!customer) {
    const back = safeNext(form.get("back"), "");
    const account = getPathname({ locale, href: "/account" });
    redirect(back ? `${account}?next=${encodeURIComponent(back)}` : account);
  }
  const variant = Number(form.get("variant"));
  if (!Number.isSafeInteger(variant) || variant <= 0) return { status: "invalid" };
  const open = await toggleNotice(await getPayload({ config }), customer.id, variant);
  return { status: "notice", open };
}

/** F-063 CA-6: «Cancelar» in the account's list of notices. */
export async function cancelNoticeAction(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const customer = await customerOrSignIn(locale);
  const id = Number(form.get("notice"));
  if (Number.isSafeInteger(id) && id > 0) {
    await cancelNotice(await getPayload({ config }), customer.id, id);
  }
  refresh();
}
