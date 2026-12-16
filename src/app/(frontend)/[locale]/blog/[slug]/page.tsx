import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PostCardsGrid } from "@/components/blog/related-products";
import { PreviewNotice } from "@/components/home/preview-notice";
import { PageImage, PageText } from "@/components/pages/page-text";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { Link } from "@/components/ui/link";
import { articleJsonLd, breadcrumbJsonLd } from "@/domain/seo/json-ld";
import { metaDescription } from "@/domain/seo/meta";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { isLocale, locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getBlogIndex, getPost, type StorePost } from "@/lib/blog";
import { absoluteUrl, pageTitle } from "@/lib/seo";
import { getSettings } from "@/lib/settings";

const NO_POST = "__none__";
const DATE: Intl.DateTimeFormatOptions = { dateStyle: "long", timeZone: "Europe/Zurich" };

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  const { posts } = isLocale(params.locale) ? await getBlogIndex(params.locale) : { posts: [] };
  return posts.length ? posts : [{ slug: NO_POST }];
}

/** The article in each language; a draft without a translation yet leads to the blog. */
function postPaths(slugs: StorePost["slugs"]): LocalizedPaths {
  return Object.fromEntries(
    locales.map((locale) => {
      const slug = slugs[locale];
      return [
        locale,
        getPathname({
          locale,
          href: slug ? { pathname: "/blog/[slug]", params: { slug } } : "/blog",
        }),
      ];
    }),
  ) as LocalizedPaths;
}

async function load(params: Promise<{ locale: string; slug: string }>) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const post = await getPost(locale, decodeURIComponent(slug));
  if (!post) notFound();
  return { locale, post };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/blog/[slug]">): Promise<Metadata> {
  const { locale, post } = await load(params);
  return {
    title: await pageTitle(locale, post.name, { override: post.seoTitle }),
    description: metaDescription(post.seoDescription) ?? undefined,
    alternates: buildAlternates(locale, postPaths(post.slugs), (l) => Boolean(post.slugs[l])),
    openGraph: {
      type: "article",
      title: post.name,
      ...(post.seoDescription && { description: post.seoDescription }),
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt,
      ...(post.image && {
        images: [{ url: post.image.src, width: post.image.width, height: post.image.height }],
      }),
    },
    ...(post.preview && { robots: { index: false } }),
  };
}

/** F-051: an article with its photo, text and the products it mentions. */
export default async function PostPage({ params }: PageProps<"/[locale]/blog/[slug]">) {
  const { locale, post } = await load(params);
  const [t, c, settings] = await Promise.all([
    getTranslations({ locale, namespace: "Blog" }),
    getTranslations({ locale, namespace: "Category" }),
    getSettings(),
  ]);
  const paths = postPaths(post.slugs);
  const url = absoluteUrl(paths[locale]);
  return (
    <PageShell paths={paths}>
      {post.preview && <PreviewNotice locale={locale} />}
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 py-10"
      >
        <JsonLd
          data={breadcrumbJsonLd([
            { name: c("home"), url: absoluteUrl(getPathname({ locale, href: "/" })) },
            { name: t("title"), url: absoluteUrl(getPathname({ locale, href: "/blog" })) },
            { name: post.name, url },
          ])}
        />
        <JsonLd
          data={articleJsonLd({
            headline: post.name,
            description: post.seoDescription,
            url,
            image: post.image ? absoluteUrl(post.image.src) : null,
            datePublished: post.publishedAt,
            dateModified: post.updatedAt,
            author: post.author,
            publisher: settings.storeName,
            inLanguage: locale,
          })}
        />
        <Breadcrumbs
          label={c("breadcrumbs")}
          items={[
            { label: c("home"), href: "/" },
            { label: t("title"), href: "/blog" },
            {
              label: post.name,
              href: { pathname: "/blog/[slug]", params: { slug: post.slugs[locale] ?? "" } },
            },
          ]}
        />
        <article className="flex flex-col gap-6">
          <header className="flex flex-col gap-3">
            <h1 className="type-title text-brand">{post.name}</h1>
            <p className="type-body-sm text-ink-muted">
              <time dateTime={post.publishedAt}>
                {new Intl.DateTimeFormat(locale, DATE).format(new Date(post.publishedAt))}
              </time>
              {" · "}
              {t("minutes", { count: post.minutes })}
              {" · "}
              {t("by", { author: post.author })}
            </p>
            {post.topics.length > 0 && (
              <ul aria-label={t("topics")} className="flex flex-wrap gap-x-4">
                {post.topics.map((topic) => (
                  <li key={topic.id}>
                    <Link
                      variant="nav"
                      href={{ pathname: "/blog/topic/[slug]", params: { slug: topic.slug } }}
                    >
                      {topic.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </header>
          {post.image && <PageImage image={post.image} priority />}
          {post.content && <PageText data={post.content} page={post} />}
        </article>
        {post.products.length > 0 && (
          <PostCardsGrid locale={locale} products={post.products} title={t("related")} />
        )}
      </main>
    </PageShell>
  );
}
