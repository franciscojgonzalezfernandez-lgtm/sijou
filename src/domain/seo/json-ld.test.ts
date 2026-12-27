import { describe, expect, it } from "vitest";

import { richResultProblems } from "../../../e2e/rich-results";

import {
  availability,
  articleJsonLd,
  breadcrumbJsonLd,
  faqJsonLd,
  productJsonLd,
  serializeJsonLd,
  siteJsonLd,
} from "./json-ld";

describe("availability", () => {
  it("CA-6: in stock, sold out, or back order when it can be reserved", () => {
    expect(availability({ available: 3 })).toBe("https://schema.org/InStock");
    expect(availability({ available: 0 })).toBe("https://schema.org/OutOfStock");
    expect(availability({ available: 0, reservable: true })).toBe("https://schema.org/BackOrder");
  });
});

describe("articleJsonLd", () => {
  const base = {
    headline: "Aceite de lavanda",
    url: "https://sijou.ch/es/blog/lavanda",
    datePublished: "2026-12-01T08:00:00.000Z",
    dateModified: "2026-12-02T08:00:00.000Z",
    author: "Sijôu",
    publisher: "Sijôu",
    inLanguage: "es",
  };
  it("F-051 CA-6: the article with its dates, author and image", () => {
    expect(
      articleJsonLd({ ...base, description: "Calma.", image: "https://sijou.ch/a.webp" }),
    ).toMatchObject({
      "@type": "Article",
      description: "Calma.",
      image: ["https://sijou.ch/a.webp"],
      author: { "@type": "Person", name: "Sijôu" },
    });
    const bare = articleJsonLd({ ...base, description: null, image: null });
    expect(bare).not.toHaveProperty("image");
    expect(bare).not.toHaveProperty("description");
  });
});

describe("faqJsonLd", () => {
  it("F-050 CA-4: every question with its accepted answer", () => {
    expect(faqJsonLd([{ question: "¿Enviáis?", answer: "Sí." }])).toEqual({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "¿Enviáis?",
          acceptedAnswer: { "@type": "Answer", text: "Sí." },
        },
      ],
    });
  });
});

describe("productJsonLd", () => {
  const base = {
    name: "Crema de lavanda",
    description: "Hidratante.",
    url: "https://x.test/es/productos/crema",
    images: ["https://x.test/a.jpg"],
    brand: "Sijôu",
  };

  it("CA-6: a Product with one Offer per variant, in CHF", () => {
    const data = productJsonLd({
      ...base,
      offers: [
        { sku: "A-50", price: 24.9, available: 2, url: `${base.url}?v=1` },
        {
          sku: "A-100",
          price: 33.9,
          available: 0,
          url: `${base.url}?v=2`,
          priceValidUntil: "2026-12-31T22:59:00.000Z",
        },
      ],
    });
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@type": "Product",
      name: "Crema de lavanda",
      description: "Hidratante.",
      url: base.url,
      image: ["https://x.test/a.jpg"],
      brand: { "@type": "Brand", name: "Sijôu" },
      offers: [
        {
          "@type": "Offer",
          sku: "A-50",
          url: `${base.url}?v=1`,
          price: "24.90",
          priceCurrency: "CHF",
          availability: "https://schema.org/InStock",
          itemCondition: "https://schema.org/NewCondition",
        },
        {
          "@type": "Offer",
          sku: "A-100",
          url: `${base.url}?v=2`,
          price: "33.90",
          priceCurrency: "CHF",
          availability: "https://schema.org/OutOfStock",
          itemCondition: "https://schema.org/NewCondition",
          priceValidUntil: "2026-12-31",
        },
      ],
    });
  });

  it("leaves out an empty description and no photos", () => {
    const data = productJsonLd({ ...base, description: null, images: [], offers: [] });
    expect(data).not.toHaveProperty("description");
    expect(data).not.toHaveProperty("image");
  });
});

describe("breadcrumbJsonLd", () => {
  it("CA-6: numbered from 1", () => {
    expect(
      breadcrumbJsonLd([
        { name: "Inicio", url: "https://x.test/es" },
        { name: "Rostro", url: "https://x.test/es/rostro" },
      ]),
    ).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Inicio", item: "https://x.test/es" },
        { "@type": "ListItem", position: 2, name: "Rostro", item: "https://x.test/es/rostro" },
      ],
    });
  });
});

describe("siteJsonLd", () => {
  it("CA-6: Organization and WebSite with a search box", () => {
    const [organization, website] = siteJsonLd({
      name: "Sijôu",
      url: "https://x.test/es",
      logo: "https://x.test/icon",
      searchUrl: "https://x.test/es/buscar?q={search_term_string}",
    });
    expect(organization).toMatchObject({ "@type": "Organization", logo: "https://x.test/icon" });
    expect(website).toMatchObject({
      "@type": "WebSite",
      potentialAction: {
        "@type": "SearchAction",
        target: { urlTemplate: "https://x.test/es/buscar?q={search_term_string}" },
        "query-input": "required name=search_term_string",
      },
    });
  });
});

describe("serializeJsonLd", () => {
  it("escapes < so no text closes the script tag", () => {
    const json = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});

// F-071 CA-7: the check the E2E tests run on the real pages, against what these builders make.
describe("richResultProblems", () => {
  const offer = {
    sku: "A",
    price: 24.9,
    available: 1,
    url: "https://sijou.ch/es/productos/crema?v=A",
  };
  const product = {
    name: "Crema",
    description: null,
    url: "https://sijou.ch/es/productos/crema",
    images: ["https://sijou.ch/crema.webp"],
    brand: "Sijôu",
    offers: [offer],
  };
  const article = {
    headline: "Lavanda",
    description: null,
    url: "https://sijou.ch/es/blog/lavanda",
    image: "https://sijou.ch/a.webp",
    datePublished: "2026-12-01T08:00:00.000Z",
    dateModified: "2026-12-02T08:00:00.000Z",
    author: "Sijôu",
    publisher: "Sijôu",
    inLanguage: "es",
  };

  it("F-071 CA-7: accepts what the shop publishes", () => {
    for (const thing of [
      productJsonLd(product),
      articleJsonLd(article),
      faqJsonLd([{ question: "¿Enviáis?", answer: "Sí." }]),
      breadcrumbJsonLd([{ name: "Inicio", url: "https://sijou.ch/es" }]),
    ])
      expect(richResultProblems(thing)).toEqual([]);
  });

  it("F-071 CA-7: names what Google would reject", () => {
    expect(
      richResultProblems(
        productJsonLd({ ...product, images: [], offers: [{ ...offer, price: 0, url: "/es" }] }),
      ),
    ).toEqual([
      "Product: no image",
      "Product.offers[0]: url is relative",
      "Product.offers[0]: price is not positive",
    ]);
    expect(richResultProblems(productJsonLd({ ...product, offers: [] }))).toEqual([
      "Product: no offers",
    ]);
    expect(
      richResultProblems(articleJsonLd({ ...article, image: null, datePublished: "ayer" })),
    ).toEqual(["Article: no image", "Article: datePublished is not a date"]);
    expect(richResultProblems(faqJsonLd([{ question: "¿Enviáis?", answer: "" }]))).toEqual([
      "FAQPage.mainEntity[0]: no answer",
    ]);
    expect(richResultProblems(breadcrumbJsonLd([{ name: "", url: "/es" }]))).toEqual([
      "BreadcrumbList.itemListElement[0]: no name",
      "BreadcrumbList.itemListElement[0]: item is relative",
    ]);
  });
});
