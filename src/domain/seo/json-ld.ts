/** F-025 CA-6 (plan D-5): schema.org objects for Google's rich results. */

export type Thing = Record<string, unknown>;

export interface OfferInput {
  sku: string;
  /** CHF the customer pays now (with the promotion). */
  price: number;
  /** Units that can be sold now. */
  available: number;
  /** F-060: sold out but can be reserved. */
  reservable?: boolean;
  /** The product page with this variant chosen. */
  url: string;
  /** ISO end of the promotion that sets `price`, if any. */
  priceValidUntil?: string | null;
}

export interface ProductInput {
  name: string;
  description: string | null;
  url: string;
  images: readonly string[];
  brand: string;
  offers: readonly OfferInput[];
}

const SCHEMA = "https://schema.org";

/** Edge case of the spec: no stock is `OutOfStock`, or `BackOrder` when it can be reserved. */
export function availability(offer: Pick<OfferInput, "available" | "reservable">): string {
  if (offer.available > 0) return `${SCHEMA}/InStock`;
  return offer.reservable ? `${SCHEMA}/BackOrder` : `${SCHEMA}/OutOfStock`;
}

/** `Product` with one `Offer` per active variant, in CHF. */
export function productJsonLd(input: ProductInput): Thing {
  return {
    "@context": SCHEMA,
    "@type": "Product",
    name: input.name,
    ...(input.description && { description: input.description }),
    url: input.url,
    ...(input.images.length > 0 && { image: [...input.images] }),
    brand: { "@type": "Brand", name: input.brand },
    offers: input.offers.map((offer) => ({
      "@type": "Offer",
      sku: offer.sku,
      url: offer.url,
      price: offer.price.toFixed(2),
      priceCurrency: "CHF",
      availability: availability(offer),
      itemCondition: `${SCHEMA}/NewCondition`,
      ...(offer.priceValidUntil && { priceValidUntil: offer.priceValidUntil.slice(0, 10) }),
    })),
  };
}

/** `BreadcrumbList` from the home page down to the current page. */
export function breadcrumbJsonLd(items: readonly { name: string; url: string }[]): Thing {
  return {
    "@context": SCHEMA,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** F-050 CA-4: `FAQPage` with every question and its answer in plain text. */
export function faqJsonLd(questions: readonly { question: string; answer: string }[]): Thing {
  return {
    "@context": SCHEMA,
    "@type": "FAQPage",
    mainEntity: questions.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

/** `Organization` and `WebSite` with the search box, for the home page. */
/** F-051 CA-6: a blog article. Dates as ISO strings, the image as an absolute URL. */
export function articleJsonLd(input: {
  headline: string;
  description: string | null;
  url: string;
  image: string | null;
  datePublished: string;
  dateModified: string;
  author: string;
  publisher: string;
  inLanguage: string;
}): Thing {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.headline,
    ...(input.description ? { description: input.description } : {}),
    mainEntityOfPage: input.url,
    url: input.url,
    ...(input.image ? { image: [input.image] } : {}),
    datePublished: input.datePublished,
    dateModified: input.dateModified,
    author: { "@type": "Person", name: input.author },
    publisher: { "@type": "Organization", name: input.publisher },
    inLanguage: input.inLanguage,
  };
}

export function siteJsonLd(input: {
  name: string;
  url: string;
  logo: string;
  /** Search URL with `{search_term_string}` where the query goes. */
  searchUrl: string;
}): Thing[] {
  return [
    {
      "@context": SCHEMA,
      "@type": "Organization",
      name: input.name,
      url: input.url,
      logo: input.logo,
    },
    {
      "@context": SCHEMA,
      "@type": "WebSite",
      name: input.name,
      url: input.url,
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: input.searchUrl },
        "query-input": "required name=search_term_string",
      },
    },
  ];
}

/** JSON for a `<script>`: `<` escaped so no text can close the tag. */
export function serializeJsonLd(data: Thing | Thing[]): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
