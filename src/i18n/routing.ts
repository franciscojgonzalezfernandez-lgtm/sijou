import { defineRouting } from "next-intl/routing";

import { defaultLocale, locales } from "./locales";

export const LOCALE_COOKIE = "NEXT_LOCALE";

export const routing = defineRouting({
  locales,
  defaultLocale,
  // F-003 CA-1: every public URL carries its language prefix.
  localePrefix: "always",
  // CA-3: the explicit choice wins over the browser. Only set when it differs from the browser.
  localeCookie: { name: LOCALE_COOKIE, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" },
  // hreflang comes from page metadata (src/i18n/alternates.ts), which knows translated DB slugs.
  alternateLinks: false,
  // Translated paths for fixed pages; dynamic pages build theirs from DB slugs.
  pathnames: {
    "/": "/",
    // F-004 CA-9: internal component catalogue, noindex.
    "/catalog": { en: "/catalog", de: "/katalog", es: "/catalogo" },
    // F-020 CA-5: throws on purpose, to test the error page.
    "/catalog/error": { en: "/catalog/error", de: "/katalog/fehler", es: "/catalogo/error" },
    // F-005 plan D-4: fails in the browser on purpose, only with OBSERVABILITY_TEST=on.
    "/catalog/client-error": {
      en: "/catalog/client-error",
      de: "/katalog/client-fehler",
      es: "/catalogo/error-cliente",
    },
    // F-020 D-1: fixed menu links. F-021 turns them into full product grids.
    "/products": { en: "/products", de: "/produkte", es: "/productos" },
    "/featured": { en: "/featured", de: "/highlights", es: "/destacados" },
    "/offers": { en: "/offers", de: "/angebote", es: "/ofertas" },
    // F-020 D-4: placeholders until F-023 (search), F-007/F-034 (account) and F-030 (cart).
    "/search": { en: "/search", de: "/suche", es: "/buscar" },
    "/account": { en: "/account", de: "/konto", es: "/cuenta" },
    // F-007: customer accounts.
    "/account/register": {
      en: "/account/register",
      de: "/konto/registrieren",
      es: "/cuenta/registro",
    },
    "/account/verify": { en: "/account/verify", de: "/konto/bestaetigen", es: "/cuenta/verificar" },
    "/account/forgot": {
      en: "/account/forgot",
      de: "/konto/passwort-vergessen",
      es: "/cuenta/recuperar",
    },
    "/account/reset": {
      en: "/account/reset",
      de: "/konto/neues-passwort",
      es: "/cuenta/nueva-contrasena",
    },
    "/cart": { en: "/cart", de: "/warenkorb", es: "/carrito" },
    // F-052
    "/contact": { en: "/contact", de: "/kontakt", es: "/contacto" },
    // F-032: the payment page and where a finished payment lands.
    "/checkout": { en: "/checkout", de: "/kasse", es: "/pago" },
    "/checkout/confirmation": {
      en: "/checkout/confirmation",
      de: "/kasse/bestaetigung",
      es: "/pago/confirmacion",
    },
    // F-041 CA-3: «Mis pedidos», reached with an order's secret link (the segments are also in
    // `MY_ORDERS_SEGMENT`, which the emails use without next-intl).
    "/my-orders/[token]": {
      en: "/my-orders/[token]",
      de: "/meine-bestellungen/[token]",
      es: "/mis-pedidos/[token]",
    },
    // F-042 plan D-12: pays an edit's difference (the segments are also in `PAY_SEGMENT`).
    "/pay/[token]": { en: "/pay/[token]", de: "/bezahlen/[token]", es: "/pagar/[token]" },
    // F-061 D-4: wait or cancel (the segments are also in `RESERVATION_SEGMENT`).
    "/reservation/[token]": {
      en: "/reservation/[token]",
      de: "/reservierung/[token]",
      es: "/reserva/[token]",
    },
    // F-010 D-3: translated segment, translated slug from the database.
    "/products/[slug]": {
      en: "/products/[slug]",
      de: "/produkte/[slug]",
      es: "/productos/[slug]",
    },
    // F-012 D-1: translated segment, translated slug from the database.
    "/collections/[slug]": {
      en: "/collections/[slug]",
      de: "/kollektionen/[slug]",
      es: "/colecciones/[slug]",
    },
    // F-021 CA-6, D-2: page 2, 3… of a listing; page 1 is the listing's own URL. Category pages
    // end in the same segment inside "/[...path]" ("/es/rostro/pagina/2").
    "/products/page/[page]": {
      en: "/products/page/[page]",
      de: "/produkte/seite/[page]",
      es: "/productos/pagina/[page]",
    },
    "/featured/page/[page]": {
      en: "/featured/page/[page]",
      de: "/highlights/seite/[page]",
      es: "/destacados/pagina/[page]",
    },
    "/collections/[slug]/page/[page]": {
      en: "/collections/[slug]/page/[page]",
      de: "/kollektionen/[slug]/seite/[page]",
      es: "/colecciones/[slug]/pagina/[page]",
    },
    // F-050 D-1: content pages, translated slug from the database.
    "/pages/[slug]": { en: "/pages/[slug]", de: "/seiten/[slug]", es: "/paginas/[slug]" },
    // F-051: the blog, its topics and its articles.
    "/blog": "/blog",
    "/blog/page/[page]": {
      en: "/blog/page/[page]",
      de: "/blog/seite/[page]",
      es: "/blog/pagina/[page]",
    },
    "/blog/topic/[slug]": {
      en: "/blog/topic/[slug]",
      de: "/blog/thema/[slug]",
      es: "/blog/tema/[slug]",
    },
    "/blog/topic/[slug]/page/[page]": {
      en: "/blog/topic/[slug]/page/[page]",
      de: "/blog/thema/[slug]/seite/[page]",
      es: "/blog/tema/[slug]/pagina/[page]",
    },
    "/blog/[slug]": "/blog/[slug]",
    // F-012/F-021 CA-1: category paths are the slugs of each level ("/es/rostro/cremas").
    "/[...path]": "/[...path]",
  },
});
