import { serializeJsonLd, type Thing } from "@/domain/seo/json-ld";

/** F-025 CA-6: structured data for search engines, rendered on the server. */
export function JsonLd({ data }: { data: Thing | Thing[] }) {
  return (
    <script
      type="application/ld+json"
      // `serializeJsonLd` escapes «<», so no text in the data can close the tag.
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
