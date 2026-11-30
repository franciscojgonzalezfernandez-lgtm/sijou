import type { CardPrice } from "@/domain/catalog/listing";

export interface PriceLabels {
  /** "Precio: 24,90 CHF" or "Precio: desde 24,90 CHF", for screen readers. */
  price: string;
  /** "Antes 29,90 CHF, ahora 24,90 CHF" (", 17 % de descuento" with a promotion, F-017 CA-5). */
  sale: string | null;
  /** The visible "−17 %", with a promotion. */
  discount: string | null;
  /** The visible «Desde». */
  from: string;
  /** "2,49 CHF / 100 ml". */
  unit: string | null;
  /** "Precio por 100 ml: 2,49 CHF". */
  unitLabel: string | null;
  /** Formatted amounts. */
  amount: string;
  compareAt: string | null;
}

/**
 * A price as the shop shows it (F-021 CA-4, D-4): «Desde», the «before» price struck through and
 * the unit price (PAngV), and the percentage off with a promotion (F-017 CA-5). The visible text is hidden from screen readers, which get one sentence
 * instead ("antes X, ahora Y"). F-022 and F-030 reuse it.
 */
export function Price({ price, labels }: { price: CardPrice; labels: PriceLabels }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className="type-body text-ink">
        <span className="sr-only">{labels.sale ?? labels.price}</span>
        <span aria-hidden="true" className="flex flex-wrap items-baseline gap-x-2">
          {price.compareAt !== null && (
            <s className="text-ink-muted type-body-sm">{labels.compareAt}</s>
          )}
          {labels.discount && (
            <span className="type-body-sm text-earth-ink font-semibold">{labels.discount}</span>
          )}
          <span className="tabular font-semibold">
            {price.from && `${labels.from} `}
            {labels.amount}
          </span>
        </span>
      </p>
      {labels.unit && (
        <p className="type-body-sm text-ink-muted">
          <span className="sr-only">{labels.unitLabel}</span>
          <span aria-hidden="true">{labels.unit}</span>
        </p>
      )}
    </div>
  );
}
