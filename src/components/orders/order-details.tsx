import type { getTranslations } from "next-intl/server";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { CustomerLineStatus, CustomerStatus } from "@/domain/orders/lifecycle-emails";
import { formatDate } from "@/i18n/formats";
import type { Locale } from "@/i18n/locales";
import type { LinkOrder } from "@/lib/my-orders";

/** F-041 CA-3, CA-7 and F-034 CA-1: one order as its customer sees it. No JavaScript. */
export const STATUS_TEXT = {
  received: ["statusReceived", "statusReceivedText"],
  reserved: ["statusReserved", "statusReservedText"],
  preparing: ["statusPreparing", "statusPreparingText"],
  shipped: ["statusShipped", "statusShippedText"],
  delivered: ["statusDelivered", "statusDeliveredText"],
  cancelled: ["statusCancelled", "statusCancelledText"],
} as const satisfies Record<CustomerStatus, readonly [string, string]>;

const STATUS_TONE: Record<CustomerStatus, BadgeTone> = {
  received: "neutral",
  reserved: "neutral",
  preparing: "olive",
  shipped: "olive",
  delivered: "success",
  cancelled: "warning",
};

const LINE_TEXT = {
  pending: "linePending",
  reserved: "lineReserved",
  shipped: "lineShipped",
  refunded: "lineRefunded",
} as const satisfies Record<CustomerLineStatus, string>;

/** The photo beside a line, at the size it is drawn. */
const PHOTO = 64;

type Translator = Awaited<ReturnType<typeof getTranslations<"MyOrders">>>;

export function OrderDetails({
  order,
  locale,
  t,
  headingLevel,
  late,
  children,
}: {
  order: LinkOrder;
  locale: Locale;
  t: Translator;
  headingLevel: "h2" | "h3";
  /** F-061 D-8: what the account offers on a line past its latest date. */
  late?: (line: LinkOrder["lines"][number]) => React.ReactNode;
  /** F-034: what the account adds below the order (total, repeat, help). */
  children?: React.ReactNode;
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
              <div className="type-body flex flex-col gap-1">
                <span>{t("lineQuantity", { count: line.quantity, name: line.name })}</span>
                <span className="type-body-sm text-ink-muted">{t(LINE_TEXT[line.status])}</span>
                {/* F-060 CA-8 */}
                {line.reservation && (
                  <span
                    className="type-body-sm text-ink-muted"
                    data-queue={line.reservation.position}
                  >
                    {line.reservation.until &&
                      `${t("reservedUntil", { date: date(line.reservation.until) })} `}
                    {t("queuePosition", { position: line.reservation.position })}
                  </span>
                )}
                {line.reservation?.late && late?.(line)}
              </div>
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
      {children}
    </div>
  );
}
