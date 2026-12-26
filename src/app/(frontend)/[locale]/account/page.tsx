import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import config from "@payload-config";
import { getPayload } from "payload";

import { AccountForm } from "@/components/account/account-form";
import { AddressForm, type AddressTexts } from "@/components/account/address-form";
import {
  DeleteAccountForm,
  LocaleForm,
  RepeatOrderForm,
  type RepeatTexts,
} from "@/components/account/account-tools";
import { AccountLinks } from "@/components/account/account-links";
import { accountFormTexts } from "@/components/account/texts";
import { OrderDetails, STATUS_TEXT } from "@/components/orders/order-details";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { Button } from "@/components/ui/button";
import { pageHref } from "@/components/shell/hrefs";
import { Link } from "@/components/ui/link";
import { ADDRESS_FIELDS, addressLines } from "@/domain/account/address";
import { safeNext } from "@/domain/auth/auth";
import { countryName } from "@/domain/shipping/countries";
import { formatDate, formatPrice } from "@/i18n/formats";
import { isLocale, type Locale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { accountOrders } from "@/lib/account-data";
import { defaultAddressAction, deleteAddressAction } from "@/lib/address-actions";
import { addressesOf } from "@/lib/addresses";
import { cancelNoticeAction, removeWishAction } from "@/lib/account-data-actions";
import { creditOf } from "@/lib/credit";
import { openPaymentsOf } from "@/lib/order-payments";
import { noticesOf } from "@/lib/restock-notices";
import { chooseFromAccount } from "@/lib/reservation-actions";
import { wishlist } from "@/lib/wishlist";
import { signOut } from "@/lib/account-actions";
import { type Customer, currentCustomer } from "@/lib/auth/customer";
import { getLegalLinks } from "@/lib/pages";
import { getSettings } from "@/lib/settings";
import { shippingCountries } from "@/lib/shipping";

// The page depends on the session: rendered on each request, without a streamed boundary, so
// its forms work without JavaScript.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

/** F-007: signed out, the sign-in form; signed in, who you are and how to sign out (CA-9). */
export default async function AccountPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account">) {
  const locale = await localeOf(params);
  await connection();
  const [t, customer, query] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    currentCustomer(),
    searchParams,
  ]);

  if (customer) {
    return (
      <PageShell paths={fixedPaths("/account")}>
        <SimpleMain title={t("title")}>
          {query.verified === "1" && (
            <p role="status" className="border-accent rounded-md border p-3">
              {t("status.verified")}
            </p>
          )}
          <SignedIn locale={locale} customer={customer} />
        </SimpleMain>
      </PageShell>
    );
  }

  const next = safeNext(query.next, "");
  const texts = await accountFormTexts(locale, {
    submit: "signIn",
    pending: "signingIn",
    status: { wrong: "wrong", limited: "limited", unverified: "unverified" },
  });
  return (
    <PageShell paths={fixedPaths("/account")}>
      <SimpleMain title={t("title")}>
        {query.deleted === "1" && (
          <p role="status" className="border-accent rounded-md border p-3">
            {t("deleted")}
          </p>
        )}
        {query.reserve === "1" && (
          // F-060 CA-4, CA-5: sent here by «Reservar», or by «Pagar» with a reservation.
          <p role="status" className="border-accent rounded-md border p-3">
            {t("reserveNeedsAccount")}
          </p>
        )}
        <h2 className="type-heading text-brand">{t("signInTitle")}</h2>
        <AccountForm
          kind="signIn"
          fields={["email", "password"]}
          hidden={{ locale, next }}
          texts={texts}
        />
        <AccountLinks locale={locale} links={["register", "forgot", "resend"]} next={next} />
      </SimpleMain>
    </PageShell>
  );
}

/** F-034: the account of a signed-in customer (CA-1, CA-4, CA-5, CA-7, CA-8, CA-11). */
async function SignedIn({ locale, customer }: { locale: Locale; customer: Customer }) {
  const payload = await getPayload({ config });
  const [
    t,
    o,
    names,
    orders,
    settings,
    wishes,
    notices,
    addresses,
    shipping,
    legal,
    credit,
    toPay,
  ] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    getTranslations({ locale, namespace: "MyOrders" }),
    getTranslations({ locale, namespace: "LocaleSwitcher" }),
    accountOrders(payload, customer),
    getSettings(),
    wishlist(payload, customer.id, locale),
    noticesOf(payload, customer.id, locale),
    addressesOf(payload, customer.id),
    shippingCountries(locale),
    getLegalLinks(locale),
    // F-045 CA-8 (plan D-2): the credit of the account's verified email.
    creditOf(payload, customer.email),
    // F-034 CA-12, F-042 plan D-15: what edits of these orders still ask to pay.
    openPaymentsOf(payload, customer.email, locale),
  ]);
  // F-044 CA-6: the exchanges policy, once its legal page is published (F-053).
  const returns = legal.find((page) => page.legal === "returns");
  // CA-2: the countries the shop sends to, plus any a saved address still has.
  const countries = [
    ...shipping,
    ...[...new Set(addresses.map((address) => address.country))]
      .filter((code) => !shipping.some((country) => country.code === code))
      .map((code) => ({ code, name: countryName(code, locale) })),
  ];
  const addressTexts: AddressTexts = {
    labels: Object.fromEntries(
      ADDRESS_FIELDS.map((field) => [field, t(`addressFields.${field}`)]),
    ) as AddressTexts["labels"],
    chooseCountry: t("addressChooseCountry"),
    makeDefault: t("addressMakeDefault"),
    submit: t("addressSave"),
    pending: t("addressSaving"),
    saved: t("addressSaved"),
    full: t("addressFull"),
    gone: t("addressGone"),
    errorSummary: Object.fromEntries(
      ADDRESS_FIELDS.map((_, index) => [index + 1, t("errorSummary", { count: index + 1 })]),
    ),
    errors: {
      required: t("errors.required"),
      invalid: t("addressInvalid"),
      tooLong: t("errors.tooLong"),
    },
  };
  const repeat: RepeatTexts = {
    submit: t("repeat"),
    pending: t("repeating"),
    all: t("repeatedAll"),
    short: t("repeatedShort", { names: "{names}" }),
    missing: t("repeatedMissing", { names: "{names}" }),
    none: t("repeatedNone"),
    gone: t("gone"),
    viewCart: t("viewCart"),
    cartHref: getPathname({ locale, href: "/cart" }),
  };
  const contactHref = getPathname({ locale, href: "/contact" });
  const tools = (number: string, total: number) => (
    <div className="flex flex-col gap-4">
      <p className="type-body font-semibold">
        {t("orderTotal", { amount: formatPrice(total / 100, locale) })}
      </p>
      <RepeatOrderForm locale={locale} order={number} texts={repeat} />
      <div className="type-body-sm flex flex-col gap-1">
        <p>{t("help")}</p>
        <ul className="flex flex-col gap-1">
          {settings.contactEmail && (
            <li>
              <a
                href={`mailto:${settings.contactEmail}?subject=${encodeURIComponent(t("helpSubject", { number }))}`}
                className="text-accent-ink underline underline-offset-4"
              >
                {t("helpEmail", { number })}
              </a>
            </li>
          )}
          <li>
            <a href={contactHref} className="text-accent-ink underline underline-offset-4">
              {t("helpForm")}
            </a>
          </li>
          {returns && (
            <li>
              <Link href={pageHref(returns.slug)}>{t("helpReturns")}</Link>
            </li>
          )}
        </ul>
      </div>
    </div>
  );
  // F-061 D-8: the two options of a line past its date. Each leads to the page that confirms it.
  const late = (line: (typeof orders)[number]["lines"][number]) => {
    if (!line.reservation) return null;
    const { late: state, lineId } = line.reservation;
    const option = (choice: "wait" | "cancel", action: string) => (
      <Button
        type="submit"
        name="choice"
        value={choice}
        variant="secondary"
        aria-label={o("reservationFor", { action, name: line.name })}
      >
        {action}
      </Button>
    );
    return (
      <form action={chooseFromAccount} className="flex flex-col gap-2" data-late={state}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="line" value={lineId} />
        <p className="font-semibold">
          {o(state === "waiting" ? "reservationWaiting" : "reservationLate")}
        </p>
        <div className="flex flex-wrap gap-2">
          {state === "asking" && option("wait", o("reservationWait"))}
          {option("cancel", o("reservationCancel"))}
        </div>
      </form>
    );
  };
  const [latest, ...older] = orders;

  return (
    <>
      <div className="flex flex-col gap-2">
        {customer.name && <p className="type-body">{t("hello", { name: customer.name })}</p>}
        <p className="type-body">{t("signedInAs", { email: customer.email })}</p>
        <form action={signOut}>
          <input type="hidden" name="locale" value={locale} />
          <Button type="submit" variant="secondary">
            {t("signOut")}
          </Button>
        </form>
      </div>

      <section aria-labelledby="account-orders" className="flex flex-col gap-6">
        <h2 id="account-orders" className="type-heading text-brand">
          {t("ordersTitle")}
        </h2>
        {toPay.length > 0 && (
          <section
            aria-labelledby="account-to-pay"
            className="border-line flex flex-col gap-3 rounded-md border p-4"
            data-open-payments
          >
            <h3 id="account-to-pay" className="type-subtitle text-brand">
              {t("toPayTitle")}
            </h3>
            <ul className="flex flex-col gap-3">
              {toPay.map((payment) => (
                <li key={payment.url} className="type-body flex flex-col gap-2">
                  <span>
                    {t("toPayLine", {
                      number: payment.number,
                      amount: formatPrice(payment.amount / 100, locale),
                      date: formatDate(payment.expiresAt, locale),
                    })}
                  </span>
                  <a
                    href={payment.url}
                    className="text-accent-ink font-semibold underline underline-offset-4"
                  >
                    {t("toPayButton", { number: payment.number })}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!latest && <p className="type-body">{t("noOrders")}</p>}
        {latest && (
          <section aria-labelledby="latest-order" className="flex flex-col gap-6">
            <h3 id="latest-order" className="type-subtitle text-brand">
              {o("orderTitle", { number: latest.number })}
            </h3>
            <OrderDetails order={latest} locale={locale} t={o} headingLevel="h3" late={late}>
              {tools(latest.number, latest.total)}
            </OrderDetails>
          </section>
        )}
        {older.map((order) => (
          <details key={order.number} className="border-line rounded-md border p-4">
            <summary className="type-body cursor-pointer font-semibold">
              {o("orderTitle", { number: order.number })} · {o(STATUS_TEXT[order.status][0])}
            </summary>
            <div className="pt-4">
              <OrderDetails order={order} locale={locale} t={o} headingLevel="h3" late={late}>
                {tools(order.number, order.total)}
              </OrderDetails>
            </div>
          </details>
        ))}
      </section>

      <section aria-labelledby="account-addresses" className="flex flex-col gap-4">
        <h2 id="account-addresses" className="type-heading text-brand">
          {t("addressesTitle")}
        </h2>
        {addresses.length === 0 ? (
          <p className="type-body measure">{t("addressesEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {addresses.map((address) => (
              <li
                key={address.id}
                data-address={address.id}
                className="border-line flex flex-col gap-3 border-b pb-4"
              >
                <address className="type-body flex flex-col not-italic">
                  {address.isDefault && (
                    <span className="type-body-sm font-semibold">{t("addressDefault")}</span>
                  )}
                  {addressLines(address, countryName(address.country, locale)).map(
                    (line, index) => (
                      <span key={index}>{line}</span>
                    ),
                  )}
                </address>
                <div className="flex flex-wrap gap-2">
                  {!address.isDefault && (
                    <form action={defaultAddressAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="id" value={address.id} />
                      <Button
                        type="submit"
                        variant="ghost"
                        aria-label={t("addressMakeDefaultLabel", { name: address.name })}
                      >
                        {t("addressMakeDefault")}
                      </Button>
                    </form>
                  )}
                  <form action={deleteAddressAction}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="id" value={address.id} />
                    <Button
                      type="submit"
                      variant="ghost"
                      aria-label={t("addressDeleteLabel", { name: address.name })}
                    >
                      {t("addressDelete")}
                    </Button>
                  </form>
                </div>
                <details>
                  <summary
                    className="type-body cursor-pointer"
                    aria-label={t("addressEditLabel", { name: address.name })}
                  >
                    {t("addressEdit")}
                  </summary>
                  <div className="pt-4">
                    <AddressForm
                      locale={locale}
                      prefix={`address-${address.id}`}
                      address={address}
                      isDefault={address.isDefault}
                      countries={countries}
                      texts={addressTexts}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        <section aria-labelledby="address-add" className="flex flex-col gap-4">
          <h3 id="address-add" className="type-subtitle text-brand">
            {t("addressAdd")}
          </h3>
          <AddressForm
            locale={locale}
            prefix="address-new"
            countries={countries}
            texts={addressTexts}
          />
        </section>
      </section>

      <section aria-labelledby="account-wishlist" className="flex flex-col gap-4">
        <h2 id="account-wishlist" className="type-heading text-brand">
          {t("wishTitle")}
        </h2>
        {wishes.length === 0 ? (
          <p className="type-body measure">{t("wishEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {wishes.map((wish) => (
              <li
                key={wish.id}
                data-wish={wish.id}
                className="border-line flex flex-wrap items-center justify-between gap-3 border-b pb-3"
              >
                <span className="type-body flex flex-col gap-1">
                  {wish.slug ? (
                    <Link href={{ pathname: "/products/[slug]", params: { slug: wish.slug } }}>
                      {wish.name}
                    </Link>
                  ) : (
                    <span>{wish.name}</span>
                  )}
                  {wish.status !== "available" && (
                    <span className="type-body-sm text-ink-muted">
                      {t(wish.status === "soldOut" ? "wishSoldOut" : "wishUnavailable")}
                    </span>
                  )}
                </span>
                <form action={removeWishAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="product" value={wish.id} />
                  <Button
                    type="submit"
                    variant="ghost"
                    aria-label={t("wishRemove", { name: wish.name })}
                  >
                    {t("wishRemoveShort")}
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      {credit.movements.length > 0 && (
        <section aria-labelledby="account-credit" className="flex flex-col gap-4">
          <h2 id="account-credit" className="type-heading text-brand">
            {t("creditTitle")}
          </h2>
          <p className="type-subtitle" data-credit-balance={credit.balance}>
            {t("creditBalance", { amount: formatPrice(credit.balance / 100, locale) })}
          </p>
          <p className="type-body measure">{t("creditIntro")}</p>
          <h3 className="type-subtitle text-brand">{t("creditHistory")}</h3>
          <ul className="flex flex-col gap-2">
            {credit.movements.map((movement) => (
              <li key={movement.id} className="type-body flex flex-wrap gap-x-3">
                <span>{formatDate(new Date(movement.createdAt), locale, "short")}</span>
                <span>{t(`creditReasons.${movement.reason}`)}</span>
                {movement.orderNumber && (
                  <span>{t("creditOrder", { number: movement.orderNumber })}</span>
                )}
                <span className="font-semibold">
                  {movement.amount > 0 ? "+" : "−"}
                  {formatPrice(Math.abs(movement.amount) / 100, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="account-notices" className="flex flex-col gap-4">
        <h2 id="account-notices" className="type-heading text-brand">
          {t("noticesTitle")}
        </h2>
        {notices.length === 0 ? (
          <p className="type-body measure">{t("noticesEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {notices.map((notice) => {
              const name = notice.variant
                ? `${notice.product} (${notice.variant})`
                : notice.product;
              return (
                <li
                  key={notice.id}
                  data-notice={notice.id}
                  className="border-line flex flex-wrap items-center justify-between gap-3 border-b pb-3"
                >
                  <span className="type-body flex flex-col gap-1">
                    {notice.slug ? (
                      <Link
                        href={{
                          pathname: "/products/[slug]",
                          params: { slug: notice.slug },
                          query: { v: notice.sku },
                        }}
                      >
                        {name}
                      </Link>
                    ) : (
                      <span>{name}</span>
                    )}
                    <span className="type-body-sm text-ink-muted">
                      {notice.notifiedAt
                        ? t("noticeSent", {
                            date: formatDate(new Date(notice.notifiedAt), locale),
                          })
                        : t("noticePending")}
                    </span>
                  </span>
                  {!notice.notifiedAt && (
                    <form action={cancelNoticeAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="notice" value={notice.id} />
                      <Button
                        type="submit"
                        variant="ghost"
                        aria-label={t("noticeCancelLabel", { name })}
                      >
                        {t("noticeCancelShort")}
                      </Button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="account-language" className="flex flex-col gap-3">
        <h2 id="account-language" className="type-heading text-brand">
          {t("languageTitle")}
        </h2>
        <p className="type-body measure">{t("languageIntro")}</p>
        <LocaleForm
          locale={locale}
          current={customer.locale && isLocale(customer.locale) ? customer.locale : locale}
          texts={{
            label: t("languageLabel"),
            submit: t("languageSave"),
            saved: t("languageSaved"),
            invalid: t("invalid"),
            names: Object.fromEntries(locales.map((value) => [value, names(value)])),
          }}
        />
      </section>

      <section aria-labelledby="account-data" className="flex flex-col gap-3">
        <h2 id="account-data" className="type-heading text-brand">
          {t("dataTitle")}
        </h2>
        <p className="type-body measure">{t("exportIntro")}</p>
        <p>
          <a
            href="/api/account/export"
            download
            className="type-body text-accent-ink underline underline-offset-4"
          >
            {t("exportLink")}
          </a>
        </p>
        <h3 className="type-subtitle text-brand">{t("deleteTitle")}</h3>
        <p className="type-body measure">{t("deleteIntro")}</p>
        {credit.balance > 0 && (
          <p className="type-body measure font-semibold" data-delete-credit>
            {t("deleteCredit", { amount: formatPrice(credit.balance / 100, locale) })}
          </p>
        )}
        <DeleteAccountForm
          locale={locale}
          texts={{
            label: t("deleteLabel"),
            submit: t("deleteButton"),
            pending: t("deleting"),
            invalid: t("deleteInvalid"),
          }}
        />
      </section>
    </>
  );
}
