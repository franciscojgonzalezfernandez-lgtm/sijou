import { getTranslations } from "next-intl/server";

import { formatPrice } from "@/i18n/formats";
import type { Locale } from "@/i18n/locales";

export interface SummaryLine {
  name: string;
  quantity: number;
  /** Rappen, the whole line. */
  amount: number;
  /** F-014 D-12: a short line under the name («Oferta · caduca el …»). */
  note?: string | null;
}

const chf = (rappen: number, locale: Locale) => formatPrice(rappen / 100, locale);

/** What is being paid (checkout) or was paid (confirmation): lines, shipping and total in CHF. */
export async function OrderSummary({
  locale,
  title,
  lines,
  shipping,
  credit = 0,
  total,
}: {
  locale: Locale;
  title: string;
  lines: SummaryLine[];
  shipping: number;
  /** F-045 CA-4: Rappen of store credit taken off; `total` is what is left to pay. */
  credit?: number;
  total: number;
}) {
  const t = await getTranslations({ locale, namespace: "Checkout" });
  return (
    <section
      aria-labelledby="order-summary"
      className="bg-surface flex flex-col gap-4 self-start rounded-md p-5"
    >
      <h2 id="order-summary" className="type-subtitle text-brand">
        {title}
      </h2>
      <ul className="type-body flex flex-col gap-2">
        {lines.map((line, index) => (
          <li key={index} className="flex justify-between gap-4">
            <span className="flex flex-col">
              <span>
                {line.quantity > 1
                  ? t("lineQuantity", { name: line.name, count: line.quantity })
                  : line.name}
              </span>
              {line.note && <span className="type-body-sm text-ink-muted">{line.note}</span>}
            </span>
            <span className="tabular">
              {line.amount === 0 ? t("free") : chf(line.amount, locale)}
            </span>
          </li>
        ))}
      </ul>
      <dl className="type-body flex flex-col gap-2">
        <div className="flex justify-between gap-4">
          <dt>{t("shipping")}</dt>
          <dd className="tabular">{shipping === 0 ? t("free") : chf(shipping, locale)}</dd>
        </div>
        {credit > 0 && (
          <div className="flex justify-between gap-4" data-credit-applied={credit}>
            <dt>{t("creditLine")}</dt>
            <dd className="tabular">−{chf(credit, locale)}</dd>
          </div>
        )}
        <div className="border-line flex justify-between gap-4 border-t pt-3 font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular" data-total>
            {chf(total, locale)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
