import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { Link } from "@/components/ui/link";
import { Pagination } from "@/components/ui/pagination";
import { parsePageNumber } from "@/domain/catalog/listing";
import { buildAlternates, type LocalizedPaths } from "@/i18n/alternates";
import { locales, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { type BlogList, getBlogIndex, getBlogList } from "@/lib/blog";
import { pageTitle } from "@/lib/seo";

import { PostCards } from "./post-cards";

type Href = Parameters<typeof getPathname>[0]["href"];

/** Where page `page` of the blog, or of a topic with these slugs, lives in `locale`. */
function hrefOf(slugs: Partial<Record<Locale, string>> | null) {
  return (locale: Locale, page: number): Href | null => {
    if (slugs === null) {
      return page === 1
        ? "/blog"
        : { pathname: "/blog/page/[page]", params: { page: String(page) } };
    }
    const slug = slugs[locale];
    if (!slug) return null;
    return page === 1
      ? { pathname: "/blog/topic/[slug]", params: { slug } }
      : { pathname: "/blog/topic/[slug]/page/[page]", params: { slug, page: String(page) } };
  };
}

function pathsOf(list: BlogList): LocalizedPaths {
  const href = hrefOf(list.topic?.slugs ?? null);
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      getPathname({ locale, href: href(locale, list.page) ?? "/blog" }),
    ]),
  ) as LocalizedPaths;
}

/** Page number from the route: 1 without a segment, else 2…; anything else is a 404. */
export function blogPage(value: string | undefined): number {
  if (value === undefined) return 1;
  const page = parsePageNumber(value);
  if (page === null) notFound();
  return page;
}

export async function loadBlog(locale: Locale, topic: string | null, page: number) {
  const list = await getBlogList(locale, topic, page);
  if (!list || page > list.pages) notFound();
  return list;
}

/** Topic pages for `generateStaticParams` (at least one, as Next requires). */
export async function topicParams(locale: Locale) {
  const { topics } = await getBlogIndex(locale);
  return topics.length ? topics.map(({ slug }) => ({ slug })) : [{ slug: "__none__" }];
}

export async function blogMetadata(
  locale: Locale,
  topic: string | null,
  page: number,
): Promise<Metadata> {
  const [t, list] = await Promise.all([
    getTranslations({ locale, namespace: "Blog" }),
    loadBlog(locale, topic, page),
  ]);
  const slugs = list.topic?.slugs ?? null;
  return {
    title: await pageTitle(locale, list.topic?.name ?? t("title"), { page }),
    description: list.topic?.description ?? t("description"),
    alternates: buildAlternates(locale, pathsOf(list), (l) => slugs === null || Boolean(slugs[l])),
    // An empty list is not worth indexing.
    ...(list.total === 0 && { robots: { index: false } }),
  };
}

/** CA-4: the blog's index, or one topic's, a page at a time. */
export async function BlogListPage({
  locale,
  topic,
  page,
}: {
  locale: Locale;
  topic: string | null;
  page: number;
}) {
  const [t, p, list] = await Promise.all([
    getTranslations({ locale, namespace: "Blog" }),
    getTranslations({ locale, namespace: "Pagination" }),
    loadBlog(locale, topic, page),
  ]);
  const name = list.topic?.name ?? t("title");
  const href = hrefOf(list.topic?.slugs ?? null);
  return (
    <PageShell paths={pathsOf(list)}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 py-10"
      >
        <h1 className="type-title text-brand">
          {page === 1 ? name : t("pageTitle", { title: name, page })}
        </h1>
        {page === 1 && list.topic?.description && (
          <p className="type-body measure">{list.topic.description}</p>
        )}
        {list.topics.length > 0 && (
          <nav aria-label={t("topics")}>
            <ul className="flex flex-wrap gap-x-6">
              <li>
                <Link variant="nav" href="/blog" current={list.topic === null}>
                  {t("all")}
                </Link>
              </li>
              {list.topics.map((item) => (
                <li key={item.id}>
                  <Link
                    variant="nav"
                    href={{ pathname: "/blog/topic/[slug]", params: { slug: item.slug } }}
                    current={list.topic?.id === item.id}
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {list.posts.length === 0 ? (
          <p className="type-body measure">{t("empty")}</p>
        ) : (
          <PostCards locale={locale} posts={list.posts} label={name} />
        )}
        <Pagination
          page={list.page}
          pageCount={list.pages}
          hrefFor={(n) => getPathname({ locale, href: href(locale, n) ?? "/blog" })}
          labels={{
            nav: p("nav"),
            previous: p("previous"),
            next: p("next"),
            page: (n) => p("page", { page: n }),
          }}
        />
      </main>
    </PageShell>
  );
}
