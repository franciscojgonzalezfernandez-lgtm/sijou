import type { TaxonomyStatus } from "@/domain/catalog/tree";
import type { ContentLocale } from "@/domain/products/readiness";
import { slugify } from "@/domain/products/slug";
import type { PromotionType } from "@/domain/promotions/price";
import type { ProductStatus, RestockType } from "@/domain/products/status";
import type { NET_UNITS } from "@/domain/products/unit-price";
import type { Attribute, Combination } from "@/domain/products/variant-options";

/**
 * F-008: the demo catalogue loaded in production until launch. Pure data: `coverage.ts` checks it
 * covers every product and stock state of the spec, and `src/lib/demo.ts` writes it.
 */

export type Texts = Record<ContentLocale, string>;

/** D-4: `soon` expires 10–40 days from today, `far` in about two years, `none` never. */
export type ExpiryKind = "soon" | "far" | "none";

export interface DemoLot {
  kind: ExpiryKind;
  quantity: number;
}

export interface DemoVariant {
  key: string;
  sku: string;
  price: number;
  values: Combination;
  netQuantity?: number;
  netUnit?: (typeof NET_UNITS)[number];
  lots: DemoLot[];
}

export interface DemoOptionValue {
  code: string;
  label: Texts;
}

export interface DemoOption {
  attribute: Attribute;
  values: DemoOptionValue[];
}

export const DETAIL_FIELDS = [
  "inci",
  "usage",
  "warnings",
  "allergens",
  "certifications",
  "pao",
] as const;

export type DetailField = (typeof DETAIL_FIELDS)[number];

export interface DemoPhoto {
  image: string;
  /** Variant keys this photo shows; empty means every variant (F-011). */
  variants: string[];
}

export interface DemoProduct {
  key: string;
  status: ProductStatus;
  restockType: RestockType;
  name: Texts;
  slug: Texts;
  shortDescription: Texts;
  description: Texts;
  details: Partial<Record<DetailField, Texts>>;
  /** Category keys, in order: the first visible one is where an archived product redirects. */
  categories: string[];
  photos: DemoPhoto[];
  options: DemoOption[];
  variants: DemoVariant[];
  /** F-015: a pack, made of variants of products listed before it (keys). Its variant has no lots. */
  components?: { variant: string; quantity: number }[];
  /** F-016: a packaging option, offered in the cart when published and in stock. */
  packaging?: true;
}

export interface DemoCategory {
  key: string;
  parent: string | null;
  status: TaxonomyStatus;
  name: Texts;
  slug: Texts;
  /** Also the meta description (F-012): without it the page fails Lighthouse SEO. */
  description: Texts;
}

export interface DemoCollection {
  key: string;
  status: TaxonomyStatus;
  name: Texts;
  slug: Texts;
  description: Texts;
  products: string[];
  /** Days from today when the collection starts to show; absent = visible now. */
  visibleInDays?: number;
}

export type ImageShape = "jar" | "bottle" | "bar" | "candle" | "tube" | "bowl";

export interface DemoImage {
  key: string;
  shape: ImageShape;
  /** Background and shape colours, from the brand palette. */
  background: string;
  ink: string;
  alt: Texts;
}

/** F-017: an automatic promotion that is always running, so the shop shows a promotional price. */
export interface DemoPromotion {
  key: string;
  /** Internal name, in Spanish like the rest of the admin. */
  name: string;
  type: PromotionType;
  value: number;
  products: string[];
}

/** F-024 D-6: a demo home page, written only while the home page is empty or still the demo's. */
export interface DemoHome {
  slides: { image: string; title: Texts; text: Texts; button: Texts; product: string }[];
  featured: { title: Texts; products: string[] };
  collection: string;
  story: { image: string; title: Texts; text: Texts };
}

/**
 * F-031 D-6: demo shipping rules, written only while no zone has a rate. Made-up amounts in CHF,
 * replaced by the client's own values (N-08) before launch.
 */
export interface DemoShipping {
  zones: { name: string; countries: string[]; rate: number; freeShippingThreshold?: number }[];
  freeShippingThreshold: number | null;
  blockedCountries: string[];
}

export interface DemoCatalog {
  images: DemoImage[];
  categories: DemoCategory[];
  collections: DemoCollection[];
  products: DemoProduct[];
  promotions: DemoPromotion[];
  home?: DemoHome;
  shipping?: DemoShipping;
}

/** CA-7: every demo name starts with this, in every language. */
export const DEMO_PREFIX = "Demo · ";

/** Demo SKUs and lot codes start with this, so they never clash with real ones. */
export const DEMO_CODE = "DEMO-";

const demo = (es: string, en: string, de: string): Texts => ({
  es: `${DEMO_PREFIX}${es}`,
  en: `${DEMO_PREFIX}${en}`,
  de: `${DEMO_PREFIX}${de}`,
});

const texts = (es: string, en: string, de: string): Texts => ({ es, en, de });

const slugs = (es: string, en: string, de: string): Texts => ({
  es: `demo-${es}`,
  en: `demo-${en}`,
  de: `demo-${de}`,
});

/** An option value whose code is what the admin derives from the Spanish label (F-011). */
const value = (es: string, en: string, de: string): DemoOptionValue => ({
  code: slugify(es),
  label: texts(es, en, de),
});

const story = (product: string): Texts =>
  texts(
    `Producto de demostración para revisar la tienda: ${product}. No está a la venta.`,
    `Demo product to review the shop: ${product}. It is not for sale.`,
    `Demoprodukt zum Prüfen des Shops: ${product}. Es ist nicht im Verkauf.`,
  );

const short = texts(
  "Producto de demostración. No está a la venta.",
  "Demo product. Not for sale.",
  "Demoprodukt. Nicht im Verkauf.",
);

const allDetails: Record<DetailField, Texts> = {
  inci: texts(
    "Aqua, Butyrospermum Parkii Butter, Lavandula Angustifolia Oil, Tocopherol.",
    "Aqua, Butyrospermum Parkii Butter, Lavandula Angustifolia Oil, Tocopherol.",
    "Aqua, Butyrospermum Parkii Butter, Lavandula Angustifolia Oil, Tocopherol.",
  ),
  usage: texts(
    "Aplicar por la mañana y por la noche sobre la piel limpia.",
    "Apply morning and evening to clean skin.",
    "Morgens und abends auf die gereinigte Haut auftragen.",
  ),
  warnings: texts(
    "Solo para uso externo. Evitar el contacto con los ojos.",
    "For external use only. Avoid contact with the eyes.",
    "Nur zur äusseren Anwendung. Kontakt mit den Augen vermeiden.",
  ),
  allergens: texts("Linalool, limonene.", "Linalool, limonene.", "Linalool, Limonene."),
  certifications: texts(
    "Ejemplo de certificación.",
    "Sample certification.",
    "Beispielzertifizierung.",
  ),
  pao: texts("12 meses", "12 months", "12 Monate"),
};

const images: DemoImage[] = [
  {
    key: "jar",
    shape: "jar",
    background: "#efe7da",
    ink: "#6b7041",
    alt: texts(
      "Ilustración de demostración: tarro de crema",
      "Demo illustration: jar of cream",
      "Demo-Illustration: Cremetiegel",
    ),
  },
  {
    key: "jar-large",
    shape: "jar",
    background: "#e2e5d3",
    ink: "#7a5a43",
    alt: texts(
      "Ilustración de demostración: tarro grande de crema",
      "Demo illustration: large jar of cream",
      "Demo-Illustration: grosser Cremetiegel",
    ),
  },
  {
    key: "tube",
    shape: "tube",
    background: "#f3e6dc",
    ink: "#9a5b45",
    alt: texts(
      "Ilustración de demostración: bálsamo en barra",
      "Demo illustration: balm stick",
      "Demo-Illustration: Balsamstift",
    ),
  },
  {
    key: "bar",
    shape: "bar",
    background: "#ece9df",
    ink: "#5d6b4f",
    alt: texts(
      "Ilustración de demostración: pastilla de jabón",
      "Demo illustration: bar of soap",
      "Demo-Illustration: Seifenstück",
    ),
  },
  {
    key: "bottle",
    shape: "bottle",
    background: "#e6eadf",
    ink: "#4f5b3a",
    alt: texts(
      "Ilustración de demostración: frasco de aceite",
      "Demo illustration: bottle of oil",
      "Demo-Illustration: Ölflasche",
    ),
  },
  {
    key: "candle",
    shape: "candle",
    background: "#f1ebe1",
    ink: "#7a5a43",
    alt: texts(
      "Ilustración de demostración: vela en vaso",
      "Demo illustration: candle in a glass",
      "Demo-Illustration: Kerze im Glas",
    ),
  },
  {
    key: "bowl",
    shape: "bowl",
    background: "#e9e4d8",
    ink: "#6b7041",
    alt: texts(
      "Ilustración de demostración: cuenco de sales",
      "Demo illustration: bowl of salts",
      "Demo-Illustration: Schale mit Salz",
    ),
  },
];

const categoryText = texts(
  "Categoría de demostración para revisar la tienda.",
  "Demo category to review the shop.",
  "Demo-Kategorie zum Prüfen des Shops.",
);

const categories: DemoCategory[] = [
  {
    key: "care",
    parent: null,
    status: "published",
    name: demo("Cuidado", "Care", "Pflege"),
    slug: slugs("cuidado", "care", "pflege"),
    description: categoryText,
  },
  {
    key: "face",
    parent: "care",
    status: "published",
    name: demo("Rostro", "Face", "Gesicht"),
    slug: slugs("rostro", "face", "gesicht"),
    description: categoryText,
  },
  {
    key: "serums",
    parent: "face",
    status: "published",
    name: demo("Sérums", "Serums", "Seren"),
    slug: slugs("serums", "serums", "seren"),
    description: categoryText,
  },
  {
    key: "home",
    parent: null,
    status: "published",
    name: demo("Hogar", "Home", "Zuhause"),
    slug: slugs("hogar", "home", "zuhause"),
    description: categoryText,
  },
  {
    key: "hidden",
    parent: null,
    status: "hidden",
    name: demo("Categoría oculta", "Hidden category", "Versteckte Kategorie"),
    slug: slugs("oculta", "hidden", "versteckt"),
    description: categoryText,
  },
];

const sizes30and50 = {
  attribute: "size",
  values: [value("30 ml", "30 ml", "30 ml"), value("50 ml", "50 ml", "50 ml")],
} satisfies DemoOption;

const scents = {
  attribute: "scent",
  values: [value("Lavanda", "Lavender", "Lavendel"), value("Cedro", "Cedar", "Zeder")],
} satisfies DemoOption;

const colours = {
  attribute: "color",
  values: [value("Blanco", "White", "Weiss"), value("Gris", "Grey", "Grau")],
} satisfies DemoOption;

const candleVariants: DemoVariant[] = scents.values.flatMap((scent) =>
  colours.values.map((colour) => ({
    key: `candle/${scent.code}-${colour.code}`,
    sku: `${DEMO_CODE}CANDLE-${scent.code}-${colour.code}`.toUpperCase(),
    price: 29,
    values: { scent: scent.code, color: colour.code },
    // CA-4: only one combination has stock.
    lots: scent.code === "cedro" && colour.code === "gris" ? [{ kind: "none", quantity: 8 }] : [],
  })),
);

const products: DemoProduct[] = [
  {
    key: "lavender-cream",
    status: "published",
    restockType: "replenishable",
    name: demo("Crema de lavanda", "Lavender cream", "Lavendelcreme"),
    slug: slugs("crema-de-lavanda", "lavender-cream", "lavendelcreme"),
    shortDescription: short,
    description: story("crema con dos tamaños, todos los apartados y un lote que caduca pronto"),
    details: allDetails,
    categories: ["face", "care"],
    photos: [
      { image: "jar", variants: ["lavender-cream/30-ml"] },
      { image: "jar-large", variants: ["lavender-cream/50-ml"] },
    ],
    options: [sizes30and50],
    variants: [
      {
        key: "lavender-cream/30-ml",
        sku: `${DEMO_CODE}LAV-30`,
        price: 24.9,
        values: { size: "30-ml" },
        netQuantity: 30,
        netUnit: "ml",
        lots: [{ kind: "far", quantity: 40 }],
      },
      {
        key: "lavender-cream/50-ml",
        sku: `${DEMO_CODE}LAV-50`,
        price: 34.9,
        values: { size: "50-ml" },
        netQuantity: 50,
        netUnit: "ml",
        lots: [
          { kind: "soon", quantity: 10 },
          { kind: "far", quantity: 15 },
        ],
      },
    ],
  },
  {
    key: "lip-balm",
    status: "published",
    restockType: "replenishable",
    name: demo("Bálsamo labial", "Lip balm", "Lippenbalsam"),
    slug: slugs("balsamo-labial", "lip-balm", "lippenbalsam"),
    shortDescription: short,
    description: story("solo quedan 3 unidades"),
    details: { usage: allDetails.usage },
    categories: ["care"],
    photos: [{ image: "tube", variants: [] }],
    options: [],
    variants: [
      {
        key: "lip-balm/default",
        sku: `${DEMO_CODE}BALM`,
        price: 9.5,
        values: {},
        lots: [{ kind: "none", quantity: 3 }],
      },
    ],
  },
  {
    key: "limited-soap",
    status: "published",
    restockType: "limited",
    name: demo("Jabón de edición limitada", "Limited edition soap", "Seife in limitierter Auflage"),
    slug: slugs("jabon-edicion-limitada", "limited-edition-soap", "seife-limitierte-auflage"),
    shortDescription: short,
    description: story("edición limitada agotada"),
    details: {},
    categories: ["care"],
    photos: [{ image: "bar", variants: [] }],
    options: [],
    variants: [
      { key: "limited-soap/default", sku: `${DEMO_CODE}SOAP`, price: 12, values: {}, lots: [] },
    ],
  },
  {
    key: "body-oil",
    status: "published",
    restockType: "replenishable",
    name: demo("Aceite corporal", "Body oil", "Körperöl"),
    slug: slugs("aceite-corporal", "body-oil", "koerperoel"),
    shortDescription: short,
    description: story("reponible agotado"),
    details: { usage: allDetails.usage, warnings: allDetails.warnings },
    categories: ["care"],
    photos: [{ image: "bottle", variants: [] }],
    options: [{ attribute: "size", values: [value("100 ml", "100 ml", "100 ml")] }],
    variants: [
      {
        key: "body-oil/100-ml",
        sku: `${DEMO_CODE}OIL-100`,
        price: 32,
        values: { size: "100-ml" },
        netQuantity: 100,
        netUnit: "ml",
        lots: [],
      },
    ],
  },
  {
    key: "candle",
    status: "published",
    restockType: "replenishable",
    name: demo("Vela aromática", "Scented candle", "Duftkerze"),
    slug: slugs("vela-aromatica", "scented-candle", "duftkerze"),
    shortDescription: short,
    description: story("aroma y color, solo una combinación con stock"),
    details: { warnings: allDetails.warnings },
    categories: ["home"],
    photos: [{ image: "candle", variants: [] }],
    options: [scents, colours],
    variants: candleVariants,
  },
  {
    key: "bath-salt",
    status: "published",
    restockType: "replenishable",
    name: demo("Sal de baño", "Bath salt", "Badesalz"),
    slug: slugs("sal-de-bano", "bath-salt", "badesalz"),
    shortDescription: short,
    description: story("ficha mínima, sin apartados opcionales"),
    details: {},
    categories: ["care"],
    photos: [{ image: "bowl", variants: [] }],
    options: [],
    variants: [
      {
        key: "bath-salt/default",
        sku: `${DEMO_CODE}SALT`,
        price: 18,
        values: {},
        netQuantity: 250,
        netUnit: "g",
        lots: [{ kind: "far", quantity: 12 }],
      },
    ],
  },
  {
    key: "draft-mask",
    status: "draft",
    restockType: "replenishable",
    name: demo("Mascarilla (borrador)", "Face mask (draft)", "Gesichtsmaske (Entwurf)"),
    slug: slugs("mascarilla", "face-mask", "gesichtsmaske"),
    shortDescription: short,
    description: story("borrador"),
    details: {},
    categories: ["face"],
    photos: [{ image: "jar", variants: [] }],
    options: [],
    variants: [
      { key: "draft-mask/default", sku: `${DEMO_CODE}MASK`, price: 21, values: {}, lots: [] },
    ],
  },
  {
    key: "hidden-serum",
    status: "hidden",
    restockType: "replenishable",
    name: demo("Sérum (oculto)", "Serum (hidden)", "Serum (versteckt)"),
    slug: slugs("serum", "serum", "serum"),
    shortDescription: short,
    description: story("oculto"),
    details: {},
    categories: ["serums"],
    photos: [{ image: "bottle", variants: [] }],
    options: [],
    variants: [
      {
        key: "hidden-serum/default",
        sku: `${DEMO_CODE}SERUM`,
        price: 39,
        values: {},
        lots: [{ kind: "far", quantity: 15 }],
      },
    ],
  },
  {
    key: "bath-ritual",
    status: "published",
    restockType: "replenishable",
    name: demo("Ritual de baño", "Bath ritual", "Badritual"),
    slug: slugs("ritual-de-bano", "bath-ritual", "badritual"),
    shortDescription: short,
    description: story("pack de 3 componentes: su stock sale del bálsamo, que solo tiene 3"),
    details: {},
    categories: ["care"],
    photos: [{ image: "bowl", variants: [] }],
    options: [],
    variants: [
      { key: "bath-ritual/default", sku: `${DEMO_CODE}RITUAL`, price: 45, values: {}, lots: [] },
    ],
    components: [
      { variant: "bath-salt/default", quantity: 2 },
      { variant: "lavender-cream/30-ml", quantity: 1 },
      { variant: "lip-balm/default", quantity: 1 },
    ],
  },
  {
    key: "cotton-bag",
    status: "published",
    restockType: "replenishable",
    packaging: true,
    name: demo("Bolsa de algodón", "Cotton bag", "Baumwollbeutel"),
    slug: slugs("bolsa-de-algodon", "cotton-bag", "baumwollbeutel"),
    shortDescription: texts(
      "Bolsa de algodón reutilizable. Packaging de demostración.",
      "Reusable cotton bag. Demo packaging.",
      "Wiederverwendbarer Baumwollbeutel. Demo-Verpackung.",
    ),
    description: story("packaging"),
    details: {},
    categories: [],
    photos: [{ image: "bowl", variants: [] }],
    options: [],
    variants: [
      {
        key: "cotton-bag/default",
        sku: `${DEMO_CODE}PK-BAG`,
        price: 0,
        values: {},
        lots: [{ kind: "none", quantity: 30 }],
      },
    ],
  },
  {
    key: "gift-box",
    status: "published",
    restockType: "replenishable",
    packaging: true,
    name: demo("Caja de regalo", "Gift box", "Geschenkbox"),
    slug: slugs("caja-de-regalo", "gift-box", "geschenkbox"),
    shortDescription: texts(
      "Caja de cartón con lazo. Packaging de demostración.",
      "Card box with a ribbon. Demo packaging.",
      "Kartonbox mit Schleife. Demo-Verpackung.",
    ),
    description: story("packaging"),
    details: {},
    categories: [],
    photos: [{ image: "jar", variants: [] }],
    options: [],
    variants: [
      {
        key: "gift-box/default",
        sku: `${DEMO_CODE}PK-BOX`,
        price: 6.9,
        values: {},
        lots: [{ kind: "none", quantity: 12 }],
      },
    ],
  },
  {
    key: "basket",
    status: "published",
    restockType: "replenishable",
    packaging: true,
    name: demo("Cesta", "Basket", "Korb"),
    slug: slugs("cesta", "basket", "korb"),
    shortDescription: texts(
      "Cesta de mimbre. Sin stock: no se ofrece.",
      "Wicker basket. Out of stock: not offered.",
      "Weidenkorb. Nicht vorrätig: wird nicht angeboten.",
    ),
    description: story("packaging"),
    details: {},
    categories: [],
    photos: [{ image: "candle", variants: [] }],
    options: [],
    variants: [
      { key: "basket/default", sku: `${DEMO_CODE}PK-BASKET`, price: 24, values: {}, lots: [] },
    ],
  },
  {
    key: "old-scrub",
    status: "archived",
    restockType: "limited",
    name: demo("Exfoliante (archivado)", "Scrub (archived)", "Peeling (archiviert)"),
    slug: slugs("exfoliante", "scrub", "peeling"),
    shortDescription: short,
    description: story("archivado: redirige a su primera categoría visible"),
    details: {},
    // The hidden category comes first: the redirect has to skip it (F-022 D-4).
    categories: ["hidden", "face"],
    photos: [{ image: "bowl", variants: [] }],
    options: [],
    variants: [
      { key: "old-scrub/default", sku: `${DEMO_CODE}SCRUB`, price: 16, values: {}, lots: [] },
    ],
  },
];

const collections: DemoCollection[] = [
  {
    key: "favourites",
    status: "published",
    name: demo("Favoritos", "Favourites", "Lieblinge"),
    slug: slugs("favoritos", "favourites", "lieblinge"),
    description: texts("Colección de demostración.", "Demo collection.", "Demo-Kollektion."),
    products: ["lavender-cream", "candle", "lip-balm"],
  },
  {
    key: "season",
    status: "published",
    name: demo("Temporada", "Season", "Saison"),
    slug: slugs("temporada", "season", "saison"),
    description: texts(
      "Colección de demostración que se verá dentro de un año.",
      "Demo collection that shows in a year.",
      "Demo-Kollektion, die in einem Jahr erscheint.",
    ),
    products: ["bath-salt"],
    visibleInDays: 365,
  },
];

const promotions: DemoPromotion[] = [
  {
    key: "bath-salt-20",
    name: `${DEMO_PREFIX}20 % en la sal de baño`,
    type: "percentage",
    value: 20,
    products: ["bath-salt"],
  },
];

const home: DemoHome = {
  slides: [
    {
      image: "jar-large",
      title: demo("Crema de lavanda", "Lavender cream", "Lavendelcreme"),
      text: texts(
        "Banner de demostración: así se ve una campaña en la portada.",
        "Demo banner: this is how a campaign looks on the home page.",
        "Demo-Banner: So sieht eine Kampagne auf der Startseite aus.",
      ),
      button: texts("Ver el producto", "See the product", "Produkt ansehen"),
      product: "lavender-cream",
    },
    {
      image: "candle",
      title: demo("Velas de soja", "Soy candles", "Sojakerzen"),
      text: texts(
        "Segunda diapositiva de demostración.",
        "Second demo slide.",
        "Zweite Demo-Folie.",
      ),
      button: texts("Ver las velas", "See the candles", "Kerzen ansehen"),
      product: "candle",
    },
  ],
  featured: {
    title: demo("Destacados", "Highlights", "Highlights"),
    products: ["lavender-cream", "body-oil", "bath-ritual", "lip-balm"],
  },
  collection: "favourites",
  story: {
    image: "bowl",
    title: demo("Hecho a mano", "Made by hand", "Handgemacht"),
    text: texts(
      "Bloque de texto con imagen de demostración.",
      "Demo text and image block.",
      "Demo-Block mit Text und Bild.",
    ),
  },
};

const shipping: DemoShipping = {
  zones: [
    { name: "Demo · Suiza y Liechtenstein", countries: ["CH", "LI"], rate: 8.5 },
    {
      name: "Demo · Europa",
      countries: ["DE", "AT", "FR", "IT", "ES", "NL", "BE", "LU"],
      rate: 19,
      freeShippingThreshold: 150,
    },
  ],
  freeShippingThreshold: 80,
  blockedCountries: [],
};

export const demoCatalog: DemoCatalog = {
  images,
  categories,
  collections,
  products,
  promotions,
  home,
  shipping,
};
