import path from "node:path";
import { fileURLToPath } from "node:url";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import { vercelBlobStorage } from "@payloadcms/storage-vercel-blob";
import { es } from "@payloadcms/translations/languages/es";
import { buildConfig } from "payload";
import sharp from "sharp";

import { AccessibleNameFeature } from "./components/admin/lexical-accessible-name/server";
import { AuditLog } from "./collections/AuditLog";
import { Categories } from "./collections/Categories";
import { Ingredients } from "./collections/Ingredients";
import { Posts } from "./collections/Posts";
import { PostTopics } from "./collections/PostTopics";
import { Lots } from "./collections/Lots";
import { StockMovements } from "./collections/StockMovements";
import { CreditMovements } from "./collections/CreditMovements";
import { DiscountCodes, DiscountCodeUses } from "./collections/DiscountCodes";
import { Emails } from "./collections/Emails";
import { OrderPayments } from "./collections/OrderPayments";
import { Orders } from "./collections/Orders";
import { Promotions } from "./collections/Promotions";
import { ProductCollections } from "./collections/ProductCollections";
import { Media } from "./collections/Media";
import { Pages } from "./collections/Pages";
import { Products } from "./collections/Products";
import { Users } from "./collections/Users";
import { Variants } from "./collections/Variants";
import { withExplicitSslMode } from "./db-url";
import { outboxEmailAdapter } from "./lib/email/payload-adapter";
import { SlugHistory } from "./collections/SlugHistory";
import { Announcement } from "./globals/Announcement";
import { Home } from "./globals/Home";
import { Settings } from "./globals/Settings";
import { Shipping } from "./globals/Shipping";
import { contentLocales } from "./domain/products/readiness";
import { serverEnv, trustedOrigins } from "./env";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const env = serverEnv();

const LOCALE_LABELS = { es: "Español", en: "Inglés", de: "Alemán" } as const;

export default buildConfig({
  // No serverURL on purpose: the admin panel then calls the API on the host it was opened on.
  // An absolute serverURL breaks the panel on every other host of the same deployment
  // (login redirect loop, writes rejected by the CSRF check).
  csrf: trustedOrigins(process.env, env.NEXT_PUBLIC_SITE_URL),
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
    // F-024: names for controls Payload leaves unnamed (axe).
    components: {
      providers: ["/components/admin/AccessibleControls#AccessibleControls"],
      // F-062: the reservations panel. Each view checks the session itself (D-7).
      afterNavLinks: ["/components/admin/ReservationsNavLink#ReservationsNavLink"],
      views: {
        reservations: {
          Component: "/components/admin/ReservationsView#ReservationsView",
          path: "/reservas",
          exact: true,
          meta: { title: "Reservas" },
        },
        reservationQueue: {
          Component: "/components/admin/ReservationQueueView#ReservationQueueView",
          path: "/reservas/:variant",
          exact: true,
          meta: { title: "Cola de reservas" },
        },
      },
    },
    meta: {
      titleSuffix: " · Sijôu",
      // F-002 CA-8: the admin panel must never be indexed.
      robots: "noindex, nofollow",
    },
  },
  // F-002 CA-4: admin UI in Spanish only.
  i18n: { supportedLanguages: { es }, fallbackLanguage: "es" },
  // F-010: content in es, en and de. Spanish first (the admin writes Spanish, then translates).
  // No fallback: a missing German text stays missing, in the shop and in the publish check.
  localization: {
    locales: contentLocales.map((code) => ({ code, label: LOCALE_LABELS[code] })),
    defaultLocale: "es",
    fallback: false,
  },
  collections: [
    Products,
    Variants,
    Lots,
    StockMovements,
    CreditMovements,
    Categories,
    ProductCollections,
    Promotions,
    DiscountCodes,
    DiscountCodeUses,
    Media,
    Users,
    AuditLog,
    SlugHistory,
    Emails,
    Orders,
    OrderPayments,
    // Shop content (F-050): listed last so the admin menu keeps its group order (F-019).
    Pages,
    Ingredients,
    Posts,
    PostTopics,
  ],
  // F-006: every email goes through the outbox (ADR-07).
  email: outboxEmailAdapter,
  globals: [Home, Announcement, Shipping, Settings],
  // AccessibleNameFeature: names the editable area after its field label (constitution II).
  editor: lexicalEditor({
    features: ({ defaultFeatures }) => [...defaultFeatures, AccessibleNameFeature()],
  }),
  secret: env.PAYLOAD_SECRET,
  typescript: { outputFile: path.resolve(dirname, "payload-types.ts") },
  db: postgresAdapter({
    pool: { connectionString: withExplicitSslMode(env.DATABASE_URL), max: 5 },
    // Schema changes only through versioned migrations (F-002 CA-5), never auto-push.
    push: false,
    migrationDir: path.resolve(dirname, "migrations"),
  }),
  sharp,
  plugins: [
    // F-010: photos in Vercel Blob on Vercel; without a token, files stay in media/ (local, CI).
    vercelBlobStorage({
      enabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      token: process.env.BLOB_READ_WRITE_TOKEN,
      // Same schema with and without the token, so migrations match everywhere.
      alwaysInsertFields: true,
      // F-011 CA-7: the browser uploads straight to Blob (no 4.5 MB function limit), admins only.
      clientUploads: { access: ({ req }) => Boolean(req.user) },
      collections: {
        media: {
          // Previews and production never share files.
          prefix: process.env.VERCEL_ENV === "production" ? "media" : "preview/media",
          disablePayloadAccessControl: true,
        },
      },
    }),
  ],
  graphQL: { disable: true },
  telemetry: false,
});
