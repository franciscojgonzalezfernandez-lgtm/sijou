import type { CollectionSlug, Payload, RequestContext } from "payload";

import {
  DETAIL_FIELDS,
  type DemoCatalog,
  type DemoCategory,
  type DemoCollection,
  type DemoHome,
  type DemoShipping,
  type DemoPromotion,
  type DemoImage,
  type DemoProduct,
  type DemoVariant,
  type Texts,
} from "@/domain/demo/catalog";
import { addDays, changedFields, lotPlan, plainText } from "@/domain/demo/diff";
import { type ContentLocale, contentLocales } from "@/domain/products/readiness";
import { ATTRIBUTES } from "@/domain/products/variant-options";
import { zurichToday } from "@/domain/stock/lots";
import { adjustLot, hasMovements, lotsOf, receiveLot } from "@/lib/stock";

import { demoImageName, renderDemoImage } from "./demo-images";

/**
 * F-008: writes the demo catalogue and keeps it as defined (D-3), or removes it (D-5). Only rows
 * with a `demoKey` are read or written (CA-9), and stock only moves through lots (CA-8).
 */

type Doc = Record<string, unknown> & { id: number };

/** The comment on every stock adjustment the demo makes. */
export const DEMO_ADJUSTMENT = "Restauración de la demostración";

/** Text writes skip the publish rule while a product is half updated; the status write applies it. */
const SKIP_PUBLISH: RequestContext = { skipPublishCheck: true };

export interface DemoReport {
  created: string[];
  updated: string[];
  stock: number;
}

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

const ids = (value: unknown): number[] =>
  Array.isArray(value) ? value.flatMap((item) => idOf(item) ?? []) : [];

function paragraph(text: string) {
  return {
    root: {
      type: "root",
      format: "" as const,
      indent: 0,
      version: 1,
      direction: "ltr" as const,
      children: [
        {
          type: "paragraph",
          format: "" as const,
          indent: 0,
          version: 1,
          direction: "ltr" as const,
          textFormat: 0,
          children: [
            { type: "text", text, format: 0, detail: 0, mode: "normal", style: "", version: 1 },
          ],
        },
      ],
    },
  };
}

const local = (value: unknown, locale: ContentLocale): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[locale]
    : undefined;

async function findDemo(payload: Payload, collection: CollectionSlug, key: string) {
  const { docs } = await payload.find({
    collection,
    where: { demoKey: { equals: key } },
    locale: "all",
    depth: 0,
    limit: 1,
    pagination: false,
    overrideAccess: true,
  });
  return docs[0] as Doc | undefined;
}

async function allDemo(payload: Payload, collection: CollectionSlug) {
  const { docs } = await payload.find({
    collection,
    where: { demoKey: { exists: true } },
    locale: "all",
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  return docs as unknown as Doc[];
}

/** Writes localized fields one language at a time, each with its own data. */
async function writeLocales(
  payload: Payload,
  collection: CollectionSlug,
  id: number,
  data: (locale: ContentLocale) => Record<string, unknown>,
  context?: RequestContext,
) {
  for (const locale of contentLocales) {
    await payload.update({
      collection,
      id,
      locale,
      data: data(locale),
      depth: 0,
      overrideAccess: true,
      context,
    });
  }
}

/** Which languages of `texts` differ from what is stored in `field`. */
const textsDiffer = (stored: Doc, field: string, texts: Texts) =>
  contentLocales.some((locale) => (local(stored[field], locale) ?? "") !== texts[locale]);

/**
 * Whether a stored file name is the one `name` asks for. Payload adds "-1", "-2"… when the name
 * is taken, so only the start has to match.
 */
export const sameFile = (stored: unknown, name: string) =>
  typeof stored === "string" && stored.startsWith(name.replace(/\.webp$/, ""));

class DemoWriter {
  readonly report: DemoReport = { created: [], updated: [], stock: 0 };
  private readonly media = new Map<string, number>();
  private readonly categories = new Map<string, number>();
  private readonly products = new Map<string, number>();
  private readonly variants = new Map<string, number>();

  constructor(
    private readonly payload: Payload,
    private readonly today: string,
  ) {}

  async image(image: DemoImage) {
    const stored = await findDemo(this.payload, "media", image.key);
    const name = demoImageName(image);
    const file = async () => {
      const data = await renderDemoImage(image);
      return { data, mimetype: "image/webp", name, size: data.length };
    };
    let id = stored?.id;
    if (!id) {
      const created = await this.payload.create({
        collection: "media",
        locale: "es",
        data: { alt: image.alt.es, demoKey: image.key },
        file: await file(),
        overrideAccess: true,
      });
      id = created.id;
      this.report.created.push(`media ${image.key}`);
    } else if (!sameFile(stored!.filename, name)) {
      // The drawing changed since this photo was uploaded: replace the file, keep the row (and
      // every gallery that points to it).
      await this.payload.update({
        collection: "media",
        id,
        data: {},
        file: await file(),
        overrideAccess: true,
      });
      this.report.updated.push(`media ${image.key}`);
    } else if (!textsDiffer(stored!, "alt", image.alt)) {
      this.media.set(image.key, id);
      return;
    } else {
      this.report.updated.push(`media ${image.key}`);
    }
    await writeLocales(this.payload, "media", id, (locale) => ({ alt: image.alt[locale] }));
    this.media.set(image.key, id);
  }

  async category(category: DemoCategory, position: number) {
    const parent = category.parent ? (this.categories.get(category.parent) ?? null) : null;
    const stored = await findDemo(this.payload, "categories", category.key);
    let id = stored?.id;
    if (!id) {
      const created = await this.payload.create({
        collection: "categories",
        locale: "es",
        data: {
          name: category.name.es,
          slug: category.slug.es,
          parent,
          position,
          status: "draft",
          demoKey: category.key,
        },
        overrideAccess: true,
      });
      id = created.id;
      this.report.created.push(`category ${category.key}`);
    } else if (
      textsDiffer(stored!, "name", category.name) ||
      textsDiffer(stored!, "slug", category.slug) ||
      contentLocales.some(
        (l) => plainText(local(stored!.description, l)) !== category.description[l],
      ) ||
      idOf(stored!.parent) !== parent
    ) {
      await this.payload.update({
        collection: "categories",
        id,
        data: { parent },
        overrideAccess: true,
      });
      this.report.updated.push(`category ${category.key}`);
    } else if (stored!.status === category.status) {
      this.categories.set(category.key, id);
      return;
    }
    await writeLocales(this.payload, "categories", id, (locale) => ({
      name: category.name[locale],
      slug: category.slug[locale],
      description: paragraph(category.description[locale]),
    }));
    await this.payload.update({
      collection: "categories",
      id,
      data: { status: category.status },
      overrideAccess: true,
    });
    this.categories.set(category.key, id);
  }

  private productTexts(product: DemoProduct, locale: ContentLocale, options: unknown[]) {
    return {
      name: product.name[locale],
      slug: product.slug[locale],
      shortDescription: product.shortDescription[locale],
      description: paragraph(product.description[locale]),
      ...Object.fromEntries(
        DETAIL_FIELDS.map((field) => [field, product.details[field]?.[locale] ?? null]),
      ),
      ...(product.options.length > 0 && {
        options: product.options.map((option, i) => {
          const row = (options[i] ?? {}) as { id?: string; values?: { id?: string }[] };
          return {
            ...(row.id && { id: row.id }),
            attribute: option.attribute,
            values: option.values.map((value, j) => ({
              ...(row.values?.[j]?.id && { id: row.values[j].id }),
              code: value.code,
              label: value.label[locale],
            })),
          };
        }),
      }),
    };
  }

  private productDiffers(stored: Doc, product: DemoProduct, categoryIds: number[]) {
    const storedOptions = (stored.options ?? []) as {
      attribute?: string;
      values?: { code?: string; label?: unknown }[];
    }[];
    const options = (locale: ContentLocale | null) =>
      storedOptions.map((option) => ({
        attribute: option.attribute,
        values: (option.values ?? []).map((value) => ({
          code: value.code,
          ...(locale && { label: local(value.label, locale) }),
        })),
      }));
    const wantedOptions = (locale: ContentLocale | null) =>
      product.options.map((option) => ({
        attribute: option.attribute,
        values: option.values.map((value) => ({
          code: value.code,
          ...(locale && { label: value.label[locale] }),
        })),
      }));
    const plain = changedFields(
      {
        restockType: stored.restockType,
        categories: ids(stored.categories),
        options: options(null),
        ...(product.components && {
          components: (
            (stored.components ?? []) as { variant?: unknown; quantity?: unknown }[]
          ).map((row) => ({ variant: idOf(row.variant), quantity: Number(row.quantity) })),
        }),
      },
      {
        restockType: product.restockType,
        categories: categoryIds,
        options: wantedOptions(null),
        ...(product.components && { components: this.componentsOf(product) }),
      },
    );
    const localized = contentLocales.some((locale) => {
      const fields = changedFields(
        {
          name: local(stored.name, locale),
          slug: local(stored.slug, locale),
          shortDescription: local(stored.shortDescription, locale),
          description: plainText(local(stored.description, locale)),
          options: options(locale),
          ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f, local(stored[f], locale)])),
        },
        {
          name: product.name[locale],
          slug: product.slug[locale],
          shortDescription: product.shortDescription[locale],
          description: product.description[locale],
          options: wantedOptions(locale),
          ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f, product.details[f]?.[locale]])),
        },
      );
      return fields.length > 0;
    });
    return plain.length > 0 || localized;
  }

  async product(product: DemoProduct) {
    const categoryIds = product.categories.flatMap((key) => this.categories.get(key) ?? []);
    let stored = await findDemo(this.payload, "products", product.key);
    if (!stored) {
      const created = await this.payload.create({
        collection: "products",
        locale: "es",
        data: {
          ...this.productTexts(product, "es", []),
          status: "draft",
          restockType: product.restockType,
          categories: categoryIds,
          demoKey: product.key,
          ...this.packFields(product),
        },
        overrideAccess: true,
      });
      this.report.created.push(`product ${product.key}`);
      stored = (await findDemo(this.payload, "products", product.key))!;
      await this.writeProductTexts(created.id, product, stored);
    } else if (this.productDiffers(stored, product, categoryIds)) {
      // A changed attribute list gets fresh rows; otherwise the stored rows keep their ids.
      await this.payload.update({
        collection: "products",
        id: stored.id,
        locale: "es",
        data: {
          ...this.productTexts(product, "es", []),
          restockType: product.restockType,
          categories: categoryIds,
          ...(product.components && { components: this.componentsOf(product) }),
        },
        overrideAccess: true,
        context: SKIP_PUBLISH,
      });
      this.report.updated.push(`product ${product.key}`);
      stored = (await findDemo(this.payload, "products", product.key))!;
      await this.writeProductTexts(stored.id, product, stored);
    }
    this.products.set(product.key, stored.id);

    for (const variant of product.variants) await this.variant(stored.id, variant);
    await this.gallery(stored, product);

    if (stored.status !== product.status) {
      await this.payload.update({
        collection: "products",
        id: stored.id,
        data: { status: product.status },
        overrideAccess: true,
      });
      if (!this.report.created.includes(`product ${product.key}`)) {
        this.report.updated.push(`product ${product.key} status`);
      }
    }
  }

  /** F-015: a pack's components, by the ids of variants already written. */
  private componentsOf(product: DemoProduct) {
    return (product.components ?? []).flatMap((c) => {
      const id = this.variants.get(c.variant);
      return id === undefined ? [] : [{ variant: id, quantity: c.quantity }];
    });
  }

  private packFields(product: DemoProduct) {
    if (product.packaging) return { kind: "packaging" as const };
    return product.components
      ? { kind: "pack" as const, components: this.componentsOf(product) }
      : {};
  }

  private async writeProductTexts(id: number, product: DemoProduct, stored: Doc) {
    const rows = (stored.options ?? []) as unknown[];
    await writeLocales(
      this.payload,
      "products",
      id,
      (locale) => this.productTexts(product, locale, rows),
      SKIP_PUBLISH,
    );
  }

  private async variant(productId: number, variant: DemoVariant) {
    const wanted = {
      product: productId,
      sku: variant.sku,
      price: variant.price,
      ...Object.fromEntries(ATTRIBUTES.map((a) => [a, variant.values[a] ?? null])),
      netQuantity: variant.netQuantity ?? null,
      netUnit: variant.netUnit ?? null,
      active: true,
    };
    const stored = await findDemo(this.payload, "variants", variant.key);
    let id = stored?.id;
    if (!id) {
      id = (
        await this.payload.create({
          collection: "variants",
          data: { ...wanted, demoKey: variant.key },
          overrideAccess: true,
        })
      ).id;
      this.report.created.push(`variant ${variant.key}`);
    } else if (changedFields({ ...stored, product: idOf(stored!.product) }, wanted).length > 0) {
      await this.payload.update({
        collection: "variants",
        id,
        data: wanted,
        overrideAccess: true,
      });
      this.report.updated.push(`variant ${variant.key}`);
    }
    this.variants.set(variant.key, id);
    await this.lots(id, variant);
  }

  private async lots(variantId: number, variant: DemoVariant) {
    const plan = lotPlan(await lotsOf(this.payload, variantId), variant.lots, this.today);
    for (const lot of plan.receive) {
      await receiveLot(this.payload, null, {
        variantId,
        code: lot.code,
        quantity: lot.quantity,
        expiresAt: lot.expiresAt ?? "",
      });
    }
    for (const { lotId, delta } of plan.adjust) {
      await adjustLot(this.payload, null, {
        lotId,
        delta,
        reason: "correction",
        comment: DEMO_ADJUSTMENT,
      });
    }
    this.report.stock += plan.receive.length + plan.adjust.length;
  }

  private async gallery(stored: Doc, product: DemoProduct) {
    const wanted = product.photos.flatMap((photo) => {
      const image = this.media.get(photo.image);
      if (image === undefined) return [];
      return [{ image, variants: photo.variants.flatMap((key) => this.variants.get(key) ?? []) }];
    });
    const current = ((stored.gallery ?? []) as { image?: unknown; variants?: unknown }[]).map(
      (row) => ({ image: idOf(row.image), variants: ids(row.variants) }),
    );
    if (changedFields({ gallery: current }, { gallery: wanted }).length === 0) return;
    await this.payload.update({
      collection: "products",
      id: stored.id,
      data: { gallery: wanted },
      overrideAccess: true,
      context: SKIP_PUBLISH,
    });
  }

  async collection(collection: DemoCollection) {
    const stored = await findDemo(this.payload, "product-collections", collection.key);
    const products = collection.products.flatMap((key) => this.products.get(key) ?? []);
    // D-3: a future start date only moves when it gets close, so reruns do not rewrite it.
    const storedFrom = typeof stored?.visibleFrom === "string" ? stored.visibleFrom : null;
    const visibleFrom =
      collection.visibleInDays === undefined
        ? null
        : storedFrom && storedFrom.slice(0, 10) >= addDays(this.today, 300)
          ? storedFrom
          : `${addDays(this.today, collection.visibleInDays)}T00:00:00.000Z`;
    const plain = { products, visibleFrom, status: collection.status };
    let id = stored?.id;
    if (!id) {
      id = (
        await this.payload.create({
          collection: "product-collections",
          locale: "es",
          data: {
            name: collection.name.es,
            slug: collection.slug.es,
            products,
            visibleFrom,
            status: "draft",
            demoKey: collection.key,
          },
          overrideAccess: true,
        })
      ).id;
      this.report.created.push(`collection ${collection.key}`);
    } else {
      const texts =
        textsDiffer(stored!, "name", collection.name) ||
        textsDiffer(stored!, "slug", collection.slug) ||
        contentLocales.some(
          (l) => plainText(local(stored!.description, l)) !== collection.description[l],
        );
      const changed = changedFields(
        { ...stored, products: ids(stored!.products), visibleFrom: storedFrom },
        plain,
      );
      if (!texts && changed.length === 0) return;
      this.report.updated.push(`collection ${collection.key}`);
      if (!texts) {
        await this.payload.update({
          collection: "product-collections",
          id,
          data: plain,
          overrideAccess: true,
        });
        return;
      }
    }
    await writeLocales(this.payload, "product-collections", id, (locale) => ({
      name: collection.name[locale],
      slug: collection.slug[locale],
      description: paragraph(collection.description[locale]),
    }));
    await this.payload.update({
      collection: "product-collections",
      id,
      data: plain,
      overrideAccess: true,
    });
  }

  async home(home: DemoHome) {
    await writeDemoHome(this.payload, home, this.media, this.products, this.report);
  }

  /**
   * F-017: a promotion that started in the past and ends in about a year. The end only moves
   * when it gets close, so reruns do not rewrite it (same rule as the future collection).
   */
  async promotion(promotion: DemoPromotion) {
    const stored = await findDemo(this.payload, "promotions", promotion.key);
    const storedEnd = typeof stored?.endsAt === "string" ? stored.endsAt : null;
    const endsAt =
      storedEnd && storedEnd.slice(0, 10) >= addDays(this.today, 300)
        ? storedEnd
        : `${addDays(this.today, 365)}T00:00:00.000Z`;
    const wanted = {
      name: promotion.name,
      type: promotion.type,
      value: promotion.value,
      products: promotion.products.flatMap((key) => this.products.get(key) ?? []),
      categories: [],
      collections: [],
      startsAt: DEMO_PROMOTION_START,
      endsAt,
      active: true,
    };
    if (!stored) {
      await this.payload.create({
        collection: "promotions",
        data: { ...wanted, demoKey: promotion.key },
        overrideAccess: true,
      });
      this.report.created.push(`promotion ${promotion.key}`);
      return;
    }
    const current = {
      ...stored,
      products: ids(stored.products),
      categories: ids(stored.categories),
      collections: ids(stored.collections),
    };
    if (changedFields(current, wanted).length === 0) return;
    await this.payload.update({
      collection: "promotions",
      id: stored.id,
      data: wanted,
      overrideAccess: true,
    });
    this.report.updated.push(`promotion ${promotion.key}`);
  }
}

/** F-024 D-6: marks the demo home page, so removal never empties the admin's own. */
export const DEMO_HOME_KEY = "home";

type Row = Record<string, unknown>;

/**
 * D-6: fills the home page only while it has no blocks. Texts go in one language at a time: es
 * and en as drafts, de publishes (the publish rule needs all three). Reruns leave it alone.
 */
export async function writeDemoHome(
  payload: Payload,
  home: DemoHome,
  media: ReadonlyMap<string, number>,
  products: ReadonlyMap<string, number>,
  report: DemoReport,
): Promise<void> {
  const stored = (await payload.findGlobal({
    slug: "home",
    draft: true,
    depth: 0,
  })) as unknown as Row;
  // The admin's own home page, or the demo's already published: leave it.
  const filled = Array.isArray(stored.blocks) && stored.blocks.length > 0;
  if (filled && stored.demoKey !== DEMO_HOME_KEY) return;
  if (filled && stored._status === "published") return;
  const collection = await findDemo(payload, "product-collections", home.collection);
  const ref = (map: ReadonlyMap<string, number>, key: string) => map.get(key) ?? null;
  let ids: { block: string[]; slide: string[] } = { block: [], slide: [] };
  const blocks = (l: ContentLocale) => {
    const id = (i: number) => (ids.block[i] ? { id: ids.block[i] } : {});
    const rows: Record<string, unknown>[] = [
      {
        blockType: "hero",
        slides: home.slides.map((slide, i) => ({
          ...(ids.slide[i] ? { id: ids.slide[i] } : {}),
          image: ref(media, slide.image),
          title: slide.title[l],
          text: slide.text[l],
          buttonLabel: slide.button[l],
          link: { type: "product", product: ref(products, slide.product) },
        })),
      },
      {
        blockType: "featuredProducts",
        title: home.featured.title[l],
        products: home.featured.products.flatMap((key) => products.get(key) ?? []),
      },
      // Only with the demo collection (a database without the demo catalogue has none).
      ...(collection
        ? [{ blockType: "featuredCollection", collection: collection.id, limit: 8 }]
        : []),
      {
        blockType: "textImage",
        image: ref(media, home.story.image),
        imageSide: "left",
        title: home.story.title[l],
        text: home.story.text[l],
      },
    ];
    // Ids by position: each language saves the same rows.
    return rows.map((row, i) => ({ ...id(i), ...row }));
  };
  for (const locale of contentLocales) {
    const publish = locale === contentLocales.at(-1);
    const saved = (await payload.updateGlobal({
      slug: "home",
      locale,
      draft: !publish,
      depth: 0,
      overrideAccess: true,
      data: {
        blocks: blocks(locale),
        demoKey: DEMO_HOME_KEY,
        _status: publish ? "published" : "draft",
      } as never,
    })) as unknown as Row;
    const rows = (saved.blocks ?? []) as Row[];
    ids = {
      block: rows.map((row) => String(row.id)),
      slide: ((rows[0]?.slides ?? []) as Row[]).map((row) => String(row.id)),
    };
  }
  report.created.push("home");
}

/** D-6: empties the home page only when it is still the demo's. */
export async function removeDemoHome(payload: Payload, report: RemovalReport): Promise<void> {
  const stored = (await payload.findGlobal({
    slug: "home",
    draft: true,
    depth: 0,
  })) as unknown as Row;
  if (stored.demoKey !== DEMO_HOME_KEY) return;
  await payload.updateGlobal({
    slug: "home",
    overrideAccess: true,
    data: { blocks: [], demoKey: null, _status: "published" } as never,
  });
  report.deleted.push("home");
}

/** F-031 D-6: marks demo shipping rules, so removal never touches the client's own. */
export const DEMO_SHIPPING_KEY = "shipping";

/**
 * Shipping rules of a fresh database: nothing saved (the panel then offers Switzerland's zone,
 * waiting for its rate).
 */
const EMPTY_SHIPPING = { zones: [], freeShippingThreshold: null, blockedCountries: [] };

/** D-6: writes the demo shipping rules only while no zone has a rate (never the client's own). */
export async function writeDemoShipping(
  payload: Payload,
  shipping: DemoShipping,
  report: DemoReport,
): Promise<void> {
  const stored = (await payload.findGlobal({ slug: "shipping", depth: 0 })) as unknown as Row;
  const zones = (stored.zones ?? []) as Row[];
  if (stored.demoKey === DEMO_SHIPPING_KEY) return;
  if (zones.some((zone) => typeof zone.rate === "number")) return;
  await payload.updateGlobal({
    slug: "shipping",
    depth: 0,
    overrideAccess: true,
    data: { ...shipping, demoKey: DEMO_SHIPPING_KEY },
  });
  report.created.push("shipping");
}

/** D-6: back to a fresh database's rules, only while they are still the demo's. */
export async function removeDemoShipping(payload: Payload, report: RemovalReport): Promise<void> {
  const stored = (await payload.findGlobal({ slug: "shipping", depth: 0 })) as unknown as Row;
  if (stored.demoKey !== DEMO_SHIPPING_KEY) return;
  // No zone at all fails the panel's rules on purpose (Switzerland needs one, CA-7), so this
  // write goes straight to the database.
  await payload.db.updateGlobal({
    slug: "shipping",
    data: { ...EMPTY_SHIPPING, demoKey: null },
  });
  report.deleted.push("shipping");
}

/** F-017: the demo promotion is running since before the demo catalogue went live. */
const DEMO_PROMOTION_START = "2026-11-01T00:00:00.000Z";

/** CA-1…CA-9, D-3: creates what is missing and puts back what was changed. */
export async function seedDemo(
  payload: Payload,
  catalog: DemoCatalog,
  today: string = zurichToday(),
): Promise<DemoReport> {
  const writer = new DemoWriter(payload, today);
  for (const image of catalog.images) await writer.image(image);
  for (const [position, category] of catalog.categories.entries()) {
    await writer.category(category, position);
  }
  for (const product of catalog.products) await writer.product(product);
  for (const collection of catalog.collections) await writer.collection(collection);
  for (const promotion of catalog.promotions) await writer.promotion(promotion);
  if (catalog.home) await writer.home(catalog.home);
  if (catalog.shipping) await writeDemoShipping(payload, catalog.shipping, writer.report);
  return writer.report;
}

export interface RemovalReport {
  deleted: string[];
  archived: string[];
  hidden: string[];
}

/**
 * CA-10, D-5: empties demo lots, deletes what has no stock history and archives or hides the
 * rest. Movements are never deleted (constitution IV).
 */
export async function removeDemo(payload: Payload): Promise<RemovalReport> {
  const report: RemovalReport = { deleted: [], archived: [], hidden: [] };
  const variants = await allDemo(payload, "variants");
  for (const variant of variants) {
    for (const lot of await lotsOf(payload, variant.id)) {
      if (lot.quantityAvailable === 0) continue;
      await adjustLot(payload, null, {
        lotId: lot.id,
        delta: -lot.quantityAvailable,
        reason: "correction",
        comment: DEMO_ADJUSTMENT,
      });
    }
  }

  // F-024: before the photos and products it shows.
  await removeDemoHome(payload, report);
  await removeDemoShipping(payload, report);

  for (const promotion of await allDemo(payload, "promotions")) {
    await payload.delete({ collection: "promotions", id: promotion.id, overrideAccess: true });
    report.deleted.push(`promotion ${String(promotion.demoKey)}`);
  }

  const kept = new Set<number>();
  // F-015: packs first, so their components' variants can be deleted.
  const demoProducts = (await allDemo(payload, "products")).sort(
    (a, b) => Number(b.kind === "pack") - Number(a.kind === "pack"),
  );
  for (const product of demoProducts) {
    const own = variants.filter((v) => idOf(v.product) === product.id).map((v) => v.id);
    if (await hasMovements(payload, own)) {
      kept.add(product.id);
      if (product.status !== "archived") {
        await payload.update({
          collection: "products",
          id: product.id,
          data: { status: "archived" },
          overrideAccess: true,
        });
        report.archived.push(`product ${String(product.demoKey)}`);
      }
    } else {
      await payload.delete({ collection: "products", id: product.id, overrideAccess: true });
      report.deleted.push(`product ${String(product.demoKey)}`);
    }
  }

  for (const collection of await allDemo(payload, "product-collections")) {
    await payload.delete({
      collection: "product-collections",
      id: collection.id,
      overrideAccess: true,
    });
    report.deleted.push(`collection ${String(collection.demoKey)}`);
  }

  // Children before parents: a category with children cannot be deleted.
  const categories = await allDemo(payload, "categories");
  const depthOf = (category: Doc): number => {
    const parent = categories.find((c) => c.id === idOf(category.parent));
    return parent ? 1 + depthOf(parent) : 0;
  };
  for (const category of [...categories].sort((a, b) => depthOf(b) - depthOf(a))) {
    const { totalDocs } = await payload.count({
      collection: "products",
      where: { categories: { in: [category.id] } },
      overrideAccess: true,
    });
    const children = await payload.count({
      collection: "categories",
      where: { parent: { equals: category.id } },
      overrideAccess: true,
    });
    if (totalDocs === 0 && children.totalDocs === 0) {
      await payload.delete({ collection: "categories", id: category.id, overrideAccess: true });
      report.deleted.push(`category ${String(category.demoKey)}`);
    } else if (category.status !== "hidden") {
      await payload.update({
        collection: "categories",
        id: category.id,
        data: { status: "hidden" },
        overrideAccess: true,
      });
      report.hidden.push(`category ${String(category.demoKey)}`);
    }
  }

  for (const image of await allDemo(payload, "media")) {
    const { totalDocs } = await payload.count({
      collection: "products",
      where: { "gallery.image": { equals: image.id } },
      overrideAccess: true,
    });
    if (totalDocs > 0) continue;
    await payload.delete({ collection: "media", id: image.id, overrideAccess: true });
    report.deleted.push(`media ${String(image.demoKey)}`);
  }
  return report;
}
