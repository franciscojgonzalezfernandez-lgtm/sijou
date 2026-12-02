import { revalidateTag } from "next/cache";
import { ValidationError, type CollectionConfig, type Field } from "payload";

import {
  isValidPromotionRange,
  isValidPromotionValue,
  promotionTypeLabels,
} from "@/domain/promotions/price";

import { auditHooks } from "./audit";
import { demoKeyField } from "./shared";

export const PROMOTIONS = "promotions";
/** Cache tag of the active promotions (F-017 D-3). */
export const PROMOTIONS_TAG = "promotions";

export const BAD_PROMOTION_RANGE = "La fecha de fin debe ser posterior a la de inicio.";
export const BAD_PROMOTION_VALUE =
  "Porcentaje mayor que 0 y como máximo 100, o importe en CHF mayor que 0; 2 decimales como máximo.";
export const EMPTY_SCOPE = "Elige al menos un producto, una categoría o una colección.";

const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";
const CHECKBOXES = "/components/admin/CheckboxRelationship#CheckboxRelationship";

type Data = Record<string, unknown>;

/** Saving or deleting a promotion shows at once in the shop (D-3). */
function expirePromotions(): void {
  try {
    revalidateTag(PROMOTIONS_TAG, { expire: 0 });
  } catch {
    // Not running inside Next.js (scripts, integration tests).
  }
}

function zurichDate(name: string, label: string, description: string): Field {
  return {
    name,
    type: "date",
    label,
    required: true,
    admin: {
      position: "sidebar",
      description,
      components: { Field: "/components/admin/ZurichDateTime#ZurichDateTime" },
    },
  };
}

const NOT_PACKAGING = { kind: { not_equals: "packaging" } } as const;

export const PACKAGING_HAS_NO_PROMOTIONS = "El packaging no lleva promociones.";

function scope(
  name: string,
  relationTo: "products" | "categories" | "product-collections",
  label: string,
  description?: string,
): Field {
  return {
    name,
    type: "relationship",
    relationTo,
    hasMany: true,
    label,
    // F-016: packaging is not a catalogue product and never takes promotions.
    ...(relationTo === "products" && { filterOptions: NOT_PACKAGING }),
    admin: {
      description,
      components: { Field: CHECKBOXES },
      ...(relationTo === "products" && {
        custom: { where: { "where[kind][not_equals]": "packaging" } },
      }),
    },
  };
}

const audit = auditHooks({
  entity: "promotions",
  label: (doc) => (typeof doc.name === "string" ? doc.name : `#${String(doc.id)}`),
});

/** F-017 CA-1: automatic promotions, applied in the shop without a code. */
export const Promotions: CollectionConfig = {
  slug: PROMOTIONS,
  labels: { singular: "Promoción", plural: "Promociones" },
  admin: {
    group: "Ventas",
    useAsTitle: "name",
    defaultColumns: ["name", "type", "value", "startsAt", "endsAt", "active"],
    description:
      "Rebajas que se aplican solas. Si a un producto le afectan varias, se aplica la que deja el precio más bajo.",
  },
  fields: [
    demoKeyField,
    {
      name: "name",
      type: "text",
      label: "Nombre interno",
      required: true,
      admin: { description: "Solo lo ves tú; no aparece en la tienda." },
    },
    {
      name: "type",
      type: "select",
      label: "Tipo",
      required: true,
      defaultValue: "percentage",
      options: Object.entries(promotionTypeLabels).map(([value, label]) => ({ value, label })),
      admin: { components: { Field: NATIVE_SELECT } },
    },
    {
      name: "value",
      type: "number",
      label: "Valor",
      required: true,
      admin: {
        description: "20 = 20 % si es un porcentaje, o 5 = 5,00 CHF menos si es un importe.",
      },
    },
    scope("products", "products", "Productos"),
    scope("categories", "categories", "Categorías", "Incluye sus subcategorías."),
    scope("collections", "product-collections", "Colecciones"),
    zurichDate("startsAt", "Empieza", "Hora de Zúrich."),
    zurichDate("endsAt", "Termina", "Hora de Zúrich, sin incluir."),
    {
      name: "active",
      type: "checkbox",
      label: "Activa",
      defaultValue: true,
      admin: { position: "sidebar", description: "Desactívala para pausarla sin borrarla." },
    },
  ],
  hooks: {
    beforeValidate: [
      async ({ data, originalDoc, req }) => {
        const pending = (data ?? {}) as Data;
        const pick = (field: string): unknown =>
          field in pending ? pending[field] : (originalDoc as Data | undefined)?.[field];
        const errors: { path: string; message: string }[] = [];
        const value = pick("value");
        if (value !== null && value !== undefined && !isValidPromotionValue(pick("type"), value)) {
          errors.push({ path: "value", message: BAD_PROMOTION_VALUE });
        }
        if (!isValidPromotionRange(pick("startsAt") as string, pick("endsAt") as string)) {
          errors.push({ path: "endsAt", message: BAD_PROMOTION_RANGE });
        }
        const empty = (field: string) => {
          const list = pick(field);
          return !Array.isArray(list) || list.length === 0;
        };
        if (empty("products") && empty("categories") && empty("collections")) {
          errors.push({ path: "products", message: EMPTY_SCOPE });
        }
        const products = pick("products");
        if ("products" in pending && Array.isArray(products) && products.length > 0) {
          const ids = products.map((p: unknown) =>
            typeof p === "object" && p !== null ? (p as { id: unknown }).id : p,
          ) as (number | string)[];
          const { totalDocs } = await req.payload.count({
            collection: "products",
            where: { and: [{ id: { in: ids } }, { kind: { equals: "packaging" } }] },
            req,
          });
          if (totalDocs > 0)
            errors.push({ path: "products", message: PACKAGING_HAS_NO_PROMOTIONS });
        }
        if (errors.length > 0) throw new ValidationError({ collection: PROMOTIONS, errors, req });
        return data;
      },
    ],
    afterChange: [audit.afterChange, () => expirePromotions()],
    afterDelete: [audit.afterDelete, () => expirePromotions()],
  },
};
