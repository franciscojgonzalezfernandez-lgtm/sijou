import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { OrderSummary } from "@/components/checkout/order-summary";
import { CheckoutLegalNotice } from "@/components/pages/legal";
import { StripeCheckout } from "@/components/checkout/stripe-checkout";
import { PageShell } from "@/components/shell/page-shell";
import { Link } from "@/components/ui/link";
import { lineTotal } from "@/domain/cart/cart";
import { expiryTimestamp } from "@/domain/stock/lots";
import { formatDate } from "@/i18n/formats";
import { getPathname } from "@/i18n/navigation";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { prepareCheckout, readCheckoutCookie, reusableSession } from "@/lib/checkout";
import { paymentsEnabled, paymentsMode, publishableKey } from "@/lib/stripe";

// Like the cart (F-030 D-3): read from cookies on every request and rendered whole.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/checkout">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Checkout" });
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default async function CheckoutPage({ params }: PageProps<"/[locale]/checkout">) {
  const locale = await localeOf(params);
  const cart = getPathname({ locale, href: "/cart" });
  // Rendered on each request: it depends on this browser's cookies and on the time.
  await connection();
  const opened = await readCheckoutCookie();
  if (!paymentsEnabled()) redirect(cart);

  // CA-1: the cart is read again here too: a session is only shown for the cart as it is now.
  const { view, problems, input } = await prepareCheckout(locale);
  // F-060 CA-5: signed out meanwhile: nothing changed in the cart, «Pagar» asks to sign in.
  const signedOut = problems.every((problem) => problem === "account");
  if (!input) redirect(view.lines.length === 0 || signedOut ? cart : `${cart}?changed=1`);
  const session = await reusableSession(opened, input.fingerprint);
  if (!session) redirect(cart);

  const t = await getTranslations({ locale, namespace: "Checkout" });
  const packaging = view.packaging.choice;
  return (
    <PageShell paths={fixedPaths("/checkout")}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 py-10"
      >
        <div className="flex flex-col gap-3">
          <h1 className="type-title text-brand">{t("title")}</h1>
          <p>
            <Link href="/cart">{t("backToCart")}</Link>
          </p>
        </div>
        {paymentsMode() === "test" && (
          <p
            data-test-mode
            className="border-line bg-surface type-body rounded-md border p-4 font-semibold"
          >
            {t("testMode")}
          </p>
        )}
        {view.kind !== "sale" && (
          // F-060 CA-7: said before paying.
          <p
            data-reservation-notice={view.kind}
            className="border-line bg-surface type-body measure rounded-md border p-4"
          >
            {t(view.kind === "mixed" ? "twoOrders" : "reservationOnly")}
          </p>
        )}
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section aria-labelledby="checkout-payment" className="flex flex-col gap-4">
            <h2 id="checkout-payment" className="type-subtitle text-brand">
              {t("paymentTitle")}
            </h2>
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
          <OrderSummary
            locale={locale}
            title={t("summaryTitle")}
            lines={[
              ...view.lines.map((line) => ({
                name: line.details?.variant
                  ? `${line.details.name} · ${line.details.variant}`
                  : (line.details?.name ?? ""),
                quantity: line.quantity,
                amount: lineTotal(line),
                note:
                  line.offerDetails &&
                  t("offerLine", {
                    date: formatDate(
                      new Date(expiryTimestamp(line.offerDetails.expiresAt)),
                      locale,
                    ),
                  }),
                ...(line.reservedUntil
                  ? {
                      note: t("reserveLine", {
                        date: formatDate(new Date(expiryTimestamp(line.reservedUntil)), locale),
                      }),
                    }
                  : {}),
              })),
              ...(packaging.kind === "chosen"
                ? [
                    {
                      name: `${t("packaging")}: ${packaging.option.name}`,
                      quantity: 1,
                      amount: view.totals.packaging,
                    },
                  ]
                : []),
            ]}
            shipping={view.totals.shipping ?? 0}
            credit={session.credit ?? 0}
            total={view.totals.total - (session.credit ?? 0)}
          />
        </div>
      </main>
    </PageShell>
  );
}
