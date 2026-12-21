import config from "@payload-config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { StripeCheckout } from "@/components/checkout/stripe-checkout";
import { CheckoutLegalNotice } from "@/components/pages/legal";
import { PageShell } from "@/components/shell/page-shell";
import { Link } from "@/components/ui/link";
import { payUrl } from "@/domain/orders/lifecycle-emails";
import type { LocalizedPaths } from "@/i18n/alternates";
import { formatDate, formatPrice } from "@/i18n/formats";
import { locales } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";
import { captureError } from "@/lib/observability";
import { openPaymentSession, readPayment } from "@/lib/order-payments";
import { paymentsEnabled, paymentsMode, publishableKey } from "@/lib/stripe";

/**
 * F-042 CA-4, plan D-12: pays the difference of an edited order, from the link of its email or
 * from «Mis pedidos». No account needed. Rendered on each visit, kept out of search engines and
 * never sent on as a referrer.
 */
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pay/[token]">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Pay" });
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function PayPage({
  params,
  searchParams,
}: PageProps<"/[locale]/pay/[token]">) {
  const locale = await localeOf(params);
  const { token } = await params;
  const done = (await searchParams).done === "1";
  await connection();
  const payload = await getPayload({ config });
  const payment = await readPayment(payload, token);
  if (!payment) notFound();

  const [t, checkout] = await Promise.all([
    getTranslations({ locale, namespace: "Pay" }),
    getTranslations({ locale, namespace: "Checkout" }),
  ]);
  let session: { clientSecret: string } | null = null;
  let unavailable = false;
  // Back from Stripe, or paid in another tab and the webhook is on its way.
  let processing = done;
  if (payment.view === "payable" && !done) {
    if (!paymentsEnabled()) {
      unavailable = true;
    } else {
      try {
        const opened = await openPaymentSession(payload, token, locale, {
          line: t("title", { number: payment.number }),
        });
        if (opened === "processing") processing = true;
        else session = opened;
      } catch (error) {
        captureError(error, { feature: "order-payment" });
      }
      unavailable = session === null && !processing;
    }
  }
  const paths = Object.fromEntries(
    locales.map((other) => [other, payUrl("", other, token)]),
  ) as LocalizedPaths;
  const amount = formatPrice(payment.amount / 100, locale);

  return (
    <PageShell paths={paths}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 py-10"
      >
        <div className="flex flex-col gap-3">
          <h1 className="type-title text-brand">{t("title", { number: payment.number })}</h1>
          {payment.view === "payable" && (
            <>
              <p className="type-body measure" data-pay-amount>
                {t("intro", { amount })}
              </p>
              {payment.creditUsed > 0 && (
                <p className="type-body measure">
                  {t("creditUsed", { amount: formatPrice(payment.creditUsed / 100, locale) })}
                </p>
              )}
              <p className="type-body measure">
                {t("deadline", { date: formatDate(payment.expiresAt, locale) })}
              </p>
            </>
          )}
        </div>

        {payment.view === "paid" && (
          <p className="type-body measure" role="status" data-pay-state="paid">
            {t("paid")}
          </p>
        )}
        {payment.view === "expired" && (
          <p className="type-body measure" role="status" data-pay-state="expired">
            {t("expired")}
          </p>
        )}
        {payment.view === "payable" && processing && (
          <p className="type-body measure" role="status" data-pay-state="processing">
            {t("processing")}
          </p>
        )}
        {unavailable && (
          <p className="type-body measure font-semibold" role="alert" data-pay-state="unavailable">
            {t("unavailable")}
          </p>
        )}

        {session && (
          <section aria-labelledby="pay-payment" className="flex flex-col gap-4">
            <h2 id="pay-payment" className="type-subtitle text-brand">
              {t("paymentTitle")}
            </h2>
            {paymentsMode() === "test" && (
              <p
                data-test-mode
                className="border-line bg-surface type-body rounded-md border p-4 font-semibold"
              >
                {checkout("testMode")}
              </p>
            )}
            <CheckoutLegalNotice locale={locale} />
            <noscript>
              <p className="type-body font-semibold">{t("needsJavaScript")}</p>
            </noscript>
            <StripeCheckout
              publishableKey={publishableKey()}
              clientSecret={session.clientSecret}
              loading={t("loading")}
              failed={t("failed")}
            />
          </section>
        )}

        <p className="type-body">
          <Link href="/products">{t("keepShopping")}</Link>
        </p>
      </main>
    </PageShell>
  );
}
