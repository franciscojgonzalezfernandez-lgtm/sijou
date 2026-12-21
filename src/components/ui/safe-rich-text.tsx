import { type JSXConvertersFunction, RichText } from "@payloadcms/richtext-lexical/react";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";

import { safeUrl } from "@/domain/pages/content";

/**
 * F-070 (ASVS 5.3.x): the editor accepts any URL scheme, so a link only keeps its `href` when it
 * is http(s), mailto, tel, a path of the shop or an anchor. An internal link has no page to point
 * at here, so it stays plain text (as on the legal pages, F-053 D-6).
 */
const converters: JSXConvertersFunction = ({ defaultConverters }) => ({
  ...defaultConverters,
  link: ({ node, nodesToJSX }) => {
    const children = nodesToJSX({ nodes: node.children });
    const href = node.fields.linkType === "internal" ? null : safeUrl(node.fields.url);
    if (!href) return <>{children}</>;
    return node.fields.newTab ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <a href={href}>{children}</a>
    );
  },
});

/** Rich text from the panel (product and category descriptions) with only safe links. */
export function SafeRichText({ data }: { data: SerializedEditorState }) {
  return <RichText data={data} converters={converters} />;
}
