import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ProductGallery } from "@/components/product/product-gallery";
import { NoticeButton } from "@/components/account/notice-button";
import { WishButton } from "@/components/account/wish-button";
import { PurchaseForm } from "@/components/product/purchase-form";
import { VariantPicker } from "@/components/product/variant-picker";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { SafeRichText } from "@/components/ui/safe-rich-text";
import { Link } from "@/components/ui/link";
import { defaultVariant, photosShown } from "@/domain/products/product-page";
import { productJsonLd } from "@/domain/seo/json-ld";
import { metaDescription } from "@/domain/seo/meta";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { isLocale, locales, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getPublishedProduct, getPublishedSlugs, type StoreProduct } from "@/lib/catalog";
import { absoluteUrl, breadcrumbData, pageTitle } from "@/lib/seo";

// Cache Components needs at least one param; this one never matches a product (404).
const NO_PRODUCT = "__none__";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  const slugs = isLocale(params.locale) ? await getPublishedSlugs(params.locale) : [];
  return (slugs.length ? slugs : [NO_PRODUCT]).map((slug) => ({ slug }));
}

function productPaths(slugs: StoreProduct["slugs"]): LocalizedPaths {
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      getPathname({
        locale,
        href: { pathname: "/products/[slug]", params: { slug: slugs[locale] } },
      }),
    ]),
  ) as LocalizedPaths;
}

async function load(params: Promise<{ locale: string; slug: string }>) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const product = await getPublishedProduct(locale, decodeURIComponent(slug));
  if (!product) notFound();
  return { locale, product };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/products/[slug]">): Promise<Metadata> {
  const { locale, product } = await load(params);
  const title = await pageTitle(locale, product.name, { override: product.seo.title });
  const description = metaDescription(product.seo.description, product.shortDescription);
  const paths = productPaths(product.slugs);
  // CA-7: the main photo, cropped to 1200×630; without photos, the brand image (opengraph-image).
  const photo = product.photos[0];
  const images = photo?.share
    ? [{ ...photo.share, alt: photo.image.alt || product.name }]
    : undefined;
  return {
    title,
    description: description ?? undefined,
    alternates: buildAlternates(locale, paths),
    ...(images && {
      openGraph: {
        type: "website",
        title,
        description: description ?? undefined,
        url: paths[locale],
        locale,
        images,
      },
      twitter: {
        card: "summary_large_image",
        title,
        description: description ?? undefined,
        images,
      },
    }),
  };
}

/** CA-3: only the sections with text, each one folded; INCI and allergens first (HU-3). */
async function ProductDetails({
  locale,
  details,
}: {
  locale: Locale;
  details: StoreProduct["details"];
}) {
  const t = await getTranslations({ locale, namespace: "Product" });
  const sections = (["inci", "allergens", "usage", "warnings", "pao", "certifications"] as const)
    .map((key) => ({ key, text: details[key]?.trim() }))
    .filter((section) => section.text);
  if (sections.length === 0) return null;
  return (
    <section aria-labelledby="details" className="flex flex-col gap-2">
      <h2 id="details" className="type-subtitle text-brand">
        {t("details")}
      </h2>
      {sections.map(({ key, text }) => (
        <details key={key} className="border-line group border-b">
          <summary className="text-ink flex min-h-11 cursor-pointer items-center font-semibold">
            {t(key)}
          </summary>
          <p className="type-body measure pb-4 whitespace-pre-line">{text}</p>
        </details>
      ))}
    </section>
  );
}

/** F-015 CA-5: what a pack contains, each product linked when it has a page of its own. */
async function PackContents({
  locale,
  contents,
}: {
  locale: Locale;
  contents: StoreProduct["contents"];
}) {
  if (contents.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "Product" });
  return (
    <section aria-labelledby="contents" className="flex flex-col gap-2">
      <h2 id="contents" className="type-subtitle text-brand">
        {t("contents")}
      </h2>
      <ul className="type-body flex list-none flex-col gap-1 p-0">
        {contents.map((line, i) => {
          const name = line.detail
            ? t("contentName", { name: line.name, detail: line.detail })
            : line.name;
          return (
            <li key={i}>
              {t("contentQuantity", { count: line.quantity })}{" "}
              {line.slug ? (
                <Link href={{ pathname: "/products/[slug]", params: { slug: line.slug } }}>
                  {name}
                </Link>
              ) : (
                name
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const ROOT_ID = "product";

/** The product page (F-022): gallery, variants, price, stock, purchase block and details. */
export default async function ProductPage({ params }: PageProps<"/[locale]/products/[slug]">) {
  const { locale, product } = await load(params);
  const [c, m, a, p] = await Promise.all([
    getTranslations({ locale: locale satisfies Locale, namespace: "Category" }),
    getTranslations({ locale, namespace: "Metadata" }),
    getTranslations({ locale, namespace: "Account" }),
    getTranslations({ locale, namespace: "Product" }),
  ]);
  const url = absoluteUrl(productPaths(product.slugs)[locale]);
  const current = defaultVariant(product.variants);
  const shown = current
    ? photosShown(
        product.photos.map((photo) => photo.variants),
        current.id,
      )
    : product.photos.map(() => true);

  return (
    <PageShell paths={productPaths(product.slugs)}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 py-8"
      >
        <JsonLd
          data={[
            productJsonLd({
              name: product.name,
              description: metaDescription(product.shortDescription),
              url,
              images: product.photos.flatMap((photo) => (photo.share ? [photo.share.url] : [])),
              brand: m("brand"),
              offers: product.variants.map((variant) => ({
                sku: variant.sku,
                price: variant.price.amount,
                available: variant.available,
                reservable: variant.reserveUntil !== null,
                url: `${url}?v=${encodeURIComponent(variant.sku)}`,
                priceValidUntil: variant.priceValidUntil,
              })),
            }),
            breadcrumbData(locale, c("home"), product.breadcrumbs, { name: product.name, url }),
          ]}
        />
        <Breadcrumbs
          label={c("breadcrumbs")}
          items={[
            { label: c("home"), href: "/" },
            ...product.breadcrumbs.map((crumb) => ({
              label: crumb.name,
              href: { pathname: "/[...path]" as const, params: { path: crumb.path } },
            })),
            { label: product.name },
          ]}
        />
        <article id={ROOT_ID} className="grid items-start gap-8 lg:grid-cols-2 lg:gap-12">
          {product.photos.length > 0 && (
            <ProductGallery
              locale={locale}
              name={product.name}
              photos={product.photos}
              shown={shown}
            />
          )}
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex items-start justify-between gap-4">
              <h1 className="type-title text-brand">{product.name}</h1>
              {/* F-034 CA-3 */}
              <WishButton
                product={product.id}
                locale={locale}
                label={a("wishLabel", { name: product.name })}
                className="shrink-0"
              />
            </div>
            {product.shortDescription && (
              <p className="type-body measure">{product.shortDescription}</p>
            )}
            <PackContents locale={locale} contents={product.contents} />
            {current && <PurchaseForm locale={locale} product={product} current={current} />}
            {/* F-063 CA-1: «Avísame» under the chosen variant when it is sold out and comes back. */}
            {current &&
              product.restockType === "replenishable" &&
              product.variants.map((variant) =>
                variant.available > 0 ? null : (
                  <div
                    key={variant.id}
                    data-panel={variant.id}
                    hidden={variant.id !== current.id}
                    className="-mt-2"
                  >
                    <NoticeButton
                      variant={variant.id}
                      locale={locale}
                      secondary={variant.reserveUntil !== null}
                      texts={{
                        ask: p("noticeAsk"),
                        asked: p("noticeAsked"),
                        cancel: p("noticeCancel"),
                        saved: p("noticeSaved"),
                        cancelled: p("noticeCancelled"),
                      }}
                    />
                  </div>
                ),
              )}
            {product.description && (
              <div className="type-body measure flex flex-col gap-4">
                <SafeRichText data={product.description} />
              </div>
            )}
            <ProductDetails locale={locale} details={product.details} />
          </div>
          {current && (
            <VariantPicker
              rootId={ROOT_ID}
              variants={product.variants.map(({ id, sku, values, available, reserveUntil }) => ({
                id,
                sku,
                values,
                available,
                reserveUntil,
              }))}
              options={product.options.map(({ attribute, values }) => ({
                attribute,
                values: values.map(({ code }) => ({ code })),
              }))}
            />
          )}
        </article>
      </main>
    </PageShell>
  );
}
