import { type JSXConvertersFunction, RichText } from "@payloadcms/richtext-lexical/react";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";

import { linkedDoc, linkKey, safeUrl } from "@/domain/pages/content";
import type { HomeImage } from "@/lib/home";
import type { StorePage } from "@/lib/pages";

export const PAGE_IMAGE_SIZES = "(min-width: 48rem) 42rem, calc(100vw - 2rem)";

export function PageImage({ image, priority = false }: { image: HomeImage; priority?: boolean }) {
  return (
    // F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.src}
      srcSet={image.srcSet}
      sizes={PAGE_IMAGE_SIZES}
      width={image.width}
      height={image.height}
      alt={image.alt}
      loading={priority ? undefined : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      className="bg-surface h-auto w-full rounded-md"
    />
  );
}

const HEADINGS = {
  h2: "type-subtitle text-brand mt-4",
  h3: "type-heading text-brand mt-2",
  h4: "type-body text-ink font-semibold",
} as const;

/** CA-2: semantic HTML from the editor's tree; anything it does not know is not rendered. */
function converters(page: Pick<StorePage, "hrefs" | "photos">): JSXConvertersFunction {
  return ({ defaultConverters }) => ({
    ...defaultConverters,
    heading: ({ node, nodesToJSX }) => {
      // The page title is the only H1; the editor offers H2 to H4.
      const Tag = node.tag === "h3" || node.tag === "h4" ? node.tag : "h2";
      return <Tag className={HEADINGS[Tag]}>{nodesToJSX({ nodes: node.children })}</Tag>;
    },
    quote: ({ node, nodesToJSX }) => (
      <blockquote className="border-accent text-ink-muted border-l-2 pl-4">
        {nodesToJSX({ nodes: node.children })}
      </blockquote>
    ),
    list: ({ node, nodesToJSX }) => {
      const Tag = node.tag === "ol" ? "ol" : "ul";
      return (
        <Tag className={`${Tag === "ol" ? "list-decimal" : "list-disc"} flex flex-col gap-1 pl-6`}>
          {nodesToJSX({ nodes: node.children })}
        </Tag>
      );
    },
    link: ({ node, nodesToJSX }) => {
      const children = nodesToJSX({ nodes: node.children });
      const target = linkedDoc(node.fields);
      const href = target ? page.hrefs[linkKey(target)] : safeUrl(node.fields.url);
      // D-6: a link to something the shop does not show is plain text, never a 404.
      if (!href) return <>{children}</>;
      return (
        <a
          href={href}
          className="text-accent-ink underline decoration-1 underline-offset-4 hover:decoration-2"
        >
          {children}
        </a>
      );
    },
    upload: ({ node }) => {
      const { value } = node as { value?: unknown };
      const id = typeof value === "object" && value !== null && "id" in value ? value.id : value;
      const image = typeof id === "number" ? page.photos[id] : undefined;
      return image ? <PageImage image={image} /> : null;
    },
  });
}

export function PageText({
  data,
  page,
}: {
  data: SerializedEditorState;
  page: Pick<StorePage, "hrefs" | "photos">;
}) {
  return (
    <div className="type-body flex flex-col gap-4">
      <RichText data={data} converters={converters(page)} disableContainer />
    </div>
  );
}
