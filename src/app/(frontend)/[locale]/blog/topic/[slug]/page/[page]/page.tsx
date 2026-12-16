import type { Metadata } from "next";

import { blogMetadata, BlogListPage, blogPage, topicParams } from "@/components/blog/blog-list";
import { isLocale } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  const topics = isLocale(params.locale)
    ? await topicParams(params.locale)
    : [{ slug: "__none__" }];
  return topics.map(({ slug }) => ({ slug, page: "2" }));
}

async function read(params: Promise<{ locale: string; slug: string; page: string }>) {
  const { slug, page } = await params;
  return { locale: await localeOf(params), slug: decodeURIComponent(slug), page: blogPage(page) };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/blog/topic/[slug]/page/[page]">): Promise<Metadata> {
  const { locale, slug, page } = await read(params);
  return blogMetadata(locale, slug, page);
}

/** F-051 CA-4: older articles of one topic. */
export default async function BlogTopicPageN({
  params,
}: PageProps<"/[locale]/blog/topic/[slug]/page/[page]">) {
  const { locale, slug, page } = await read(params);
  return <BlogListPage locale={locale} topic={slug} page={page} />;
}
