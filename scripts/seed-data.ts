/** Sample catalog for previews and local runs (F-010). Shared by the seed, E2E and Lighthouse. */
/**
 * F-007: the test customer the E2E tests sign in as (never in production). F-034: the sample
 * order is paid with this email, so the account shows a history.
 */
export const SEED_CUSTOMER_EMAIL = "sample-customer@example.com";

export const SEED_SKU = "SEED-LAV-50";

/**
 * F-041 D-8: the sample order of previews, CI and local runs, and the secret of its «Mis pedidos»
 * link. Known on purpose (Lighthouse and E2E open that page) and never seeded in production.
 */
export const SEED_ORDER_NUMBER = "SJ-0000-000001";
export const SEED_ORDER_TOKEN = "sample-order-token-only-for-test-data-0001";

/**
 * F-044: a delivered order to Germany whose sale took real stock, for the exchanges E2E test.
 * Never seeded in production.
 */
export const SEED_EXCHANGE_ORDER_NUMBER = "SJ-0000-000002";

/** F-042: a paid order, not shipped yet, for the order-edit E2E test. Never seeded in production. */
export const SEED_EDIT_ORDER_NUMBER = "SJ-0000-000003";

/**
 * F-042 plan D-12, D-15: an older order of the test customer with the pending payment of an edit,
 * for the payment page and the account. Never seeded in production.
 */
export const SEED_PAYMENT_ORDER_NUMBER = "SJ-0000-000004";
export const SEED_PAYMENT_TOKEN = "sample-payment-token-only-for-test-data-004";
export const SEED_PAYMENT_AMOUNT = 1250;

/**
 * F-062: reservations that wait forever, for the panel's E2E test. Their product is a draft that
 * no test gives stock to. Never seeded in production.
 */
export const seedReservations = {
  slug: "muestra-de-reservas",
  name: "Muestra de reservas",
  /** Two reservations: one overdue, one at risk. */
  busy: { sku: "SEED-RES-50", size: "50 ml" },
  /** One newer reservation of more units, with time ahead. */
  large: { sku: "SEED-RES-100", size: "100 ml" },
  orders: { overdue: "SJ-0000-000005", atRisk: "SJ-0000-000006", onTime: "SJ-0000-000007" },
} as const;

/**
 * F-061: the test customer's reservation past its date, with the secret of its choice's page.
 * The tests open it and never confirm. Never seeded in production.
 */
export const SEED_LATE_ORDER_NUMBER = "SJ-0000-000008";
export const SEED_LATE_TOKEN = "sample-late-choice-only-for-test-data-00008";

/**
 * F-061: two reservations past their date for each run of the E2E test (device and retry), which
 * chooses for real: one is cancelled and refunded, the other waits. Both paid with store credit,
 * so the refund needs no Stripe. A product each, so that no run touches another's queue.
 */
export const LATE_DAY = "2026-02-01";
export const LATE_PROJECTS = ["mobile-chrome", "mobile-safari", "desktop-chrome"] as const;
export const lateSample = (project: string, retry: number) => ({
  slug: `muestra-vencida-${project}-${retry}`,
  sku: `SEED-LATE-${project}-${retry}`.toUpperCase(),
  name: `Muestra vencida ${project} ${retry}`,
  cancel: `sample-late-cancel-${project}-${retry}@example.com`,
  wait: `sample-late-wait-${project}-${retry}@example.com`,
});
/** The first is the test customer's (`SEED_LATE_ORDER_NUMBER`). */
export const lateSamples = [
  lateSample("cuenta", 0),
  ...LATE_PROJECTS.flatMap((project) => [0, 1].map((retry) => lateSample(project, retry))),
];

export const seedProduct = {
  slug: { es: "crema-facial-de-lavanda", en: "lavender-face-cream", de: "lavendel-gesichtscreme" },
  name: { es: "Crema facial de lavanda", en: "Lavender face cream", de: "Lavendel-Gesichtscreme" },
  shortDescription: {
    es: "Crema ligera de lavanda para todo tipo de piel.",
    en: "A light lavender cream for every skin type.",
    de: "Leichte Lavendelcreme für jeden Hauttyp.",
  },
  description: {
    es: "Elaborada a mano en pequeños lotes con aceites vegetales y lavanda.",
    en: "Handmade in small batches with plant oils and lavender.",
    de: "In kleinen Chargen von Hand mit Pflanzenölen und Lavendel hergestellt.",
  },
  usage: {
    es: "Aplicar por la mañana y por la noche sobre la piel limpia.",
    en: "Apply morning and evening to clean skin.",
    de: "Morgens und abends auf die gereinigte Haut auftragen.",
  },
  pao: { es: "12 meses", en: "12 months", de: "12 Monate" },
  alt: {
    es: "Tarro de crema facial de lavanda sobre fondo claro",
    en: "Jar of lavender face cream on a light background",
    de: "Tiegel Lavendel-Gesichtscreme vor hellem Hintergrund",
  },
  category: { es: "Cuidado facial", en: "Face care", de: "Gesichtspflege" },
  price: 24.9,
} as const;

/** Storefront path of the sample product in each language (F-010 D-3). */
export const seedProductPaths = {
  en: `/en/products/${seedProduct.slug.en}`,
  de: `/de/produkte/${seedProduct.slug.de}`,
  es: `/es/productos/${seedProduct.slug.es}`,
} as const;

/** F-012: the sample category (published by the seed), a subcategory and a collection. */
export const seedTaxonomy = {
  category: {
    slug: { es: "cuidado-facial", en: "face-care", de: "gesichtspflege" },
    description: {
      es: "Cremas y aceites para cuidar el rostro cada día.",
      en: "Creams and oils to care for your face every day.",
      de: "Cremes und Öle für die tägliche Gesichtspflege.",
    },
  },
  subcategory: {
    name: { es: "Cremas", en: "Creams", de: "Cremes" },
    slug: { es: "cremas", en: "creams", de: "cremes" },
  },
  collection: {
    name: { es: "Favoritos", en: "Favourites", de: "Lieblinge" },
    slug: { es: "favoritos", en: "favourites", de: "lieblinge" },
    description: {
      es: "Los productos que más nos piden.",
      en: "The products people ask for most.",
      de: "Die Produkte, nach denen am meisten gefragt wird.",
    },
  },
} as const;

/** F-050: one published page of each kind, and an ingredient for the glossary. */
export const seedPages = {
  about: {
    name: { es: "Sobre nosotros (muestra)", en: "About us (sample)", de: "Über uns (Muster)" },
    slug: { es: "muestra-nosotros", en: "sample-about", de: "muster-ueber-uns" },
    text: {
      es: "Cosmética natural hecha a mano en pequeños lotes.",
      en: "Natural cosmetics made by hand in small batches.",
      de: "Naturkosmetik, von Hand in kleinen Chargen hergestellt.",
    },
  },
  faq: {
    name: { es: "Preguntas (muestra)", en: "Questions (sample)", de: "Fragen (Muster)" },
    slug: { es: "muestra-preguntas", en: "sample-questions", de: "muster-fragen" },
    question: {
      es: "¿Cómo se conserva una crema?",
      en: "How should a cream be stored?",
      de: "Wie bewahre ich eine Creme auf?",
    },
    answer: {
      es: "Bien cerrada, en un lugar fresco y sin luz directa.",
      en: "Tightly closed, in a cool place away from direct light.",
      de: "Gut verschlossen, kühl und ohne direktes Licht.",
    },
  },
  glossary: {
    name: { es: "Glosario (muestra)", en: "Glossary (sample)", de: "Glossar (Muster)" },
    slug: { es: "muestra-glosario", en: "sample-glossary", de: "muster-glossar" },
  },
  ingredient: {
    inci: "Lavandula Angustifolia Oil",
    name: { es: "Aceite de lavanda", en: "Lavender oil", de: "Lavendelöl" },
    properties: {
      es: "Aporta un aroma floral y fresco.",
      en: "Gives a fresh, floral scent.",
      de: "Verleiht einen frischen, blumigen Duft.",
    },
  },
} as const;

/**
 * F-053: sample legal pages for tests and Lighthouse only. They say «muestra» and hold no legal
 * text: the real ones come from the legal advisers (N-06) and are never seeded.
 */
export const seedLegal = {
  version: "muestra-1",
  date: "2026-12-01T00:00:00.000Z",
  pages: [
    {
      legal: "impressum",
      name: { es: "Aviso legal (muestra)", en: "Legal notice (sample)", de: "Impressum (Muster)" },
      slug: { es: "muestra-aviso-legal", en: "sample-legal-notice", de: "muster-impressum" },
    },
    {
      legal: "terms",
      name: { es: "Condiciones (muestra)", en: "Terms (sample)", de: "AGB (Muster)" },
      slug: { es: "muestra-condiciones", en: "sample-terms", de: "muster-agb" },
    },
    {
      legal: "privacy",
      name: { es: "Privacidad (muestra)", en: "Privacy (sample)", de: "Datenschutz (Muster)" },
      slug: { es: "muestra-privacidad", en: "sample-privacy", de: "muster-datenschutz" },
    },
  ],
  text: {
    es: "Texto de muestra para las pruebas. El texto real lo redacta la asesoría legal.",
    en: "Sample text for tests. The real text is written by the legal advisers.",
    de: "Mustertext für Tests. Der echte Text kommt von der Rechtsberatung.",
  },
} as const;

/** F-051: the three topics of the blog (plan D-4) and one sample article. */
export const seedBlog = {
  topics: [
    {
      name: { es: "Ingredientes", en: "Ingredients", de: "Inhaltsstoffe" },
      slug: { es: "ingredientes", en: "ingredients", de: "inhaltsstoffe" },
    },
    {
      name: { es: "Uso", en: "How to use", de: "Anwendung" },
      slug: { es: "uso", en: "how-to-use", de: "anwendung" },
    },
    {
      name: { es: "Rituales", en: "Rituals", de: "Rituale" },
      slug: { es: "rituales", en: "rituals", de: "rituale" },
    },
  ],
  post: {
    name: {
      es: "Cómo aplicar una crema (muestra)",
      en: "How to apply a cream (sample)",
      de: "Wie man eine Creme aufträgt (Muster)",
    },
    slug: { es: "muestra-aplicar-crema", en: "sample-apply-cream", de: "muster-creme-auftragen" },
    excerpt: {
      es: "Unos gestos sencillos para aprovecharla mejor.",
      en: "A few simple steps to make the most of it.",
      de: "Ein paar einfache Handgriffe, um sie besser zu nutzen.",
    },
    text: {
      es: "Aplica una pequeña cantidad sobre la piel limpia con movimientos suaves.",
      en: "Apply a small amount to clean skin with gentle movements.",
      de: "Trage eine kleine Menge mit sanften Bewegungen auf die gereinigte Haut auf.",
    },
  },
} as const;

/** Storefront paths of the sample category and collection in each language (F-012). */
export const seedCategoryPaths = {
  en: `/en/${seedTaxonomy.category.slug.en}`,
  de: `/de/${seedTaxonomy.category.slug.de}`,
  es: `/es/${seedTaxonomy.category.slug.es}`,
} as const;

export const seedCollectionPaths = {
  en: `/en/collections/${seedTaxonomy.collection.slug.en}`,
  de: `/de/kollektionen/${seedTaxonomy.collection.slug.de}`,
  es: `/es/colecciones/${seedTaxonomy.collection.slug.es}`,
} as const;
