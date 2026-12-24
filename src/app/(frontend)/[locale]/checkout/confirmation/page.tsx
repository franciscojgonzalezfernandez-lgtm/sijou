import config from "@payload-config";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { OrderSummary } from "@/components/checkout/order-summary";
import { PageShell } from "@/components/shell/page-shell";
import { Link } from "@/components/ui/link";
import { getPathname } from "@/i18n/navigation";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { checkoutSummary } from "@/lib/checkout";
import { ordersBySession } from "@/lib/orders";
import { paymentsMode } from "@/lib/stripe";

export const instant = false;

/** «Processing» reloads itself every 5 s, without JavaScript, for two minutes. */
const REFRESH_SECONDS = 5;
const MAX_REFRESHES = 24;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/checkout/confirmation">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Checkout" });
  return { title: t("confirmationMetaTitle"), robots: { index: false, follow: false } };
}

export default async function ConfirmationPage({
  params,
  searchParams,
}: PageProps<"/[locale]/checkout/confirmation">) {
  const locale = await localeOf(params);
  // Rendered on each request: Stripe is asked how the payment went, and that takes the time.
  await connection();
  const query = await searchParams;
  const sessionId = first(query.session_id);
  if (paymentsMode() === "off") notFound();
  const summary = await checkoutSummary(sessionId);
  if (!summary) notFound();
  // CA-8: a payment that was not finished goes back to the cart, which is intact.
  if (summary.outcome === "open" || summary.outcome === "expired") {
    redirect(getPathname({ locale, href: "/cart" }));
  }

  const t = await getTranslations({ locale, namespace: "Checkout" });
  // F-033: the order exists once the webhook has run; until then the page keeps «processing».
  const orders =
    summary.outcome === "paid" && sessionId
      ? await ordersBySession(await getPayload({ config }), sessionId)
      : [];
  const paid = orders.length > 0;
  const cancelled = paid && orders.every((order) => order.status === "cancelled");
  const outcome = cancelled ? "cancelled" : paid ? "paid" : "processing";
  const tries = Math.max(0, Number.parseInt(first(query.try) ?? "0", 10) || 0);
  const path = getPathname({ locale, href: "/checkout/confirmation" });
  const next = `${path}?session_id=${encodeURIComponent(sessionId ?? "")}&try=${tries + 1}`;
  return (
    <PageShell paths={fixedPaths("/checkout/confirmation")}>
      {!paid && tries < MAX_REFRESHES && (
        <meta httpEquiv="refresh" content={`${REFRESH_SECONDS};url=${next}`} />
      )}
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 py-10"
      >
        <div className="flex flex-col gap-3">
          <h1 className="type-title text-brand">
            {cancelled ? t("cancelledTitle") : paid ? t("paidTitle") : t("processingTitle")}
          </h1>
          <p role="status" data-outcome={outcome} className="type-body measure">
            {cancelled ? t("cancelledText") : paid ? t("paidText") : t("processingText")}
          </p>
          {orders.map((order) => (
            <p
              key={order.number}
              className="type-body measure"
              data-order-number={order.number}
              data-order-kind={order.kind}
            >
              {t(order.kind === "reservation" ? "reservationNumber" : "orderNumber", {
                number: order.number,
              })}
            </p>
          ))}
          {!cancelled && orders.some((order) => order.refunded > 0) && (
            <p className="type-body measure">{t("partlyRefunded")}</p>
          )}
          {summary.email && (
            <p className="type-body measure">{t("emailSent", { email: summary.email })}</p>
          )}
        </div>
        <OrderSummary
          locale={locale}
          title={t("summaryTitle")}
          lines={summary.lines}
          shipping={summary.shipping}
          credit={summary.credit}
          total={summary.total}
        />
        <p>
          <Link href="/products">{t("keepShopping")}</Link>
        </p>
      </main>
    </PageShell>
  );
}
