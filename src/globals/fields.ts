import {
  type Field,
  type GroupField,
  type RelationshipFieldManyValidation,
  type RelationshipFieldSingleValidation,
  validations,
} from "payload";

import { FIXED_LINKS } from "@/domain/catalog/menu";
import { FIXED_PAGE_LABELS, LINK_TYPE_LABELS, LINK_TYPES } from "@/domain/home/link";

export const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";
const NATIVE_RELATIONSHIP = "/components/admin/NativeRelationship#NativeRelationship";

/** F-016: packaging is not a catalogue product. */
export const NOT_PACKAGING = { kind: { not_equals: "packaging" } } as const;

/**
 * Payload checks a global's relationship choices without the Local API's access override, so a
 * server script (no user, e.g. the demo) could not read any product and every choice would be
 * "invalid". Choices are checked for the admin who makes them; the shop drops anything that is
 * not a shop product when it reads the home page (`shopProductWhere`).
 */
export const validateForAdmins = ((value: unknown, options: { req: { user?: unknown } }) =>
  options.req.user
    ? validations.relationship(value as never, options as never)
    : true) as unknown as RelationshipFieldManyValidation & RelationshipFieldSingleValidation;

type Sibling = { type?: string | null } | undefined;
const when = (type: string) => (_: unknown, sibling: Sibling) => sibling?.type === type;

/**
 * F-024 D-4: a link chosen by type (product, category, collection, fixed page or external URL),
 * so it follows translated slugs in every language. No type = no link.
 */
export function linkField(name = "link", label = "Enlace"): GroupField {
  return {
    name,
    type: "group",
    label,
    fields: [
      {
        name: "type",
        type: "select",
        label: "Lleva a",
        options: LINK_TYPES.map((value) => ({ value, label: LINK_TYPE_LABELS[value] })),
        admin: { description: "Vacío = sin enlace.", components: { Field: NATIVE_SELECT } },
      },
      {
        name: "product",
        type: "relationship",
        relationTo: "products",
        label: "Producto",
        filterOptions: NOT_PACKAGING,
        validate: validateForAdmins,
        admin: {
          condition: when("product"),
          custom: { where: { "where[kind][not_equals]": "packaging" } },
          components: { Field: NATIVE_RELATIONSHIP },
        },
      },
      {
        name: "category",
        type: "relationship",
        relationTo: "categories",
        label: "Categoría",
        admin: {
          condition: when("category"),
          custom: { titleField: "breadcrumb" },
          components: { Field: NATIVE_RELATIONSHIP },
        },
      },
      {
        name: "collection",
        type: "relationship",
        relationTo: "product-collections",
        label: "Colección",
        admin: { condition: when("collection"), components: { Field: NATIVE_RELATIONSHIP } },
      },
      {
        name: "page",
        type: "select",
        label: "Página",
        options: FIXED_LINKS.map((value) => ({ value, label: FIXED_PAGE_LABELS[value] })),
        admin: { condition: when("page"), components: { Field: NATIVE_SELECT } },
      },
      {
        name: "url",
        type: "text",
        label: "URL",
        admin: { condition: when("url"), description: "Completa, empezando por https://" },
      },
    ],
  };
}

/** A photo from Fotos; its alternative text (in 3 languages) is edited there (CA-2). */
export function imageField(label = "Foto"): Field {
  return {
    name: "image",
    type: "upload",
    relationTo: "media",
    label,
    admin: {
      description: "Su texto alternativo, en los 3 idiomas, se edita en Fotos.",
    },
  };
}
