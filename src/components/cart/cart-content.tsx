import { getTranslations } from "next-intl/server";

import { priceLabels } from "@/components/listing/product-grid";
import { buttonClasses } from "@/components/ui/button";
import { controlClasses } from "@/components/ui/field";
import { Link } from "@/components/ui/link";
import { Price } from "@/components/ui/price";
import { Checkbox, RadioGroup } from "@/components/ui/choice";
import { Select } from "@/components/ui/select";
import { lineKey, lineTotal } from "@/domain/cart/cart";
import { expiryTimestamp } from "@/domain/stock/lots";
import { formatDate, formatPrice } from "@/i18n/formats";
import type { Locale } from "@/i18n/locales";
import { type CartLineView, cartView, type CartView } from "@/lib/cart";
import { submitCart } from "@/lib/cart-actions";
import { cartCredit } from "@/lib/checkout";
import { startCheckout } from "@/lib/checkout-actions";
import { paymentsEnabled } from "@/lib/stripe";

import { CartEnhancer } from "./cart-enhancer";

type CartT = Awaited<ReturnType<typeof getTranslations<"Cart">>>;
type ListingT = Awaited<ReturnType<typeof getTranslations<"Listing">>>;

const ROOT_ID = "cart";
const chf = (rappen: number, locale: Locale) => formatPrice(rappen / 100, locale);

function Hidden({ locale, intent }: { locale: Locale; intent?: string }) {
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      {intent && <input type="hidden" name="intent" value={intent} />}
    </>
  );
}

/** CA-3, CA-6, edge case: what changed in a line, in words (CA-9: never colour alone). */
function LineNotice({ line, locale, t }: { line: CartLineView; locale: Locale; t: CartT }) {
  const notes: string[] = [];
  if (line.status === "unavailable") notes.push(t("unavailable"));
  if (line.status === "soldOut") notes.push(t(line.reserve ? "notReservable" : "soldOut"));
  // F-060 D-2: the reservation is an ordinary purchase now.
  if (line.restocked && line.status !== "unavailable") notes.push(t("backInStock"));
  if (line.status === "clamped") notes.push(t("clamped", { count: line.quantity }));
  if (line.previousPrice !== null && line.status !== "unavailable") {
    notes.push(t("priceChanged", { before: chf(line.previousPrice, locale) }));
  }
  if (notes.length === 0) return null;
  return (
    <ul className="type-body-sm text-earth-ink flex flex-col gap-1 font-semibold">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

/** CA-2: photo, name, variant, unit price, editable quantity, subtotal and «Eliminar». */
function Line({
  line,
  locale,
  t,
  l,
}: {
  line: CartLineView;
  locale: Locale;
  t: CartT;
  l: ListingT;
}) {
  const { details, offerDetails } = line;
  const name = details?.name ?? t("unavailable");
  const counted = line.status === "ok" || line.status === "clamped";
  // F-014 D-11: a line of «Ofertas» strikes through the normal price.
  const saving = offerDetails ?? details;
  const price = {
    amount: line.price / 100,
    from: false,
    compareAt: saving?.compareAt ?? null,
    unit: null,
    discountPercent: saving?.discountPercent ?? null,
  };
  const key = lineKey(line);
  const quantityId = `quantity-${key}`;
  return (
    <li
      data-line={key}
      data-offer-line={line.offer ? "" : undefined}
      className="border-line flex gap-4 border-b py-5 first:pt-0"
    >
      <div className="bg-surface size-20 shrink-0 overflow-hidden rounded-md sm:size-24">
        {details?.image && (
          // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={details.image.src}
            srcSet={details.image.srcSet}
            sizes="6rem"
            width={details.image.width}
            height={details.image.height}
            alt={details.image.alt}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="type-body font-semibold wrap-anywhere hyphens-auto">
            {details?.slug ? (
              <Link
                variant="nav"
                href={{ pathname: "/products/[slug]", params: { slug: details.slug } }}
                className="text-ink"
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </h3>
          {details?.variant && <p className="type-body-sm text-ink-muted">{details.variant}</p>}
          {line.reservedUntil && (
            <p className="type-body-sm text-ink-muted">
              {t("reserveLine", {
                date: formatDate(new Date(expiryTimestamp(line.reservedUntil)), locale),
              })}
            </p>
          )}
          {offerDetails && (
            <p className="type-body-sm text-ink-muted">
              {t("offerLine", {
                date: formatDate(new Date(expiryTimestamp(offerDetails.expiresAt)), locale),
              })}
            </p>
          )}
        </div>
        {counted && <Price price={price} labels={priceLabels(price, locale, l)} />}
        <LineNotice line={line} locale={locale} t={t} />
        <form action={submitCart} data-cart-form className="flex flex-wrap items-end gap-3">
          <Hidden locale={locale} />
          <input type="hidden" name="variant" value={line.variantId} />
          {line.offer && <input type="hidden" name="offer" value="1" />}
          {line.reserve && <input type="hidden" name="reserve" value="1" />}
          {counted && (
            <>
              <div className="flex w-20 flex-col gap-1">
                <label htmlFor={quantityId} className="text-ink font-sans text-sm font-semibold">
                  {t("quantity")}
                </label>
                <input
                  id={quantityId}
                  name="quantity"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={line.limit}
                  required
                  defaultValue={line.quantity}
                  aria-label={t("quantityOf", { name })}
                  className={controlClasses}
                />
              </div>
              <button
                type="submit"
                name="intent"
                value="update"
                className={buttonClasses("secondary")}
              >
                {t("update")}
              </button>
            </>
          )}
          <button
            type="submit"
            name="intent"
            value="remove"
            formNoValidate
            aria-label={t("removeOf", { name })}
            className={buttonClasses("ghost")}
          >
            {t("remove")}
          </button>
        </form>
        {counted && (
          <p className="type-body text-ink tabular">
            {t("lineTotal", { amount: chf(lineTotal(line), locale) })}
          </p>
        )}
      </div>
    </li>
  );
}

/** CA-4: the shipping country, its cost and what is left for free shipping. */
function Shipping({ view, locale, t }: { view: CartView; locale: Locale; t: CartT }) {
  const { countries, country, countryName, choice, quote } = view.shipping;
  return (
    <section aria-labelledby="cart-shipping" className="flex flex-col gap-3">
      <h2 id="cart-shipping" className="type-subtitle text-brand">
        {t("shippingTitle")}
      </h2>
      {choice.kind === "removed" && (
        <p className="type-body-sm text-earth-ink font-semibold">{t("countryRemoved")}</p>
      )}
      {countries.length === 0 ? (
        <p className="type-body">{t("noShipping")}</p>
      ) : (
        <form action={submitCart} data-cart-form className="flex flex-wrap items-end gap-3">
          <Hidden locale={locale} intent="country" />
          <Select
            name="country"
            label={t("country")}
            defaultValue={country ?? undefined}
            className="min-w-56 flex-1"
          >
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
          <button type="submit" className={buttonClasses("secondary")}>
            {t("calculate")}
          </button>
        </form>
      )}
      {quote?.kind === "quote" && countryName && (
        <div className="type-body flex flex-col gap-1">
          <p>
            {quote.charged === 0
              ? t("shippingFreeTo", { country: countryName })
              : t("shippingTo", { country: countryName, amount: chf(quote.charged, locale) })}
          </p>
          {quote.remaining !== null && (
            <p className="text-ink-muted">
              {t("remaining", { amount: chf(quote.remaining, locale) })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** F-016 CA-1…CA-3: one packaging option for the whole order, or none. */
function Packaging({ view, locale, t }: { view: CartView; locale: Locale; t: CartT }) {
  const { options, choice } = view.packaging;
  if (options.length === 0 && choice.kind !== "removed") return null;
  const chosen = choice.kind === "chosen" ? String(choice.option.variantId) : "none";
  return (
    <section aria-labelledby="cart-packaging" className="flex flex-col gap-3">
      <h2 id="cart-packaging" className="type-subtitle text-brand">
        {t("packagingTitle")}
      </h2>
      {choice.kind === "removed" && (
        <p className="type-body-sm text-earth-ink font-semibold">{t("packagingRemoved")}</p>
      )}
      {options.length > 0 && (
        <form action={submitCart} data-cart-form className="flex flex-col gap-3">
          <Hidden locale={locale} intent="packaging" />
          <RadioGroup
            name="packaging"
            legend={t("packagingHint")}
            defaultValue={chosen}
            options={[
              { value: "none", label: t("noPackaging") },
              ...options.map((option) => ({
                value: String(option.variantId),
                label: (
                  <span className="flex items-center gap-3">
                    {option.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={option.image.src}
                        srcSet={option.image.srcSet}
                        sizes="2.5rem"
                        width={option.image.width}
                        height={option.image.height}
                        alt=""
                        loading="lazy"
                        className="size-10 rounded-sm object-cover"
                      />
                    )}
                    <span>
                      {option.name} ·{" "}
                      <span className="tabular">
                        {option.price === 0
                          ? t("packagingFree")
                          : formatPrice(option.price, locale)}
                      </span>
                    </span>
                  </span>
                ),
              })),
            ]}
          />
          <div>
            <button type="submit" className={buttonClasses("secondary")}>
              {t("choosePackaging")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** CA-5: subtotal, discounts, packaging, shipping and total in CHF, from the server. */
function Summary({
  view,
  locale,
  t,
  payable,
  seen,
  credit,
}: {
  view: CartView;
  locale: Locale;
  t: CartT;
  payable: boolean;
  seen: boolean;
  /** F-045 CA-4: Rappen of store credit the signed-in customer can use; 0 for a guest. */
  credit: number;
}) {
  const { totals } = view;
  const rows: [string, string][] = [[t("subtotal"), chf(totals.subtotal, locale)]];
  if (totals.discounts > 0) rows.push([t("discounts"), `−${chf(totals.discounts, locale)}`]);
  if (view.packaging.choice.kind === "chosen") {
    rows.push([t("packaging"), totals.packaging === 0 ? t("free") : chf(totals.packaging, locale)]);
  }
  rows.push([
    t("shipping"),
    totals.shipping === null
      ? t("shippingPending")
      : totals.shipping === 0
        ? t("free")
        : chf(totals.shipping, locale),
  ]);
  return (
    <section
      aria-labelledby="cart-summary"
      className="bg-surface flex flex-col gap-4 rounded-md p-5 lg:sticky lg:top-24"
    >
      <h2 id="cart-summary" className="type-subtitle text-brand">
        {t("summaryTitle")}
      </h2>
      <dl className="type-body flex flex-col gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt>{label}</dt>
            <dd className="tabular">{value}</dd>
          </div>
        ))}
        <div className="border-line flex justify-between gap-4 border-t pt-3 font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular" data-total>
            {chf(totals.total, locale)}
          </dd>
        </div>
      </dl>
      {view.kind !== "sale" && (
        // F-060 CA-5, CA-7: two orders and one payment, and the account it takes.
        <div data-reservation-notice={view.kind} className="type-body-sm flex flex-col gap-2">
          <p>{t(view.kind === "mixed" ? "twoOrders" : "reservationOnly")}</p>
          <p>{t("reserveAccount")}</p>
        </div>
      )}
      {payable ? (
        // F-032: a plain form post, so «Pagar» works without JavaScript. The server reads the
        // whole cart again before opening the Stripe session (CA-1).
        <form action={startCheckout}>
          <Hidden locale={locale} />
          {/* The customer is looking at the corrected cart: paying now accepts it. */}
          {seen && <input type="hidden" name="seen" value="1" />}
          {credit > 0 && (
            // F-045 CA-4: applied by default; unticking it pays everything with the card.
            <Checkbox
              id="use-credit"
              name="credit"
              value="1"
              defaultChecked
              data-credit={credit}
              className="mb-4"
              label={t("useCredit", { amount: chf(credit, locale) })}
              hint={t("creditHint")}
            />
          )}
          <button type="submit" className={buttonClasses("primary", "w-full")}>
            {t("checkout")}
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            disabled
            aria-describedby="checkout-soon"
            className={buttonClasses("primary", "w-full")}
          >
            {t("checkout")}
          </button>
          <p id="checkout-soon" className="type-body-sm text-ink-muted">
            {t("checkoutSoon")}
          </p>
        </>
      )}
    </section>
  );
}

/** The cart (F-030): read from the cookie on every request, so it sits in a Suspense boundary. */
export type CartNotice = "changed" | "paymentUnavailable" | null;

export async function CartContent({ locale, notice }: { locale: Locale; notice?: CartNotice }) {
  const [view, t, l, credit] = await Promise.all([
    cartView(locale),
    getTranslations({ locale, namespace: "Cart" }),
    getTranslations({ locale, namespace: "Listing" }),
    paymentsEnabled() ? cartCredit() : 0,
  ]);
  return (
    <div
      id={ROOT_ID}
      // Sent back from «Pagar» (F-032 CA-1): the corrections stay on screen until the customer
      // pays or changes the cart, so the island does not save them on load (F-030 D-4).
      data-stale={view.stale && notice !== "changed" ? "" : undefined}
      data-error={t("error")}
      className="flex flex-col gap-8"
    >
      <CartEnhancer rootId={ROOT_ID} locale={locale} />
      {notice && (
        // F-032 CA-1: back from «Pagar» because the cart is not what the customer saw.
        <p
          role="status"
          data-cart-notice={notice}
          className="border-line bg-surface type-body rounded-md border p-4 font-semibold"
        >
          {t(notice)}
        </p>
      )}
      {view.lines.length === 0 ? (
        <div className="flex flex-col gap-3">
          <p className="type-body measure">{t("empty")}</p>
          <p>
            <Link href="/products">{t("browse")}</Link>
          </p>
        </div>
      ) : (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex flex-col gap-10">
            <section aria-labelledby="cart-lines" className="flex flex-col gap-3">
              <h2 id="cart-lines" className="sr-only">
                {t("linesLabel")}
              </h2>
              <ul className="flex flex-col">
                {view.lines.map((line) => (
                  <Line key={lineKey(line)} line={line} locale={locale} t={t} l={l} />
                ))}
              </ul>
            </section>
            <Shipping view={view} locale={locale} t={t} />
            <Packaging view={view} locale={locale} t={t} />
          </div>
          <Summary
            view={view}
            locale={locale}
            t={t}
            payable={paymentsEnabled()}
            seen={notice === "changed"}
            credit={credit}
          />
        </div>
      )}
    </div>
  );
}
