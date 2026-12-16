import { ProductGrid } from "@/components/listing/product-grid";
import type { Locale } from "@/i18n/locales";
import type { ProductCard } from "@/lib/listing";

/** CA-5: the products an article mentions, as the shop's cards with price and state. */
export function PostCardsGrid({
  locale,
  products,
  title,
}: {
  locale: Locale;
  products: ProductCard[];
  title: string;
}) {
  return (
    <section aria-labelledby="related" className="border-line flex flex-col gap-6 border-t pt-8">
      <h2 id="related" className="type-subtitle text-brand">
        {title}
      </h2>
      <ProductGrid locale={locale} products={products} label={title} priority={false} />
    </section>
  );
}
