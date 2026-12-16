import type { Locale } from "@/i18n/locales";
import { Link } from "@/components/ui/link";
import type { PostCard } from "@/lib/blog";

const DATE: Intl.DateTimeFormatOptions = { dateStyle: "long", timeZone: "Europe/Zurich" };

/** The articles of one list page: photo, date, title (the card's one link) and excerpt. */
export function PostCards({
  locale,
  posts,
  label,
}: {
  locale: Locale;
  posts: PostCard[];
  label: string;
}) {
  const format = new Intl.DateTimeFormat(locale, DATE);
  return (
    <ul aria-label={label} className="grid gap-x-6 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
      {posts.map((post, index) => (
        <li key={post.id} className="group relative flex flex-col gap-3">
          <div className="bg-surface aspect-[3/2] overflow-hidden rounded-md">
            {post.image && (
              // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={post.image.src}
                srcSet={post.image.srcSet}
                sizes="(min-width: 64rem) 22rem, (min-width: 48rem) 45vw, calc(100vw - 2rem)"
                width={post.image.width}
                height={post.image.height}
                alt=""
                loading={index === 0 ? undefined : "lazy"}
                fetchPriority={index === 0 ? "high" : undefined}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02] motion-reduce:transition-none"
              />
            )}
          </div>
          {post.publishedAt && (
            <p className="type-body-sm text-ink-muted">
              <time dateTime={post.publishedAt}>{format.format(new Date(post.publishedAt))}</time>
            </p>
          )}
          <h2 className="type-heading text-brand">
            <Link
              variant="nav"
              href={{ pathname: "/blog/[slug]", params: { slug: post.slug } }}
              className="text-brand after:absolute after:inset-0 after:content-['']"
            >
              {post.name}
            </Link>
          </h2>
          {post.excerpt && <p className="type-body text-ink">{post.excerpt}</p>}
        </li>
      ))}
    </ul>
  );
}
