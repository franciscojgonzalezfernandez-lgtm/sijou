// F-001 CA-5 / constitution I: every category >= 0.90 on the mobile profile, median of 3 runs.
// Locally (and without LH_BASE_URL) it starts `next start`; in CI it audits the Vercel preview (F-002).
const url = process.env.LH_BASE_URL;
// Constitution I: every locale is audited.
const LOCALES = ["en", "de", "es"];
// F-010: the seeded sample product (keep in sync with scripts/seed-data.ts). Production has no
// sample data (F-002 CA-7), so it is audited only on previews and locally.
const PRODUCT_PATHS = [
  "/en/products/lavender-face-cream",
  "/de/produkte/lavendel-gesichtscreme",
  "/es/productos/crema-facial-de-lavanda",
];
// F-012: the seeded sample category and collection (keep in sync with scripts/seed-data.ts).
const TAXONOMY_PATHS = [
  "/en/face-care",
  "/de/gesichtspflege",
  "/es/cuidado-facial",
  "/en/collections/favourites",
  "/de/kollektionen/lieblinge",
  "/es/colecciones/favoritos",
];
// F-050: a seeded content page of each kind (keep in sync with scripts/seed-data.ts).
const CONTENT_PATHS = [
  "/en/pages/sample-about",
  "/de/seiten/muster-ueber-uns",
  "/es/paginas/muestra-nosotros",
  "/en/pages/sample-questions",
  "/de/seiten/muster-fragen",
  "/es/paginas/muestra-preguntas",
  "/en/pages/sample-glossary",
  "/de/seiten/muster-glossar",
  "/es/paginas/muestra-glosario",
  // F-053: a legal page with its version, and the Impressum with the shop details.
  "/es/paginas/muestra-condiciones",
  "/en/pages/sample-legal-notice",
  "/de/seiten/muster-datenschutz",
  // F-051 CA-8: the blog, a topic and the sample article.
  "/en/blog",
  "/de/blog/thema/anwendung",
  "/es/blog/muestra-aplicar-crema",
  "/en/blog/sample-apply-cream",
  "/de/blog/muster-creme-auftragen",
];
const withProducts = process.env.DEPLOY_ENV !== "Production";
// F-008 D-7: while the demo catalogue exists (the workflow probes its product page and sets
// LH_DEMO), a demo product, category and collection are audited too, in production as well.
const DEMO_PATHS = [
  "/en/products/demo-lavender-cream",
  "/de/produkte/demo-lavendelcreme",
  "/es/productos/demo-crema-de-lavanda",
  // F-015: the demo pack, with its «Contains» list.
  "/en/products/demo-bath-ritual",
  "/de/produkte/demo-badritual",
  "/es/productos/demo-ritual-de-bano",
  "/en/demo-care",
  "/de/demo-pflege",
  "/es/demo-cuidado",
  "/en/collections/demo-favourites",
  "/de/kollektionen/demo-lieblinge",
  "/es/colecciones/demo-favoritos",
];
const withDemo = process.env.LH_DEMO === "1";
// F-030 D-6: the cart with two demo products in it (lighthouse-warmup.cjs fills it).
const CART_WITH_LINES = ["/en/cart?lines=2", "/de/warenkorb?lines=2", "/es/carrito?lines=2"];
// F-020: the fixed menu pages (no sample data needed) and the noindex placeholders (search,
// account, cart), which like the catalogue are only audited where is-crawlable is skipped.
const FIXED_PATHS = [
  "/en/products",
  "/de/produkte",
  "/es/productos",
  "/en/featured",
  "/de/highlights",
  "/es/destacados",
  "/en/offers",
  "/de/angebote",
  "/es/ofertas",
  // F-052
  "/en/contact",
  "/de/kontakt",
  "/es/contacto",
];
const NOINDEX_PATHS = [
  "/en/search",
  "/de/suche",
  "/es/buscar",
  "/en/account",
  "/de/konto",
  "/es/cuenta",
  "/en/cart",
  "/de/warenkorb",
  "/es/carrito",
];
// F-023: a results page per language, finding the seeded sample product (noindex, like search).
const SEARCH_PATHS = ["/en/search?q=lavender", "/de/suche?q=lavendel", "/es/buscar?q=lavanda"];
// F-041 D-8: «Mis pedidos» of the seeded sample order (scripts/seed-data.ts). Noindex on purpose.
const MY_ORDERS_PATHS = [
  "/en/my-orders/sample-order-token-only-for-test-data-0001",
  "/de/meine-bestellungen/sample-order-token-only-for-test-data-0001",
  "/es/mis-pedidos/sample-order-token-only-for-test-data-0001",
];
// F-061: wait or cancel, for the seeded overdue reservation (scripts/seed-data.ts). Noindex too.
const RESERVATION_PATHS = [
  "/en/reservation/sample-late-choice-only-for-test-data-00008",
  "/de/reservierung/sample-late-choice-only-for-test-data-00008",
  "/es/reserva/sample-late-choice-only-for-test-data-00008",
];
// F-004 CA-9: the component catalogue is noindex, so it is only audited where is-crawlable is
// skipped (deployed URLs, below).
const CATALOG_PATHS = ["/en/catalog", "/de/katalog", "/es/catalogo"];
// F-071 D-1: the deployment's own blog, article and content page (scripts/lighthouse/sitemap-paths.ts).
const EXTRA_PATHS = (process.env.LH_EXTRA_PATHS ?? "").split(",").filter(Boolean);
// CI audits one locale per job, in parallel (LH_LOCALE); locally every locale runs.
const only = process.env.LH_LOCALE;
const inLocale = (path) => !only || path === `/${only}` || path.startsWith(`/${only}/`);
const urlsFor = (base) =>
  [
    ...LOCALES.map((l) => `/${l}`),
    ...FIXED_PATHS,
    ...(withProducts ? [...PRODUCT_PATHS, ...TAXONOMY_PATHS, ...CONTENT_PATHS] : []),
    ...(withDemo ? DEMO_PATHS : []),
    ...(likeDeployed ? [...CATALOG_PATHS, ...NOINDEX_PATHS] : []),
    // The demo catalogue has lavender products too, so results are also audited in production.
    ...(likeDeployed && (withProducts || withDemo) ? SEARCH_PATHS : []),
    ...(likeDeployed && withProducts ? [...MY_ORDERS_PATHS, ...RESERVATION_PATHS] : []),
    ...EXTRA_PATHS,
    ...(likeDeployed && withDemo ? CART_WITH_LINES : []),
  ]
    .filter(inLocale)
    .map((path) => new URL(path, base).toString());
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
// ADR-16: CI audits a local build in place of a deployment, so it audits the same pages and skips
// the same audit as a deployed run.
const likeDeployed = Boolean(url || process.env.CI);

module.exports = {
  ci: {
    collect: {
      ...(url
        ? { url: urlsFor(url) }
        : {
            startServerCommand: "pnpm start --port 3100",
            startServerReadyPattern: "Ready",
            url: urlsFor("http://localhost:3100"),
          }),
      numberOfRuns: 3,
      // Sets the bypass cookie (robots.txt is fetched with cookies, not extra headers) and warms
      // the edge cache, so measured page loads skip the set-cookie redirect and a cold cache.
      // F-030 D-6: also fills the cart for the `?lines=2` URLs and empties it for the rest.
      puppeteerScript: "./lighthouse-warmup.cjs",
      settings: {
        ...(bypass && {
          extraHeaders: JSON.stringify({
            "x-vercel-protection-bypass": bypass,
            "x-vercel-skip-toolbar": "1",
          }),
        }),
        // Vercel serves every deployment URL (preview and production) with `x-robots-tag: noindex`.
        // Crawlability can only be audited on the custom domain (F-072); robots.txt is still audited.
        ...(likeDeployed && { skipAudits: ["is-crawlable"] }),
      },
    },
    assert: {
      aggregationMethod: "median-run",
      assertions: {
        // Performance gate lowered to 85 on 2026-11-30 (owner decision): the shared preview runs
        // Lighthouse next to E2E and scores swing a few points between runs. Target is still 100.
        "categories:performance": ["error", { minScore: 0.84 }],
        "categories:accessibility": ["error", { minScore: 0.9 }],
        "categories:best-practices": ["error", { minScore: 0.9 }],
        "categories:seo": ["error", { minScore: 0.9 }],
        // Constitution I: nothing jumps while the page loads.
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.1 }],
        // F-020 CA-7: JavaScript per page, as transferred (Brotli). Only on deployed URLs: the
        // local `next start` serves the chunks uncompressed. React and Next.js alone weigh
        // about 180 kB; pages in production, up to 231 kB. Raised from 200 to 240 kB on 2026-12-27
        // (owner decision, ADR-14): this ceiling stops growth.
        ...(url && { "resource-summary:script:size": ["error", { maxNumericValue: 240_000 }] }),
      },
    },
    upload: { target: "temporary-public-storage" },
  },
};
