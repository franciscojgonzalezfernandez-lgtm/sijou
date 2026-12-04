import { NextResponse, type NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";

import messages from "../messages/en.json";
import { PAGE_SEGMENT, splitCategoryPage } from "./domain/catalog/listing";
import { reservedSegments } from "./domain/catalog/tree";
import { defaultLocale, isLocale, locales, type Locale } from "./i18n/locales";
import { routing } from "./i18n/routing";
import { adminLoginRedirect, SESSION_COOKIE } from "./lib/admin-gate";
import { isCategoryPath } from "./lib/category-gate";
import { productRoute } from "./lib/product-gate";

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

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default async function proxy(request: NextRequest) {
  const [first = "", ...rest] = request.nextUrl.pathname.split("/").filter(Boolean);
  // The admin panel only passes through here for the login redirect; next-intl never sees it.
  if (first === "admin") {
    const target = adminLoginRedirect({
      method: request.method,
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      hasSessionCookie: request.cookies.has(SESSION_COOKIE),
      isRsc: request.headers.has("rsc"),
    });
    return target ? NextResponse.redirect(new URL(target, request.url), 307) : NextResponse.next();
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
  return intl(request);
}

export const config = {
  // Everything except the API, Next/Vercel internals, files with an extension and the generated
  // icons (F-004 CA-10), which have no extension in their URL. The admin panel comes through only
  // for the login redirect (`admin-gate.ts`).
  matcher: ["/((?!api|_next|_vercel|icon|apple-icon|.*\\..*).*)"],
};
