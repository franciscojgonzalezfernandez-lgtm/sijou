"use server";

import config from "@payload-config";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getPayload } from "payload";

import { type AddressError, type AddressField, checkAddress } from "@/domain/account/address";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { deleteAddress, makeDefaultAddress, saveAddress } from "@/lib/addresses";
import { currentCustomer } from "@/lib/auth/customer";

/** F-034 CA-2: the answers of the address forms. */
export type AddressState =
  | { status: "idle" | "saved" | "full" | "gone" }
  | { status: "invalid"; errors: Partial<Record<AddressField, AddressError>> };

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

const idOf = (form: FormData): number | null => {
  const id = Number(form.get("id"));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

/** CA-2: adds an address, or changes one of the account's (`id`). */
export async function saveAddressAction(_: AddressState, form: FormData): Promise<AddressState> {
  const customer = await customerOrSignIn(localeOf(form));
  const check = checkAddress((field) => form.get(field));
  if (!check.ok) return { status: "invalid", errors: check.errors };
  const id = form.has("id") ? idOf(form) : null;
  if (form.has("id") && id === null) return { status: "gone" };
  const result = await saveAddress(await getPayload({ config }), customer.id, check.value, {
    id,
    makeDefault: form.get("default") === "on",
  });
  if (result === "saved") refresh();
  return { status: result };
}

/** CA-2: «Usar como predeterminada». */
export async function defaultAddressAction(form: FormData): Promise<void> {
  const customer = await customerOrSignIn(localeOf(form));
  const id = idOf(form);
  if (id !== null) await makeDefaultAddress(await getPayload({ config }), customer.id, id);
  refresh();
}

/** CA-2: «Borrar». */
export async function deleteAddressAction(form: FormData): Promise<void> {
  const customer = await customerOrSignIn(localeOf(form));
  const id = idOf(form);
  if (id !== null) await deleteAddress(await getPayload({ config }), customer.id, id);
  refresh();
}
