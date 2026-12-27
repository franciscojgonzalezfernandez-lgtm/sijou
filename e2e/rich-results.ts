/**
 * F-071 CA-7: the properties Google requires of each kind of structured data the shop publishes
 * (developers.google.com/search/docs/appearance/structured-data). The Rich Results Test has the
 * last word, once the shop is on its domain; this keeps a change from breaking it before.
 */
type Thing = Record<string, unknown>;

const isThing = (value: unknown): value is Thing =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const filled = (value: unknown) =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== "";
const absolute = (value: unknown) =>
  [value].flat().every((url) => typeof url === "string" && /^https?:\/\//.test(url));
const list = (value: unknown): unknown[] => (value === undefined ? [] : [value].flat());

/** What is missing or wrong in one JSON-LD object; empty when Google would accept it. */
export function richResultProblems(thing: Thing): string[] {
  const problems: string[] = [];
  const type = String(thing["@type"]);
  const need = (owner: Thing, where: string, ...keys: string[]) => {
    for (const key of keys) if (!filled(owner[key])) problems.push(`${where}: no ${key}`);
  };
  const url = (owner: Thing, where: string, key: string) => {
    if (filled(owner[key]) && !absolute(owner[key])) problems.push(`${where}: ${key} is relative`);
  };
  /** A list of nested objects that must not be empty. */
  const each = (key: string, check: (item: Thing, where: string) => void) => {
    const items = list(thing[key]);
    if (items.length === 0) problems.push(`${type}: no ${key}`);
    items.forEach((item, index) => {
      const where = `${type}.${key}[${index}]`;
      if (isThing(item)) check(item, where);
      else problems.push(`${where}: not an object`);
    });
  };

  switch (type) {
    case "Product":
      need(thing, type, "name", "image");
      url(thing, type, "image");
      each("offers", (offer, where) => {
        need(offer, where, "price", "priceCurrency", "availability", "url");
        url(offer, where, "url");
        if (!(Number(offer.price) > 0)) problems.push(`${where}: price is not positive`);
        if (
          !/^https:\/\/schema\.org\/(InStock|OutOfStock|BackOrder)$/.test(
            String(offer.availability),
          )
        )
          problems.push(`${where}: unknown availability`);
      });
      break;
    case "Article":
      need(thing, type, "headline", "image", "datePublished", "dateModified");
      url(thing, type, "image");
      for (const key of ["datePublished", "dateModified"])
        if (filled(thing[key]) && Number.isNaN(Date.parse(String(thing[key]))))
          problems.push(`${type}: ${key} is not a date`);
      each("author", (author, where) => need(author, where, "name"));
      break;
    case "FAQPage":
      each("mainEntity", (question, where) => {
        need(question, where, "name");
        if (!isThing(question.acceptedAnswer) || !filled(question.acceptedAnswer.text))
          problems.push(`${where}: no answer`);
      });
      break;
    case "BreadcrumbList":
      each("itemListElement", (item, where) => {
        need(item, where, "position", "name", "item");
        url(item, where, "item");
      });
      break;
  }
  return problems;
}
