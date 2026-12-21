import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PreviewNotice } from "@/components/home/preview-notice";
import { Faq } from "@/components/pages/faq";
import { Glossary } from "@/components/pages/glossary";
import { ImpressumDetails, LegalVersion } from "@/components/pages/legal";
import { PageImage, PageText } from "@/components/pages/page-text";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { metaDescription } from "@/domain/seo/meta";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getPage, getPageLinks, type StorePage } from "@/lib/pages";
import { absoluteUrl, breadcrumbData, pageTitle } from "@/lib/seo";

// Cache Components needs at least one param; this one never matches a page (404).
const NO_PAGE = "__none__";

/**
 * A page published after the build renders its own shell on its first visit (blocking) instead of
 * resuming the route's shared fallback shell. That shell carries the cached results it was built
 * with (the menu and footer links among them), and Next does not check those against expired cache
 * tags: in English, whose URL is the route's own path, a new page stayed out of the footer while
 * other catalogue saves kept arriving. Spanish and German URLs are rewritten and never used it.
 */
export const unstable_paramMatching = { slug: "blocking" };

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  const pages = isLocale(params.locale) ? await getPageLinks(params.locale) : [];
  return pages.length ? pages.map(({ slug }) => ({ slug })) : [{ slug: NO_PAGE }];
}

/** The page in each language; a draft without a translation yet leads to that language's home. */
function pagePaths(slugs: StorePage["slugs"]): LocalizedPaths {
  return Object.fromEntries(
    locales.map((locale) => {
      const slug = slugs[locale];
      return [
        locale,
        getPathname({
          locale,
          href: slug ? { pathname: "/pages/[slug]", params: { slug } } : "/",
        }),
      ];
    }),
  ) as LocalizedPaths;
}

async function load(params: Promise<{ locale: string; slug: string }>) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const page = await getPage(locale, decodeURIComponent(slug));
  if (!page) notFound();
  return { locale, page };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pages/[slug]">): Promise<Metadata> {
  const { locale, page } = await load(params);
  const t = await getTranslations({ locale, namespace: "Pages" });
  return {
    title: await pageTitle(locale, page.name, { override: page.seoTitle }),
    // A page without any text still gets a description: search engines show one.
    description:
      metaDescription(page.seoDescription) ??
      (page.kind === "glossary" ? t("glossaryDescription") : undefined),
    alternates: buildAlternates(locale, pagePaths(page.slugs), (l) => Boolean(page.slugs[l])),
    ...(page.preview && { robots: { index: false } }),
  };
}

/** A content page (F-050): its text, then its questions or the ingredient glossary. */
export default async function ContentPage({ params }: PageProps<"/[locale]/pages/[slug]">) {
  const { locale, page } = await load(params);
  const t = await getTranslations({ locale, namespace: "Category" });
  const paths = pagePaths(page.slugs);
  return (
    <PageShell paths={paths}>
      {page.preview && <PreviewNotice locale={locale} />}
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 py-10"
      >
        <JsonLd
          data={breadcrumbData(locale, t("home"), [], {
            name: page.name,
            url: absoluteUrl(paths[locale]),
          })}
        />
        <Breadcrumbs
          label={t("breadcrumbs")}
          items={[
            { label: t("home"), href: "/" },
            {
              label: page.name,
              href: { pathname: "/pages/[slug]", params: { slug: page.slugs[locale] ?? "" } },
            },
          ]}
        />
        <h1 className="type-title text-brand">{page.name}</h1>
        {page.legal && <LegalVersion legal={page.legal} locale={locale} />}
        {page.image && <PageImage image={page.image} priority />}
        {page.legal?.kind === "impressum" && <ImpressumDetails locale={locale} />}
        {page.content && <PageText data={page.content} page={page} />}
        {page.kind === "faq" && <Faq page={page} />}
        {page.kind === "glossary" && <Glossary page={page} locale={locale} />}
      </main>
    </PageShell>
  );
}
