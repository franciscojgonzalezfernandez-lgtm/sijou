import { getTranslations } from "next-intl/server";
import type { ComponentProps, ReactNode } from "react";

import { ProductGrid } from "@/components/listing/product-grid";
import { buttonClasses } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { FIXED_PATHNAMES } from "@/domain/catalog/menu";
import type { LinkTarget } from "@/domain/home/link";
import type { Locale } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import type { HomeImage, HomeLink, HomeSection, HomeSlide } from "@/lib/home";

import { Carousel } from "./carousel";

type Href = ComponentProps<typeof Link>["href"];

function hrefOf(target: Exclude<LinkTarget, { kind: "url" }>): Href {
  switch (target.kind) {
    case "product":
      return { pathname: "/products/[slug]", params: { slug: target.slug } };
    case "category":
      return { pathname: "/[...path]", params: { path: target.path } };
    case "collection":
      return { pathname: "/collections/[slug]", params: { slug: target.slug } };
    case "page":
      return FIXED_PATHNAMES[target.page];
  }
}

/** A home page link (D-4): translated shop pages, or an external https address. */
function HomeAnchor({ link, className }: { link: HomeLink; className: string }) {
  if (link.target.kind === "url") {
    return (
      <a href={link.target.url} className={className} rel="noopener">
        {link.label}
      </a>
    );
  }
  return (
    <Link href={hrefOf(link.target)} className={className}>
      {link.label}
    </Link>
  );
}

/** The announcement bar's link uses the same targets. */
export { HomeAnchor };

/** Banner and text photos: half the 72rem page on wide screens, full width on phones. */
const HERO_SIZES = "(min-width: 72rem) 36rem, (min-width: 48rem) 50vw, 100vw";

function Photo({
  image,
  sizes,
  priority,
  className,
}: {
  image: HomeImage;
  sizes: string;
  priority: boolean;
  className: string;
}) {
  return (
    // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.src}
      srcSet={image.srcSet}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={image.alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding={priority ? "sync" : "async"}
      className={className}
    />
  );
}

function Slide({
  slide,
  index,
  total,
  label,
  role,
  first,
}: {
  slide: HomeSlide;
  index: number;
  total: number;
  label: string;
  role: string;
  first: boolean;
}) {
  const Heading = first && total === 1 ? "h1" : "h2";
  return (
    <div
      role="group"
      aria-roledescription={role}
      aria-label={label}
      className="w-full shrink-0 snap-start"
      data-slide-index={index}
      data-total={total}
    >
      <div className="page-gutter mx-auto grid w-full max-w-(--content-max) items-center gap-6 py-8 md:grid-cols-2 md:gap-10 md:py-14">
        <div className="slide-text flex min-w-0 flex-col gap-5">
          {/* Only German needs hyphens here: its compounds may not fit, Spanish words do. */}
          <Heading className="type-hero text-brand wrap-anywhere [&:lang(de)]:hyphens-auto">
            {slide.title}
          </Heading>
          {slide.text && <p className="type-body measure text-ink-muted">{slide.text}</p>}
          {slide.button && (
            <div>
              <HomeAnchor link={slide.button} className={buttonClasses("primary", "px-6")} />
            </div>
          )}
        </div>
        {slide.image && (
          <div className="slide-photo bg-surface -order-1 aspect-[4/3] overflow-hidden rounded-lg md:order-none">
            <Photo
              image={slide.image}
              sizes={HERO_SIZES}
              priority={first && index === 0}
              className="h-full w-full object-cover"
            />
          </div>
        )}
      </div>
    </div>
  );
}

async function HeroBanner({
  section,
  locale,
  first,
}: {
  section: Extract<HomeSection, { type: "hero" }>;
  locale: Locale;
  first: boolean;
}) {
  const t = await getTranslations({ locale, namespace: "Home" });
  const total = section.slides.length;
  const slides = section.slides.map((slide, index) => (
    <Slide
      key={slide.id}
      slide={slide}
      index={index}
      total={total}
      first={first}
      role={t("slideRole")}
      label={t("slideOf", { current: index + 1, total })}
    />
  ));
  return (
    <section
      aria-roledescription={total > 1 ? t("carouselRole") : undefined}
      aria-label={t("carousel")}
      className="pb-4"
    >
      {total > 1 ? (
        <Carousel
          count={total}
          labels={{
            pause: t("pause"),
            play: t("play"),
            goTo: section.slides.map((_, i) => t("goTo", { number: i + 1 })),
          }}
        >
          {slides}
        </Carousel>
      ) : (
        slides
      )}
    </section>
  );
}

function FeaturedGrid({
  id,
  title,
  locale,
  children,
  products,
}: {
  id: string;
  title: string;
  locale: Locale;
  children?: ReactNode;
  products: Extract<HomeSection, { type: "featuredProducts" }>["products"];
}) {
  const headingId = `home-${id}`;
  return (
    <section
      aria-labelledby={headingId}
      className="page-gutter mx-auto flex w-full max-w-(--content-max) flex-col gap-6 py-10"
    >
      <h2 id={headingId} className="type-title text-brand">
        {title}
      </h2>
      {children}
      <ProductGrid locale={locale} products={products} label={title} priority={false} />
    </section>
  );
}

function TextImage({
  section,
  first,
}: {
  section: Extract<HomeSection, { type: "textImage" }>;
  first: boolean;
}) {
  const Heading = first ? "h1" : "h2";
  return (
    <section className="page-gutter reveal mx-auto grid w-full max-w-(--content-max) items-center gap-6 py-10 md:grid-cols-2 md:gap-12">
      {section.image && (
        <div
          className={cx(
            "bg-surface aspect-[4/3] overflow-hidden rounded-lg",
            section.imageSide === "right" && "md:order-last",
          )}
        >
          <Photo
            image={section.image}
            sizes={HERO_SIZES}
            priority={first}
            className="reveal-media h-full w-full object-cover"
          />
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-4">
        <Heading className="type-title text-brand">{section.title}</Heading>
        {section.text && (
          <p className="type-body measure text-ink-muted whitespace-pre-line">{section.text}</p>
        )}
        {section.link && (
          <div>
            <HomeAnchor link={section.link} className={buttonClasses("secondary")} />
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The published home page (F-024 CA-1), block by block, all server-rendered. The page's `<h1>` is
 * the first block's heading when it has one that stays (a text block or a banner of one slide),
 * else a visually hidden title: a banner that turns hides its slides, and a title with them.
 */
export async function HomeSections({
  sections,
  locale,
}: {
  sections: HomeSection[];
  locale: Locale;
}) {
  const t = await getTranslations({ locale, namespace: "Home" });
  const [lead] = sections;
  const leadsWithHeading =
    lead?.type === "textImage" || (lead?.type === "hero" && lead.slides.length === 1);
  return (
    <>
      {!leadsWithHeading && <h1 className="sr-only">{t("shopTitle")}</h1>}
      {sections.map((section, index) => {
        const first = index === 0;
        switch (section.type) {
          case "hero":
            return <HeroBanner key={section.id} section={section} locale={locale} first={first} />;
          case "textImage":
            return <TextImage key={section.id} section={section} first={first} />;
          case "featuredProducts":
            return (
              <FeaturedGrid
                key={section.id}
                id={section.id}
                title={section.title}
                locale={locale}
                products={section.products}
              />
            );
          case "featuredCollection":
            return (
              <FeaturedGrid
                key={section.id}
                id={section.id}
                title={section.name}
                locale={locale}
                products={section.products}
              >
                {section.description && (
                  <p className="type-body measure text-ink-muted">{section.description}</p>
                )}
                <div>
                  <Link
                    href={{ pathname: "/collections/[slug]", params: { slug: section.slug } }}
                    className="text-accent-ink inline-flex min-h-11 items-center underline decoration-1 underline-offset-4 hover:decoration-2"
                  >
                    {t("viewCollection", { name: section.name })}
                  </Link>
                </div>
              </FeaturedGrid>
            );
        }
      })}
    </>
  );
}
