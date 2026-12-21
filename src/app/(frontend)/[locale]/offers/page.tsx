import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { priceLabels } from "@/components/listing/product-grid";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Price } from "@/components/ui/price";
import { buildAlternates } from "@/i18n/alternates";
import { formatDate } from "@/i18n/formats";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { expiryTimestamp } from "@/domain/stock/lots";
import { submitOfferToCart } from "@/lib/cart-actions";
import { getOffers } from "@/lib/offers";
import { pageTitle } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/offers">): Promise<Metadata> {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Offers" });
  return {
    title: await pageTitle(locale, t("title")),
    alternates: buildAlternates(locale, fixedPaths("/offers")),
  };
}

/** «Ofertas» (F-020 D-1, F-014 CA-2): variants with units from lots near their expiry. */
export default async function OffersPage({ params }: PageProps<"/[locale]/offers">) {
  const locale = await localeOf(params);
  const [t, l, offers] = await Promise.all([
    getTranslations({ locale, namespace: "Offers" }),
    getTranslations({ locale, namespace: "Listing" }),
    getOffers(locale),
  ]);
  return (
    <PageShell paths={fixedPaths("/offers")}>
      <SimpleMain title={t("title")}>
        {offers.length === 0 ? (
          <>
            <p className="type-body measure">{t("empty")}</p>
            <p>
              <Link href="/products">{t("browse")}</Link>
            </p>
          </>
        ) : (
          <>
            <p className="type-body measure">{t("intro")}</p>
            <ul aria-label={t("listLabel")} className="flex flex-col gap-6" data-offers>
              {offers.map((offer, index) => (
                <li
                  key={offer.variantId}
                  className="group relative grid grid-cols-[6rem_1fr] gap-4 sm:grid-cols-[8rem_1fr]"
                  data-offer={offer.sku}
                >
                  <div className="bg-surface aspect-square overflow-hidden rounded-md">
                    {offer.image && (
                      // F-010 D-2: Payload already generates WebP sizes.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={offer.image.src}
                        srcSet={offer.image.srcSet}
                        sizes="8rem"
                        width={offer.image.width}
                        height={offer.image.height}
                        alt={offer.image.alt}
                        loading={index < 3 ? "eager" : "lazy"}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <h2 className="type-body font-semibold wrap-anywhere hyphens-auto">
                      <Link
                        variant="nav"
                        href={{
                          pathname: "/products/[slug]",
                          params: { slug: offer.slug },
                          query: { v: offer.sku },
                        }}
                        className="text-ink after:absolute after:inset-0 after:content-['']"
                      >
                        {offer.product}
                      </Link>
                    </h2>
                    {offer.variant && <p className="type-body-sm text-muted">{offer.variant}</p>}
                    <Price price={offer.price} labels={priceLabels(offer.price, locale, l)} />
                    <p className="type-body-sm">
                      {t("bestBefore", {
                        date: formatDate(new Date(expiryTimestamp(offer.expiresAt)), locale),
                      })}
                    </p>
                    <p className="type-body-sm text-muted">{t("units", { count: offer.units })}</p>
                    {/* F-014 D-14: above the card's link; a plain form, so it works without JS. */}
                    <form action={submitOfferToCart} className="relative z-10 mt-1">
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="variant" value={offer.variantId} />
                      <Button
                        type="submit"
                        variant="secondary"
                        aria-label={t("addLabel", {
                          name: offer.variant
                            ? `${offer.product} · ${offer.variant}`
                            : offer.product,
                        })}
                      >
                        {t("add")}
                      </Button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </SimpleMain>
    </PageShell>
  );
}
