import { getTranslations } from "next-intl/server";

import { Badge } from "@/components/ui/badge";
import { Link } from "@/components/ui/link";
import { WishButton } from "@/components/account/wish-button";
import { Price, type PriceLabels } from "@/components/ui/price";
import type { CardPrice, StockBadge } from "@/domain/catalog/listing";
import { formatPrice } from "@/i18n/formats";
import type { Locale } from "@/i18n/locales";
import type { ProductCard } from "@/lib/listing";

/** Columns of the grid: 2 on phones, 3 from 768 px, 4 from 1024 px (in a 72rem page). */
const SIZES = "(min-width: 72rem) 17rem, (min-width: 64rem) 25vw, (min-width: 48rem) 33vw, 50vw";
/** The first row on the widest layout loads at once; the rest when scrolled to. */
const FIRST_ROW = 4;

export type ListingT = Awaited<ReturnType<typeof getTranslations<"Listing">>>;
type T = ListingT;

/** «Antes X, ahora Y», plus the percentage when a promotion applies (F-017 CA-5). */
function saleLabel(price: CardPrice, before: string | null, amount: string, t: T): string | null {
  if (before === null) return null;
  if (price.discountPercent === null) {
    return t(price.from ? "saleFrom" : "sale", { before, price: amount });
  }
  return t(price.from ? "salePromoFrom" : "salePromo", {
    before,
    price: amount,
    percent: price.discountPercent,
  });
}

export function priceLabels(price: CardPrice, locale: Locale, t: T): PriceLabels {
  const amount = formatPrice(price.amount, locale);
  const before = price.compareAt === null ? null : formatPrice(price.compareAt, locale);
  const unit = price.unit && {
    price: formatPrice(price.unit.amount, locale),
    per: price.unit.per,
  };
  return {
    amount,
    compareAt: before,
    from: t("from"),
    price: price.from ? t("priceFrom", { price: amount }) : t("price", { price: amount }),
    sale: saleLabel(price, before, amount, t),
    discount:
      before === null || price.discountPercent === null
        ? null
        : t("discount", { percent: price.discountPercent }),
    unit: unit && t("unitPrice", unit),
    unitLabel: unit && t("unitPriceLabel", unit),
  };
}

function StockLabel({ badge, t }: { badge: StockBadge; t: T }) {
  if (badge === null) return null;
  if (badge.kind === "soldOut") return <Badge tone="neutral">{t("soldOut")}</Badge>;
  if (badge.kind === "reservable") return <Badge tone="olive">{t("reservable")}</Badge>;
  return <Badge tone="earth">{t("few", { count: badge.count })}</Badge>;
}

/**
 * The product cards of one listing page (F-021 CA-4). Server-rendered HTML only (constitution IX):
 * each card is a list item whose one link (the name) covers the whole card with CSS.
 */
export async function ProductGrid({
  locale,
  products,
  label,
  priority,
}: {
  locale: Locale;
  products: ProductCard[];
  /** Accessible name of the list. */
  label: string;
  /** No banner above: the first photo is the page's largest image (LCP). */
  priority: boolean;
}) {
  const [t, a] = await Promise.all([
    getTranslations({ locale, namespace: "Listing" }),
    getTranslations({ locale, namespace: "Account" }),
  ]);
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4"
    >
      {products.map((product, index) => (
        <li key={product.id} className="group reveal relative flex flex-col gap-3">
          {/* F-034 CA-3: above the card's link, which covers the whole card. */}
          <WishButton
            product={product.id}
            locale={locale}
            label={a("wishLabel", { name: product.name })}
            className="absolute top-2 right-2 z-10"
          />
          <div className="bg-surface reveal-media aspect-square overflow-hidden rounded-md">
            {product.image && (
              // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={product.image.src}
                srcSet={product.image.srcSet}
                sizes={SIZES}
                width={product.image.width}
                height={product.image.height}
                alt={product.image.alt}
                loading={index < FIRST_ROW ? "eager" : "lazy"}
                fetchPriority={priority && index === 0 ? "high" : undefined}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none"
              />
            )}
          </div>
          <div className="flex flex-col gap-2">
            {/* Long words (German compounds) wrap instead of widening the two-column phone grid. */}
            <h3 className="type-body font-semibold wrap-anywhere hyphens-auto">
              <Link
                variant="nav"
                href={{ pathname: "/products/[slug]", params: { slug: product.slug } }}
                className="text-ink after:absolute after:inset-0 after:content-['']"
              >
                {product.name}
              </Link>
            </h3>
            {product.price && (
              <Price price={product.price} labels={priceLabels(product.price, locale, t)} />
            )}
            {product.badge && (
              <div>
                <StockLabel badge={product.badge} t={t} />
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
