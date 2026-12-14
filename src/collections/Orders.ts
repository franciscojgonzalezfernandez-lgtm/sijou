import type { CollectionConfig, Field } from "payload";

import { locales } from "@/i18n/locales";

const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const ORDERS = "orders";

export const ORDER_STATUSES = { paid: "Pagado", cancelled: "Cancelado" } as const;
export const REFUND_STATUSES = {
  none: "Sin reembolso",
  pending: "Reembolso pendiente",
  done: "Reembolsado",
} as const;
export const LINE_KINDS = { product: "Producto", packaging: "Packaging" } as const;
export const LINE_STATUSES = {
  allocated: "Asignada",
  refunded: "Reembolsada (sin stock)",
} as const;

/** CHF with two decimals, as the panel shows every amount. */
const money = (name: string, label: string): Field => ({
  name,
  type: "number",
  label,
  required: true,
  defaultValue: 0,
  admin: { description: "En céntimos (Rappen)." },
});

/**
 * Orders (F-033). Written only by the payment webhook (`src/lib/orders.ts`), in the same
 * transaction that takes the stock: nobody creates, edits or deletes them through the panel or
 * the API until order management arrives (F-040). Names, SKUs and prices are copies of the moment
 * of the purchase, so later catalogue changes never rewrite an order.
 */
export const Orders: CollectionConfig = {
  slug: ORDERS,
  labels: { singular: "Pedido", plural: "Pedidos" },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  lockDocuments: false,
  admin: {
    group: "Ventas",
    useAsTitle: "number",
    defaultColumns: ["number", "createdAt", "email", "total", "status", "refundStatus"],
    description: "Los pedidos pagados. Los crea el pago; por ahora, solo lectura.",
    pagination: { defaultLimit: 25 },
  },
  defaultSort: "-createdAt",
  fields: [
    {
      type: "row",
      fields: [
        {
          name: "number",
          type: "text",
          label: "Número",
          required: true,
          unique: true,
          index: true,
        },
        {
          name: "status",
          type: "select",
          label: "Estado",
          required: true,
          index: true,
          options: options(ORDER_STATUSES),
          admin: { components: { Field: NATIVE_SELECT } },
        },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "email", type: "email", label: "Email del cliente", required: true, index: true },
        {
          name: "locale",
          type: "select",
          label: "Idioma",
          required: true,
          options: locales.map((value) => ({ value, label: value })),
          admin: { components: { Field: NATIVE_SELECT } },
        },
      ],
    },
    {
      name: "lines",
      type: "array",
      label: "Líneas",
      labels: { singular: "Línea", plural: "Líneas" },
      fields: [
        {
          type: "row",
          fields: [
            { name: "name", type: "text", label: "Producto", required: true },
            { name: "sku", type: "text", label: "SKU" },
            {
              name: "kind",
              type: "select",
              label: "Tipo",
              required: true,
              options: options(LINE_KINDS),
              admin: { components: { Field: NATIVE_SELECT } },
            },
          ],
        },
        {
          type: "row",
          fields: [
            { name: "quantity", type: "number", label: "Cantidad", required: true },
            money("unitPrice", "Precio unitario"),
            money("originalPrice", "Precio sin promoción"),
          ],
        },
        {
          type: "row",
          fields: [
            {
              name: "status",
              type: "select",
              label: "Estado",
              required: true,
              options: options(LINE_STATUSES),
              admin: { components: { Field: NATIVE_SELECT } },
            },
            money("refundedAmount", "Reembolsado"),
          ],
        },
        {
          type: "row",
          fields: [
            { name: "variantId", type: "number", label: "Id de la variante", required: true },
            { name: "promotionId", type: "number", label: "Id de la promoción" },
            { name: "promotionName", type: "text", label: "Promoción" },
          ],
        },
      ],
    },
    {
      type: "row",
      fields: [
        money("subtotal", "Subtotal"),
        money("discount", "Descuentos"),
        money("packagingAmount", "Packaging"),
      ],
    },
    {
      type: "row",
      fields: [
        money("shipping", "Envío"),
        money("total", "Total cobrado"),
        money("refunded", "Reembolsado por falta de stock"),
      ],
    },
    {
      type: "row",
      fields: [
        {
          name: "refundStatus",
          type: "select",
          label: "Reembolso",
          required: true,
          defaultValue: "none",
          index: true,
          options: options(REFUND_STATUSES),
          admin: {
            components: { Field: NATIVE_SELECT },
            description: "«Pendiente»: Stripe no pudo devolver el dinero; hay que repetirlo.",
          },
        },
        { name: "currency", type: "text", label: "Moneda", required: true, defaultValue: "CHF" },
      ],
    },
    { name: "shippingName", type: "text", label: "Destinatario", required: true },
    {
      type: "row",
      fields: [
        { name: "addressLine1", type: "text", label: "Dirección", required: true },
        { name: "addressLine2", type: "text", label: "Dirección (línea 2)" },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "postalCode", type: "text", label: "Código postal", required: true },
        { name: "city", type: "text", label: "Ciudad", required: true },
        { name: "state", type: "text", label: "Cantón o provincia" },
        { name: "country", type: "text", label: "País", required: true },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "phone", type: "text", label: "Teléfono" },
        { name: "company", type: "text", label: "Empresa" },
        { name: "vatId", type: "text", label: "Número de IVA / UID" },
      ],
    },
    { name: "shippingZone", type: "text", label: "Zona de envío" },
    {
      type: "row",
      fields: [
        {
          name: "stripeSessionId",
          type: "text",
          label: "Sesión de Stripe",
          required: true,
          unique: true,
          index: true,
        },
        { name: "stripePaymentIntentId", type: "text", label: "Pago de Stripe", index: true },
      ],
    },
  ],
};
