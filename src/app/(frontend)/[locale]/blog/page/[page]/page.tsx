import type { Metadata } from "next";

import { blogMetadata, BlogListPage, blogPage } from "@/components/blog/blog-list";
import { localeOf } from "@/i18n/paths";

// Pages 2… are rendered when first asked for; the first one is always "/blog".
export function generateStaticParams() {
  return [{ page: "2" }];
}

async function read(params: Promise<{ locale: string; page: string }>) {
  const { page } = await params;
  return { locale: await localeOf(params), page: blogPage(page) };
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/blog/page/[page]">): Promise<Metadata> {
  const { locale, page } = await read(params);
  return blogMetadata(locale, null, page);
}

/** F-051 CA-4: older articles. */
export default async function BlogPageN({ params }: PageProps<"/[locale]/blog/page/[page]">) {
  const { locale, page } = await read(params);
  return <BlogListPage locale={locale} topic={null} page={page} />;
}
