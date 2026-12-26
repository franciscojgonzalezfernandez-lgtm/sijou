import { NextResponse, type NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";

import messages from "../messages/en.json";
import { PAGE_SEGMENT, splitCategoryPage } from "./domain/catalog/listing";
import { reservedSegments } from "./domain/catalog/tree";
import { MY_ORDERS_SEGMENT, PAY_SEGMENT, isAccessToken } from "./domain/orders/lifecycle-emails";
import { RESERVATION_SEGMENT } from "./domain/orders/reservation-choices";
import { defaultLocale, isLocale, locales, type Locale } from "./i18n/locales";
import { routing } from "./i18n/routing";
import { adminLoginRedirect, SESSION_COOKIE } from "./lib/admin-gate";
import { isOutsideAdminVisit } from "./lib/admin-navigation";
import { isCategoryPath, movedCategoryPath } from "./lib/category-gate";
import { productRoute } from "./lib/product-gate";
import {
  collectionExists,
  currentSlug,
  orderLinkExists,
  paymentLinkExists,
  reservationLinkExists,
  pageExists,
  postExists,
  topicExists,
} from "./lib/slug-gate";

// F-003 CA-2, CA-3, CA-9: negotiate cookie → Accept-Language → EN and redirect unprefixed paths.
const intl = createMiddleware(routing);

// A language code we do not serve (`/fr`, `/pt-br/…`).
const LANGUAGE_PREFIX = /^[a-z]{2}(-[a-z]{2,4})?$/i;

/** A small 404 page in the default language, from the same messages as the shop's own. */
function notFoundPage(): NextResponse {
  const { title, description, backHome } = messages.NotFound;
  const html = `<!doctype html><html lang="${defaultLocale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><main><h1>${title}</h1><p>${description}</p><p><a href="/${defaultLocale}">${backHome}</a></p></main></body></html>`;
  return new NextResponse(html, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" },
  });
}

/** First segments of the shop's fixed pages, per language: never category paths. */
const FIXED_SEGMENTS = Object.fromEntries(
  locales.map((locale) => [locale, reservedSegments(routing.pathnames, locale).add("404")]),
) as Record<Locale, Set<string>>;

/** First segment of product pages, per language ("/es/productos/{slug}"). */
const PRODUCTS = Object.fromEntries(
  locales.map((locale) => [locale, routing.pathnames["/products"][locale].slice(1)]),
) as Record<Locale, string>;

/** First segment of collection pages, per language ("/es/colecciones/{slug}"). */
const COLLECTIONS = Object.fromEntries(
  locales.map((locale) => [
    locale,
    routing.pathnames["/collections/[slug]"][locale].split("/")[1] as string,
  ]),
) as Record<Locale, string>;

/** First segment of content pages, per language ("/es/paginas/{slug}"). */
const PAGES = Object.fromEntries(
  locales.map((locale) => [locale, routing.pathnames["/pages/[slug]"][locale].split("/")[1]]),
) as Record<Locale, string>;

/** Segments of the blog's pages and topics, per language ("/es/blog/tema/{slug}"). */
const BLOG_PAGE = Object.fromEntries(
  locales.map((locale) => [locale, routing.pathnames["/blog/page/[page]"][locale].split("/")[2]]),
) as Record<Locale, string>;
const BLOG_TOPIC = Object.fromEntries(
  locales.map((locale) => [locale, routing.pathnames["/blog/topic/[slug]"][locale].split("/")[2]]),
) as Record<Locale, string>;

/** Set by Next while an admin previews a draft; the page itself checks that it is genuine. */
const DRAFT_MODE_COOKIE = "__prerender_bypass";

const pathOf = (locale: Locale, segments: readonly string[]) =>
  `/${locale}/${segments.map(encodeURIComponent).join("/")}`;

/** F-025 CA-8: a permanent move, keeping the query (`?v=` of a product). */
function moved(request: NextRequest, pathname: string): NextResponse {
  const url = new URL(pathname, request.url);
  url.search = request.nextUrl.search;
  return NextResponse.redirect(url, 301);
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default async function proxy(request: NextRequest) {
  const [first = "", ...rest] = request.nextUrl.pathname.split("/").filter(Boolean);
  // The admin panel passes through here for two things only; next-intl never sees it.
  if (first === "admin") {
    const { method, headers, nextUrl } = request;
    // Without a session: a real redirect to the login (lib/admin-gate.ts).
    const login = adminLoginRedirect({
      method,
      pathname: nextUrl.pathname,
      search: nextUrl.search,
      hasSessionCookie: request.cookies.has(SESSION_COOKIE),
      isRsc: headers.has("rsc"),
    });
    if (login) return NextResponse.redirect(new URL(login, request.url), 307);
    // Opened from a link on another site (lib/admin-navigation.ts).
    if (!isOutsideAdminVisit({ method, pathname: nextUrl.pathname, headers })) {
      return NextResponse.next();
    }
    const asTyped = new Headers(headers);
    asTyped.set("sec-fetch-site", "none");
    return NextResponse.next({ request: { headers: asTyped } });
  }
  // F-003: an unsupported language answers 404 at once. Redirected to `/en/fr`, it would reach the
  // category route (F-012), whose not-found page streams with a 200 on its first visit.
  if (LANGUAGE_PREFIX.test(first) && !isLocale(first)) return notFoundPage();
  // F-020 D-5: anything else under a language is a category path; one that does not exist gets
  // the shop's 404 page with a real 404 status, before the category page starts streaming.
  // F-021 D-2: a category page ends in the page segment ("/es/rostro/pagina/2").
  if (isLocale(first) && rest[0] !== undefined && !FIXED_SEGMENTS[first].has(rest[0])) {
    const split = splitCategoryPage(rest.map(decoded), first);
    if (!split || !(await isCategoryPath(first, split.path))) {
      // F-025 CA-8: a path with an old slug at any level moves to the category's current one.
      const path = split && (await movedCategoryPath(first, split.path));
      if (split && path) {
        const page = split.page > 1 ? [PAGE_SEGMENT[first], String(split.page)] : [];
        return moved(request, pathOf(first, [...path, ...page]));
      }
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-022 D-4: an unknown or hidden product is a real 404; an archived one moves (301) to its
  // main category, or to «Todos los productos».
  if (isLocale(first) && rest.length === 2 && rest[0] === PRODUCTS[first]) {
    const slug = decoded(rest[1] as string);
    if (slug !== PAGE_SEGMENT[first]) {
      const route = await productRoute(first, slug);
      if (route.kind === "missing") {
        // F-025 CA-8: an old slug moves (one hop) to the product's current URL, which the next
        // request checks like any other.
        const current = await currentSlug("product", first, slug);
        if (current) return moved(request, pathOf(first, [PRODUCTS[first], current]));
        return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
      }
      if (route.kind === "moved") {
        const target = route.category
          ? `/${first}/${route.category.map(encodeURIComponent).join("/")}`
          : `/${first}/${PRODUCTS[first]}`;
        return NextResponse.redirect(new URL(target, request.url), 301);
      }
    }
  }
  // F-025 CA-8: a collection's old slug moves to its current one (pages 2… keep their number);
  // a slug that never was a collection's is a real 404.
  if (isLocale(first) && rest.length >= 2 && rest[0] === COLLECTIONS[first]) {
    const slug = decoded(rest[1] as string);
    if (!(await collectionExists(first, slug))) {
      const current = await currentSlug("collection", first, slug);
      if (current) {
        return moved(
          request,
          pathOf(first, [COLLECTIONS[first], current, ...rest.slice(2).map(decoded)]),
        );
      }
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-041 D-4: «Mis pedidos» exists only behind a secret some order has; anything else under it
  // is a real 404.
  if (isLocale(first) && rest[0] === MY_ORDERS_SEGMENT[first]) {
    const token = rest[1];
    if (rest.length !== 2 || !isAccessToken(token) || !(await orderLinkExists(token))) {
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-042 plan D-12: the same for a payment link.
  if (isLocale(first) && rest[0] === PAY_SEGMENT[first]) {
    const token = rest[1];
    if (rest.length !== 2 || !isAccessToken(token) || !(await paymentLinkExists(token))) {
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-061 D-4: and for the choice of an overdue reservation.
  if (isLocale(first) && rest[0] === RESERVATION_SEGMENT[first]) {
    const token = rest[1];
    if (rest.length !== 2 || !isAccessToken(token) || !(await reservationLinkExists(token))) {
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-050: an unknown or unpublished page is a real 404 and an old slug moves to the current one,
  // except while an admin previews a draft (CA-6).
  if (isLocale(first) && rest[0] === PAGES[first] && !request.cookies.has(DRAFT_MODE_COOKIE)) {
    const slug = decoded(rest[1] ?? "");
    if (rest.length !== 2 || !(await pageExists(first, slug))) {
      const current = rest.length === 2 ? await currentSlug("page", first, slug) : null;
      if (current) return moved(request, pathOf(first, [PAGES[first], current]));
      return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
    }
  }
  // F-051: an unknown, unpublished or not yet due article or topic is a real 404, and an old
  // slug moves to the current one, except while an admin previews a draft.
  if (isLocale(first) && rest[0] === "blog" && !request.cookies.has(DRAFT_MODE_COOKIE)) {
    const [, second, third] = rest.map(decoded);
    if (second !== undefined && second !== BLOG_PAGE[first]) {
      const topic = second === BLOG_TOPIC[first];
      const slug = (topic ? third : second) ?? "";
      const kind = topic ? "topic" : "post";
      const size = topic ? (rest.length === 3 || rest.length === 5 ? rest.length : 0) : 2;
      const exists = topic ? topicExists : postExists;
      if (rest.length !== size || !(await exists(first, slug))) {
        const current = rest.length === size ? await currentSlug(kind, first, slug) : null;
        if (current) {
          const head = topic ? ["blog", BLOG_TOPIC[first], current] : ["blog", current];
          return moved(request, pathOf(first, [...head, ...rest.slice(head.length).map(decoded)]));
        }
        return NextResponse.rewrite(new URL(`/${first}/404`, request.url));
      }
    }
  }
  return intl(request);
}

export const config = {
  // Everything except the API, Next/Vercel internals, files with an extension and the generated
  // icons (F-004 CA-10) and share image (F-025 CA-7), which have no extension in their URL.
  matcher: ["/((?!api|_next|_vercel|icon|apple-icon|opengraph-image|.*\\..*).*)"],
};
