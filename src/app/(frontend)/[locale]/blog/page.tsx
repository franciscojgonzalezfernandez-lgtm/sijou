import type { Metadata } from "next";

import { blogMetadata, BlogListPage } from "@/components/blog/blog-list";
import { localeOf } from "@/i18n/paths";

export async function generateMetadata({ params }: PageProps<"/[locale]/blog">): Promise<Metadata> {
  return blogMetadata(await localeOf(params), null, 1);
}

/** F-051 CA-4: the blog's newest articles. */
export default async function BlogIndex({ params }: PageProps<"/[locale]/blog">) {
  return <BlogListPage locale={await localeOf(params)} topic={null} page={1} />;
}
