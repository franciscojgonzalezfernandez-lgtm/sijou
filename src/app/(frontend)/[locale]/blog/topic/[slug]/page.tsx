import type { Metadata } from "next";

import { blogMetadata, BlogListPage, topicParams } from "@/components/blog/blog-list";
import { isLocale } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";

export async function generateStaticParams({ params }: { params: { locale: string } }) {
  return isLocale(params.locale) ? topicParams(params.locale) : [{ slug: "__none__" }];
}

async function read(params: Promise<{ locale: string; slug: string }>) {
  const { slug } = await params;
  return { locale: await localeOf(params), slug: decodeURIComponent(slug) };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/blog/topic/[slug]">): Promise<Metadata> {
  const { locale, slug } = await read(params);
  return blogMetadata(locale, slug, 1);
}

/** F-051 CA-4: the articles of one topic. */
export default async function BlogTopic({ params }: PageProps<"/[locale]/blog/topic/[slug]">) {
  const { locale, slug } = await read(params);
  return <BlogListPage locale={locale} topic={slug} page={1} />;
}
