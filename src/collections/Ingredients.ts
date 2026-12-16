import type { CollectionConfig } from "payload";

import { ingredientMissing } from "@/domain/pages/readiness";

import { auditHooks } from "./audit";
import { draftStatusField, enforceComplete, readinessEndpoint, type Checker } from "./publishable";
import { expireCatalog } from "./shared";

const checkIngredient: Checker = (doc) => ({
  missing: ingredientMissing(doc),
  notices: [],
});

const audit = auditHooks({
  entity: "ingredients",
  localized: true,
  label: (doc) => (typeof doc.name === "string" ? doc.name : `#${String(doc.id)}`),
});

/** Entries of the ingredient glossary (F-050 CA-5), with their articles (F-051 D-6). */
export const Ingredients: CollectionConfig = {
  slug: "ingredients",
  labels: { singular: "Ingrediente", plural: "Ingredientes" },
  defaultSort: "name",
  admin: {
    group: "Contenido",
    useAsTitle: "name",
    defaultColumns: ["name", "inci", "status"],
    description: "Las entradas publicadas salen en la página de tipo «Glosario de ingredientes».",
  },
  endpoints: [readinessEndpoint("ingredients", checkIngredient)],
  fields: [
    {
      name: "auditHistory",
      type: "ui",
      admin: {
        position: "sidebar",
        custom: { entity: "ingredients" },
        components: { Field: "/components/admin/AuditHistoryLink#AuditHistoryLink" },
      },
    },
    {
      name: "publishChecklist",
      type: "ui",
      admin: {
        position: "sidebar",
        components: { Field: "/components/admin/PublishChecklist#PublishChecklist" },
      },
    },
    draftStatusField("Publicado"),
    { name: "name", type: "text", label: "Nombre", localized: true, required: true },
    {
      name: "inci",
      type: "text",
      label: "Nombre INCI",
      admin: { description: "Opcional. Es el mismo en todos los idiomas." },
    },
    { name: "properties", type: "textarea", label: "Propiedades", localized: true },
    {
      name: "products",
      type: "relationship",
      relationTo: "products",
      hasMany: true,
      label: "Productos que lo llevan",
      filterOptions: { kind: { not_equals: "packaging" } },
      admin: {
        custom: { where: { "where[kind][not_equals]": "packaging" } },
        description: "En la tienda solo se enlazan los publicados.",
        components: { Field: "/components/admin/OrderedRelationship#OrderedRelationship" },
      },
    },
    {
      // F-051 D-6
      name: "posts",
      type: "relationship",
      relationTo: "posts",
      hasMany: true,
      label: "Artículos del blog",
      admin: { description: "En la tienda solo se enlazan los publicados." },
    },
  ],
  hooks: {
    afterChange: [
      enforceComplete("ingredients", checkIngredient),
      audit.afterChange,
      () => expireCatalog(),
    ],
    afterDelete: [audit.afterDelete, () => expireCatalog()],
  },
};
