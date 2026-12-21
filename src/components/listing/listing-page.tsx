import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { getTranslations } from "next-intl/server";
import type { ComponentProps, ReactNode } from "react";

import { Link } from "@/components/ui/link";
import { Pagination } from "@/components/ui/pagination";
import type { ResponsiveImage } from "@/domain/products/images";
import { SafeRichText } from "@/components/ui/safe-rich-text";
import type { Locale } from "@/i18n/locales";
import type { Listing } from "@/lib/listing";

import { ProductGrid } from "./product-grid";

type Href = ComponentProps<typeof Link>["href"];

interface Props {
  locale: Locale;
  name: string;
  image: (ResponsiveImage & { alt: string }) | null;
  description: SerializedEditorState | null;
  listing: Listing;
  /** URL of page `n` of this listing (page 1 is the base URL). */
  hrefFor: (page: number) => string;
  /** CA-7: what an empty listing says, and where it sends the visitor. */
  empty: { message: string; links: { label: string; href: Href }[] };
  /** Above the title (breadcrumbs). */
  before?: ReactNode;
  /** Between the text and the products (subcategories). */
  children?: ReactNode;
  /** The page title already names the list («Todos los productos»): its heading is for readers. */
  hideProductsHeading?: boolean;
}

/**
 * A product listing page (F-021 CA-2): breadcrumbs, title, banner, text, subcategories, the
 * product grid and real pagination links. Server-rendered, no client code (constitution IX).
 */
export async function ListingPage({
  locale,
  name,
  image,
  description,
  listing,
  hrefFor,
  empty,
  before,
  children,
  hideProductsHeading = false,
}: Props) {
  const [t, p] = await Promise.all([
    getTranslations({ locale, namespace: "Listing" }),
    getTranslations({ locale, namespace: "Pagination" }),
  ]);
  const first = listing.page === 1;
  return (
    <main
      id="main"
      tabIndex={-1}
      className="page-gutter mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 py-10"
    >
      {before}
      <h1 className="type-title text-brand">
        {first ? name : t("pageTitle", { title: name, page: listing.page })}
      </h1>
      {first && image && (
        // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.src}
          srcSet={image.srcSet}
          sizes="(min-width: 72rem) 68rem, calc(100vw - 2rem)"
          width={image.width}
          height={image.height}
          alt={image.alt}
          fetchPriority="high"
          className="bg-surface h-auto max-h-96 w-full rounded-md object-cover"
        />
      )}
      {first && description && (
        <div className="type-body measure flex flex-col gap-4">
          <SafeRichText data={description} />
        </div>
      )}
      {children}
      <section aria-labelledby="products" className="flex flex-col gap-6">
        <h2 id="products" className={hideProductsHeading ? "sr-only" : "type-subtitle text-brand"}>
          {t("products")}
        </h2>
        {listing.products.length === 0 ? (
          <div className="flex flex-col gap-3">
            <p className="type-body measure">{empty.message}</p>
            <ul className="flex flex-col">
              {empty.links.map((link) => (
                <li key={link.label}>
                  <Link variant="nav" href={link.href}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ProductGrid
            locale={locale}
            products={listing.products}
            label={name}
            priority={!(first && image)}
          />
        )}
        <Pagination
          page={listing.page}
          pageCount={listing.pages}
          hrefFor={hrefFor}
          labels={{
            nav: p("nav"),
            previous: p("previous"),
            next: p("next"),
            page: (n) => p("page", { page: n }),
          }}
        />
      </section>
    </main>
  );
}
