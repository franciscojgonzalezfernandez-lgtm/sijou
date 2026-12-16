import config from "@payload-config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { PageShell } from "@/components/shell/page-shell";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Link } from "@/components/ui/link";
import type { CustomerLineStatus, CustomerStatus } from "@/domain/orders/lifecycle-emails";
import { myOrdersPath } from "@/domain/orders/lifecycle-emails";
import type { LocalizedPaths } from "@/i18n/alternates";
import { formatDate } from "@/i18n/formats";
import { locales, type Locale } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";
import { myOrders, type MyOrder } from "@/lib/my-orders";
import { getSettings } from "@/lib/settings";

/**
 * F-041 CA-3, CA-7: «Mis pedidos». Whoever has an order's secret link sees how that order and the
 * others of the same email are going. Rendered whole on each visit (no cache, no streaming), with
 * no JavaScript of its own; kept out of search engines and never sent on as a referrer.
 */
export const instant = false;

const STATUS_TEXT = {
  received: ["statusReceived", "statusReceivedText"],
  preparing: ["statusPreparing", "statusPreparingText"],
  shipped: ["statusShipped", "statusShippedText"],
  delivered: ["statusDelivered", "statusDeliveredText"],
  cancelled: ["statusCancelled", "statusCancelledText"],
} as const satisfies Record<CustomerStatus, readonly [string, string]>;

const STATUS_TONE: Record<CustomerStatus, BadgeTone> = {
  received: "neutral",
  preparing: "olive",
  shipped: "olive",
  delivered: "success",
  cancelled: "warning",
};

const LINE_TEXT = {
  pending: "linePending",
  shipped: "lineShipped",
  refunded: "lineRefunded",
} as const satisfies Record<CustomerLineStatus, string>;

/** The photo beside a line, at the size it is drawn. */
const PHOTO = 64;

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

type Translator = Awaited<ReturnType<typeof getTranslations<"MyOrders">>>;

function Order({
  order,
  locale,
  t,
  headingLevel,
}: {
  order: MyOrder;
  locale: Locale;
  t: Translator;
  headingLevel: "h2" | "h3";
}) {
  const [label, text] = STATUS_TEXT[order.status];
  const Sub = headingLevel === "h2" ? "h3" : "h4";
  const date = (value: string) => formatDate(new Date(value), locale);
  return (
    <div className="flex flex-col gap-6" data-order={order.number} data-status={order.status}>
      <div className="flex flex-col gap-2">
        <p className="type-body-sm text-ink-muted">
          {t("orderDate", { date: date(order.createdAt) })}
        </p>
        <p className="type-body flex flex-wrap items-center gap-3">
          <span className="sr-only">{t("status")}: </span>
          <Badge tone={STATUS_TONE[order.status]}>{t(label)}</Badge>
          <span>{t(text)}</span>
        </p>
      </div>

      <section className="flex flex-col gap-3">
        <Sub className="type-subtitle">{t("items")}</Sub>
        <ul className="flex flex-col gap-3">
          {order.lines.map((line, index) => (
            <li key={index} className="flex items-center gap-4">
              {line.image && (
                // Decoration: the product's name is the text beside it.
                // eslint-disable-next-line @next/next/no-img-element -- F-010 D-2: sizes made on upload, no image optimizer
                <img
                  src={line.image}
                  alt=""
                  width={PHOTO}
                  height={PHOTO}
                  loading="lazy"
                  decoding="async"
                  className="bg-surface size-16 shrink-0 rounded-sm object-cover"
                />
              )}
              <span className="type-body flex flex-col gap-1">
                <span>{t("lineQuantity", { count: line.quantity, name: line.name })}</span>
                <span className="type-body-sm text-ink-muted">{t(LINE_TEXT[line.status])}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <Sub className="type-subtitle">{t("parcels")}</Sub>
        {order.parcels.length === 0 ? (
          <p className="type-body">{t("noParcels")}</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {order.parcels.map((parcel, index) => (
              <li
                key={index}
                className="border-line flex flex-col gap-2 rounded-md border p-4"
                data-parcel={index + 1}
              >
                <p className="type-body font-semibold">{t("parcel", { number: index + 1 })}</p>
                <dl className="type-body flex flex-col gap-1">
                  <div className="flex flex-wrap gap-x-2">
                    <dt>{t("carrier")}:</dt>
                    <dd>{parcel.carrier}</dd>
                  </div>
                  {parcel.trackingNumber && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt>{t("tracking")}:</dt>
                      <dd className="tabular break-all">{parcel.trackingNumber}</dd>
                    </div>
                  )}
                  {parcel.lines.length > 0 && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt>{t("contents")}:</dt>
                      <dd>{parcel.lines.join(", ")}</dd>
                    </div>
                  )}
                </dl>
                <p className="type-body-sm text-ink-muted">
                  {parcel.deliveredAt
                    ? t("deliveredOn", { date: date(parcel.deliveredAt) })
                    : t("shippedOn", { date: date(parcel.shippedAt) })}
                </p>
                {parcel.trackingUrl && (
                  <p>
                    <a
                      href={parcel.trackingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="type-body text-brand underline underline-offset-4"
                      aria-label={t("trackLabel", { number: index + 1, carrier: parcel.carrier })}
                    >
                      {t("track")}
                    </a>
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export default async function MyOrdersPage({ params }: PageProps<"/[locale]/my-orders/[token]">) {
  const locale = await localeOf(params);
  const { token } = await params;
  // Each visit reads the orders as they are now.
  await connection();
  const orders = await myOrders(await getPayload({ config }), token);
  if (!orders || orders.length === 0) notFound();
  const [current, ...others] = orders as [MyOrder, ...MyOrder[]];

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
          <Order order={current} locale={locale} t={t} headingLevel="h2" />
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
                  <Order order={order} locale={locale} t={t} headingLevel="h3" />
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
