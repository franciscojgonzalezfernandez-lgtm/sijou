import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import config from "@payload-config";
import { getPayload } from "payload";

import { AccountForm } from "@/components/account/account-form";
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
import { safeNext } from "@/domain/auth/auth";
import { formatDate, formatPrice } from "@/i18n/formats";
import { isLocale, type Locale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { accountOrders } from "@/lib/account-data";
import { cancelNoticeAction, removeWishAction } from "@/lib/account-data-actions";
import { noticesOf } from "@/lib/restock-notices";
import { wishlist } from "@/lib/wishlist";
import { signOut } from "@/lib/account-actions";
import { type Customer, currentCustomer } from "@/lib/auth/customer";
import { getLegalLinks } from "@/lib/pages";
import { getSettings } from "@/lib/settings";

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
        <h2 className="type-heading text-brand">{t("signInTitle")}</h2>
        <AccountForm
          kind="signIn"
          fields={["email", "password"]}
          hidden={{ locale, next: safeNext(query.next, "") }}
          texts={texts}
        />
        <AccountLinks locale={locale} links={["register", "forgot", "resend"]} />
      </SimpleMain>
    </PageShell>
  );
}

/** F-034: the account of a signed-in customer (CA-1, CA-4, CA-5, CA-7, CA-8, CA-11). */
async function SignedIn({ locale, customer }: { locale: Locale; customer: Customer }) {
  const payload = await getPayload({ config });
  const [t, o, names, orders, settings, wishes, notices, legal] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    getTranslations({ locale, namespace: "MyOrders" }),
    getTranslations({ locale, namespace: "LocaleSwitcher" }),
    accountOrders(payload, customer),
    getSettings(),
    wishlist(payload, customer.id, locale),
    noticesOf(payload, customer.id, locale),
    getLegalLinks(locale),
  ]);
  // F-044 CA-6: the exchanges policy, once its legal page is published (F-053).
  const returns = legal.find((page) => page.legal === "returns");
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
        {!latest && <p className="type-body">{t("noOrders")}</p>}
        {latest && (
          <section aria-labelledby="latest-order" className="flex flex-col gap-6">
            <h3 id="latest-order" className="type-subtitle text-brand">
              {o("orderTitle", { number: latest.number })}
            </h3>
            <OrderDetails order={latest} locale={locale} t={o} headingLevel="h3">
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
              <OrderDetails order={order} locale={locale} t={o} headingLevel="h3">
                {tools(order.number, order.total)}
              </OrderDetails>
            </div>
          </details>
        ))}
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
