import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Cormorant_Garamond, Montserrat } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";

import { ErrorReporter } from "@/components/observability/error-reporter";
import { VercelAnalytics } from "@/components/observability/vercel-analytics";
import { SkipLink } from "@/components/ui/skip-link";
import { sentryLabels } from "@/domain/observability/config";
import { serverEnv } from "@/env";
import { isLocale, locales } from "@/i18n/locales";
import { getRootLocale } from "@/i18n/root-locale";
import "../globals.css";

// F-004 CA-8: fonts are downloaded at build time and served from our domain, with metric-matched
// fallbacks so swapping them in does not shift the layout. Only the weights in use are loaded.
// `subsets` only picks what is preloaded: the latin-ext faces stay in the CSS (unicode-range) and
// load on demand. Preloading only latin keeps the fonts from competing with the LCP image on mobile.
const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
  variable: "--font-cormorant",
});
const montserrat = Montserrat({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-montserrat",
});

/**
 * Constitution IX: the browser only gets the messages its client islands use (error page, cart
 * link). Everything else is translated on the server and arrives as HTML.
 */
const CLIENT_NAMESPACES = ["Common", "Error", "SearchForm", "Header"] as const;

// F-003: one static tree per language.
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

// Unknown prefixes (e.g. /fr) answer 404.
async function currentLocale() {
  const value = await getRootLocale();
  if (!isLocale(value)) notFound();
  return value;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await currentLocale(), namespace: "Metadata" });
  return {
    metadataBase: new URL(serverEnv().NEXT_PUBLIC_SITE_URL),
    title: t("title"),
    description: t("description"),
  };
}

export default async function LocaleLayout({ children }: LayoutProps<"/[locale]">) {
  const locale = await currentLocale();
  const [t, messages] = await Promise.all([
    getTranslations({ locale, namespace: "Common" }),
    getMessages({ locale }),
  ]);
  const sentryDsn = serverEnv().SENTRY_DSN;
  const clientMessages = Object.fromEntries(
    CLIENT_NAMESPACES.map((namespace) => [namespace, messages[namespace]]),
  );
  return (
    // CA-6: the document language matches the page language.
    <html
      lang={locale}
      className={`${cormorant.variable} ${montserrat.variable} bg-page text-ink h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {/* F-004: first focusable element; every page's <main> has id="main". */}
        <SkipLink label={t("skipToContent")} />
        <NextIntlClientProvider messages={clientMessages}>{children}</NextIntlClientProvider>
        {/* F-005 CA-1, CA-5: browser errors; the Sentry SDK loads only after one (plan D-1). */}
        {sentryDsn && <ErrorReporter dsn={sentryDsn} {...sentryLabels(process.env)} />}
        {/* F-005 CA-4: cookie-free analytics, production only. */}
        <VercelAnalytics />
      </body>
    </html>
  );
}
