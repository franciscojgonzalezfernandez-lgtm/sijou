/** What a rich text (Lexical) holds besides text: internal links and images (F-050). */

/** Collections an internal link may point to. */
export const LINKABLE = [
  "pages",
  "products",
  "categories",
  "product-collections",
  "posts",
] as const;
export type Linkable = (typeof LINKABLE)[number];

export interface InternalLink {
  collection: Linkable;
  id: number;
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null;

function idOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  return isNode(value) && typeof value.id === "number" ? value.id : null;
}

/** Every node of a document, depth first. */
function nodesOf(doc: unknown): Node[] {
  const visit = (node: unknown): Node[] =>
    isNode(node)
      ? [node, ...(Array.isArray(node.children) ? node.children.flatMap(visit) : [])]
      : [];
  return isNode(doc) ? visit(doc.root) : [];
}

/** The document a link node points to, or null for an external or an incomplete link. */
export function linkedDoc(fields: unknown): InternalLink | null {
  if (!isNode(fields) || fields.linkType !== "internal" || !isNode(fields.doc)) return null;
  const { relationTo, value } = fields.doc;
  const id = idOf(value);
  const collection = LINKABLE.find((slug) => slug === relationTo);
  return collection && id !== null ? { collection, id } : null;
}

export const linkKey = ({ collection, id }: InternalLink): string => `${collection}:${id}`;

/** An external address as written in the editor, or null when a browser should not follow it. */
export function safeUrl(url: unknown): string | null {
  return typeof url === "string" && /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(url.trim())
    ? url.trim()
    : null;
}

/** Every internal link of the documents, once each. */
export function internalLinks(...docs: unknown[]): InternalLink[] {
  const links = docs
    .flatMap(nodesOf)
    .flatMap((node) => (node.type === "link" ? (linkedDoc(node.fields) ?? []) : []));
  return [...new Map(links.map((link) => [linkKey(link), link])).values()];
}

/** Ids of the photos placed inside the documents, once each. */
export function imageIds(...docs: unknown[]): number[] {
  const ids = docs
    .flatMap(nodesOf)
    .flatMap((node) => (node.type === "upload" ? (idOf(node.value) ?? []) : []));
  return [...new Set(ids)];
}
