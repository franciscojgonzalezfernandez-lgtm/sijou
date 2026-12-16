import type { CollectionConfig } from "payload";

import { topicMissing, type TopicInput } from "@/domain/blog/readiness";

import { auditHooks } from "./audit";
import { draftStatusField, enforceComplete, readinessEndpoint, type Checker } from "./publishable";
import { expireCatalog, slugField } from "./shared";
import { forgetSlugs, rememberOldSlug } from "./SlugHistory";

const checkTopic: Checker = (doc) => ({
  missing: topicMissing({
    name: doc.name as TopicInput["name"],
    slug: doc.slug as TopicInput["slug"],
  }),
  notices: [],
});

const audit = auditHooks({
  entity: "post-topics",
  localized: true,
  label: (doc) => (typeof doc.name === "string" ? doc.name : `#${String(doc.id)}`),
});

/** The blog's topics (F-051 CA-4): Ingredientes, Uso, Rituales… */
export const PostTopics: CollectionConfig = {
  slug: "post-topics",
  labels: { singular: "Tema del blog", plural: "Temas del blog" },
  defaultSort: "position",
  admin: {
    group: "Contenido",
    useAsTitle: "name",
    defaultColumns: ["name", "status", "position"],
    description: "Cada tema tiene su página con sus artículos.",
  },
  endpoints: [readinessEndpoint("post-topics", checkTopic)],
  fields: [
    {
      name: "publishChecklist",
      type: "ui",
      admin: {
        position: "sidebar",
        components: { Field: "/components/admin/PublishChecklist#PublishChecklist" },
      },
    },
    draftStatusField("Publicado"),
    {
      name: "position",
      type: "number",
      label: "Orden",
      required: true,
      defaultValue: 0,
      min: 0,
      admin: { position: "sidebar", step: 1, description: "Menor primero." },
    },
    { name: "name", type: "text", label: "Nombre", localized: true, required: true },
    slugField("post-topics"),
    {
      name: "description",
      type: "textarea",
      label: "Descripción",
      localized: true,
      admin: { description: "Opcional. Se muestra arriba de la página del tema." },
    },
  ],
  hooks: {
    afterChange: [
      enforceComplete("post-topics", checkTopic),
      rememberOldSlug("topic"),
      audit.afterChange,
      () => expireCatalog(),
    ],
    afterDelete: [forgetSlugs("topic"), audit.afterDelete, () => expireCatalog()],
  },
};
