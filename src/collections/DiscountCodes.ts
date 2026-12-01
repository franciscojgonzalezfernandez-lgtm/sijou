import type { CollectionConfig } from "payload";

import { promotionTypeLabels } from "@/domain/promotions/price";

/**
 * F-017 CA-8: the discount-code model, with no admin screen and no logic in the MVP. Closed to
 * the API; F-101 opens it and adds the checkout rules. Customer and order are plain text until
 * customers (F-007) and orders (F-033) exist.
 */
const closed = {
  read: () => false,
  create: () => false,
  update: () => false,
  delete: () => false,
};

export const DiscountCodes: CollectionConfig = {
  slug: "discount-codes",
  labels: { singular: "Código de descuento", plural: "Códigos de descuento" },
  access: closed,
  admin: { hidden: true, useAsTitle: "code" },
  fields: [
    { name: "code", type: "text", required: true, unique: true },
    {
      name: "type",
      type: "select",
      required: true,
      options: Object.entries(promotionTypeLabels).map(([value, label]) => ({ value, label })),
    },
    { name: "value", type: "number", required: true },
    { name: "products", type: "relationship", relationTo: "products", hasMany: true },
    { name: "categories", type: "relationship", relationTo: "categories", hasMany: true },
    {
      name: "collections",
      type: "relationship",
      relationTo: "product-collections",
      hasMany: true,
    },
    { name: "maxUses", type: "number" },
    { name: "maxUsesPerCustomer", type: "number" },
    { name: "firstPurchaseOnly", type: "checkbox", defaultValue: false },
    { name: "expiresAt", type: "date" },
    { name: "active", type: "checkbox", defaultValue: true },
  ],
};

export const DiscountCodeUses: CollectionConfig = {
  slug: "discount-code-uses",
  labels: { singular: "Uso de código", plural: "Usos de códigos" },
  access: closed,
  admin: { hidden: true },
  timestamps: false,
  fields: [
    { name: "code", type: "relationship", relationTo: "discount-codes", required: true },
    { name: "customer", type: "text" },
    { name: "order", type: "text" },
    { name: "usedAt", type: "date", required: true },
  ],
};
