import config from "@payload-config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { OrderDetails, STATUS_TEXT } from "@/components/orders/order-details";
import { PageShell } from "@/components/shell/page-shell";
import { Link } from "@/components/ui/link";
import { myOrdersPath } from "@/domain/orders/lifecycle-emails";
import type { LocalizedPaths } from "@/i18n/alternates";
import { locales } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";
import { myOrders, type LinkOrder } from "@/lib/my-orders";
import { getSettings } from "@/lib/settings";

/**
 * F-041 CA-3, CA-7: «Mis pedidos». Whoever has an order's secret link sees how that order and the
 * others of the same email are going. Rendered whole on each visit (no cache, no streaming), with
 * no JavaScript of its own; kept out of search engines and never sent on as a referrer.
 */
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/my-orders/[token]">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "MyOrders" });
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function MyOrdersPage({ params }: PageProps<"/[locale]/my-orders/[token]">) {
  const locale = await localeOf(params);
  const { token } = await params;
  // Each visit reads the orders as they are now.
  await connection();
  const orders = await myOrders(await getPayload({ config }), token);
  if (!orders || orders.length === 0) notFound();
  const [current, ...others] = orders as [LinkOrder, ...LinkOrder[]];

  const [t, settings] = await Promise.all([
    getTranslations({ locale, namespace: "MyOrders" }),
    getSettings(),
  ]);
  const paths = Object.fromEntries(
    locales.map((other) => [other, myOrdersPath(other, token)]),
  ) as LocalizedPaths;

  return (
    <PageShell paths={paths}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 py-10"
      >
        <div className="flex flex-col gap-3">
          <h1 className="type-title text-brand">{t("title")}</h1>
          <p className="type-body measure">{t("intro")}</p>
        </div>

        <section aria-labelledby="current-order" className="flex flex-col gap-6">
          <h2 id="current-order" className="type-subtitle text-brand">
            {t("orderTitle", { number: current.number })}
          </h2>
          <OrderDetails order={current} locale={locale} t={t} headingLevel="h2" />
        </section>

        {others.length > 0 && (
          <section aria-labelledby="other-orders" className="flex flex-col gap-4">
            <h2 id="other-orders" className="type-subtitle text-brand">
              {t("otherOrders")}
            </h2>
            {others.map((order) => (
              <details key={order.number} className="border-line rounded-md border p-4">
                <summary className="type-body cursor-pointer font-semibold">
                  {t("orderTitle", { number: order.number })} · {t(STATUS_TEXT[order.status][0])}
                </summary>
                <div className="pt-4">
                  <OrderDetails order={order} locale={locale} t={t} headingLevel="h3" />
                </div>
              </details>
            ))}
          </section>
        )}

        <div className="type-body flex flex-col gap-3">
          {settings.contactEmail && (
            <p className="measure">
              {t.rich("contact", {
                email: () => (
                  <a
                    href={`mailto:${settings.contactEmail}`}
                    className="text-brand underline underline-offset-4"
                  >
                    {settings.contactEmail}
                  </a>
                ),
              })}
            </p>
          )}
          <p>
            <Link href="/products">{t("keepShopping")}</Link>
          </p>
        </div>
      </main>
    </PageShell>
  );
}
