import { getTranslations } from "next-intl/server";

import { priceLabels } from "@/components/listing/product-grid";
import { buttonClasses } from "@/components/ui/button";
import { controlClasses } from "@/components/ui/field";
import { Price } from "@/components/ui/price";
import { LOW_STOCK } from "@/domain/catalog/listing";
import { buttonState, maxUnits, soldOutValues, valueKey } from "@/domain/products/product-page";
import type { RestockType } from "@/domain/products/status";
import { expiryTimestamp } from "@/domain/stock/lots";
import { formatDate } from "@/i18n/formats";
import type { Locale } from "@/i18n/locales";
import { submitToCart } from "@/lib/cart-actions";
import type { ProductPageVariant, StoreProduct } from "@/lib/catalog";

/**
 * The purchase block (CA-2, CA-4…CA-6, D-3): attribute radios, then one block per variant with
 * its price, stock, SKU and button. Only the chosen variant's blocks are visible and enabled; the
 * `VariantPicker` island switches them. Without JavaScript it still posts to the Server Action.
 */
export async function PurchaseForm({
  locale,
  product,
  current,
}: {
  locale: Locale;
  product: StoreProduct;
  current: ProductPageVariant;
}) {
  const [t, l] = await Promise.all([
    getTranslations({ locale, namespace: "Product" }),
    getTranslations({ locale, namespace: "Listing" }),
  ]);
  const { options, variants } = product;
  const marks = soldOutValues(variants, options, current.values);

  const stockText = (variant: ProductPageVariant, restockType: RestockType) => {
    const state = buttonState(variant.available, restockType, variant.reserveUntil);
    if (state === "reserve") {
      const date = formatDate(new Date(expiryTimestamp(variant.reserveUntil!)), locale);
      return `${t("soldOut")}. ${t("reserveUntil", { date })}`;
    }
    if (state === "soldOut") return t("soldOut");
    if (state === "comingBack") return `${t("soldOut")}. ${t("comingBack")}`;
    return variant.available <= LOW_STOCK ? l("few", { count: variant.available }) : t("inStock");
  };
  const valuesText = (variant: ProductPageVariant) =>
    options
      .flatMap(({ attribute, values }) =>
        values.filter((value) => value.code === variant.values[attribute]).map((v) => v.label),
      )
      .join(", ") || product.name;

  return (
    <form action={submitToCart} data-purchase className="flex flex-col gap-6">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="product" value={product.id} />

      {options.map(({ attribute, values }) => (
        <fieldset key={attribute} className="flex flex-col gap-2">
          <legend className="text-ink mb-2 font-sans text-sm font-semibold">{t(attribute)}</legend>
          <div className="flex flex-wrap gap-2">
            {values.map((value) => (
              <label
                key={value.code}
                className="border-control bg-raised text-ink has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:outline-accent inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full border px-4 has-[:checked]:border-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2"
              >
                <input
                  type="radio"
                  name={attribute}
                  value={value.code}
                  defaultChecked={current.values[attribute] === value.code}
                  className="sr-only"
                />
                {value.label}
                <span
                  data-sold-out={valueKey(attribute, value.code)}
                  hidden={!marks.has(valueKey(attribute, value.code))}
                  className="text-ink-muted"
                >
                  ({t("soldOutValue")})
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      {variants.map((variant) => {
        const own = variant.id === current.id;
        const labels = priceLabels(variant.price, locale, l);
        const stock = stockText(variant, product.restockType);
        return (
          <fieldset
            key={variant.id}
            data-panel={variant.id}
            data-announce={t("selected", {
              variant: valuesText(variant),
              price: labels.sale ?? labels.price,
              stock,
            })}
            hidden={!own}
            disabled={!own}
            className="flex flex-col gap-2"
          >
            <Price price={variant.price} labels={labels} />
            <p className="type-body-sm text-ink">{stock}</p>
            {variant.available <= 0 && variant.reserveUntil && (
              <p className="type-body-sm text-ink">{t("reserveAccount")}</p>
            )}
            <p className="type-body-sm text-ink-muted">{t("sku", { sku: variant.sku })}</p>
          </fieldset>
        );
      })}

      <div className="flex flex-wrap items-end gap-4">
        <div className="flex w-24 flex-col gap-1">
          <label htmlFor="quantity" className="text-ink font-sans text-sm font-semibold">
            {t("quantity")}
          </label>
          <input
            id="quantity"
            name="quantity"
            type="number"
            inputMode="numeric"
            min={1}
            max={maxUnits(current)}
            defaultValue={1}
            className={controlClasses}
          />
        </div>
        {variants.map((variant) => {
          const own = variant.id === current.id;
          const state = buttonState(variant.available, product.restockType, variant.reserveUntil);
          return (
            <fieldset key={variant.id} data-panel={variant.id} hidden={!own} disabled={!own}>
              <button
                type="submit"
                {...(state === "reserve" && { name: "reserve", value: "1" })}
                disabled={state !== "add" && state !== "reserve"}
                className={buttonClasses("primary", "min-w-56")}
              >
                {t(state === "comingBack" ? "soldOut" : state)}
              </button>
            </fieldset>
          );
        })}
      </div>
      <p data-live role="status" className="type-body text-ink min-h-6" />
    </form>
  );
}
