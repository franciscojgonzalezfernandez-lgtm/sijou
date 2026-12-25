import type { CollectionConfig, Field, PayloadRequest } from "payload";

import { EXCHANGE_KINDS, EXCHANGE_REASONS, EXCHANGE_STATUSES } from "@/domain/orders/exchanges";
import { EDIT_SETTLEMENTS } from "@/domain/orders/edits";
import { REFUND_SOURCES } from "@/domain/orders/refunds";
import { LINE_STATUS_LABELS, ORDER_STATUS_LABELS, ordersCsv } from "@/domain/orders/management";
import { resolveSettings } from "@/domain/settings/settings";
import { locales } from "@/i18n/locales";
import {
  OrderError,
  addNote,
  addShipment,
  changeStatus,
  exportWhere,
  markShipmentDelivered,
  ordersForExport,
} from "@/lib/order-management";
import { closeExchange, openExchange, receiveExchange, sendReplacement } from "@/lib/exchanges";
import { packingSlipHtml } from "@/lib/packing-slip";

const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const ORDERS = "orders";

export const ORDER_STATUSES = ORDER_STATUS_LABELS;
export const REFUND_STATUSES = {
  none: "Sin reembolso",
  pending: "Reembolso pendiente",
  done: "Reembolsado",
} as const;
export const LINE_KINDS = { product: "Producto", packaging: "Packaging" } as const;
export const ORDER_KINDS = { sale: "Venta", reservation: "Reserva" } as const;
export const LINE_STATUSES = LINE_STATUS_LABELS;

/** CHF with two decimals, as the panel shows every amount. */
const money = (name: string, label: string): Field => ({
  name,
  type: "number",
  label,
  required: true,
  defaultValue: 0,
  admin: { description: "En céntimos (Rappen)." },
});

/** Fields the management panel (F-040) shows itself: kept as list columns, out of the form. */
const inPanel = () => false;

const READ_ONLY_DATE = "/components/admin/ReadOnlyDate#ReadOnlyDate";
// Personal data: never kept by a browser or a proxy.
const PRIVATE = { "Cache-Control": "no-store" } as const;

function idOf(value: unknown): number | undefined {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function body(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await req.json?.();
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Refusals in the shape of Payload's validation errors, so the panel reads them the same way. */
function refused(error: unknown): Response {
  if (error instanceof OrderError) {
    return Response.json({ errors: error.errors }, { status: error.status });
  }
  throw error;
}

const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

/**
 * Orders (F-033, F-040). Created only by the payment webhook (`src/lib/orders.ts`), in the same
 * transaction that takes the stock. Nobody creates, edits or deletes them through Payload's
 * generic API: the admin's actions are the endpoints below (`src/lib/order-management.ts`), each
 * one a transaction that checks the state machine and writes the history. Names, SKUs and prices
 * are copies of the moment of the purchase, so later catalogue changes never rewrite an order.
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
    // CA-1: number, date, customer, total, state and country; search by number, email or name.
    defaultColumns: ["number", "createdAt", "shippingName", "total", "status", "country"],
    listSearchableFields: ["number", "email", "shippingName"],
    description:
      "Los pedidos pagados. Los crea el pago; aquí se preparan, se envían y se marcan como entregados.",
    pagination: { defaultLimit: 25 },
    components: { beforeListTable: ["/components/admin/OrderFilters#OrderFilters"] },
  },
  defaultSort: "-createdAt",
  // F-060 D-5: one payment makes at most one order of each kind, however often Stripe calls.
  indexes: [{ fields: ["stripeSessionId", "kind"], unique: true }],
  fields: [
    {
      // F-040: state, actions, shipments, notes and history, above the order's data.
      name: "management",
      type: "ui",
      admin: { components: { Field: "/components/admin/OrderPanel#OrderPanel" } },
    },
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
          // The management panel shows the state and changes it; here it would go stale.
          admin: { components: { Field: NATIVE_SELECT }, condition: inPanel },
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
      admin: { condition: inPanel },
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
            // F-043: units given back, by any refund.
            {
              name: "refundedQuantity",
              type: "number",
              label: "Unidades reembolsadas",
              required: true,
              defaultValue: 0,
            },
          ],
        },
        {
          type: "row",
          fields: [
            { name: "variantId", type: "number", label: "Id de la variante", required: true },
            { name: "promotionId", type: "number", label: "Id de la promoción" },
            { name: "promotionName", type: "text", label: "Promoción" },
            // F-014 D-12: sold from the lots on offer.
            { name: "offer", type: "checkbox", label: "Vendida de Ofertas", defaultValue: false },
          ],
        },
        {
          // F-060 CA-13: the latest date promised when it was reserved; later changes keep it.
          name: "reservedUntil",
          type: "date",
          label: "Fecha máxima de la reserva",
          admin: { components: { Field: READ_ONLY_DATE } },
        },
        // F-041 CA-7 (plan D-10): the product's first photo when it was bought.
        { name: "image", type: "relationship", relationTo: "media", label: "Foto" },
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
        {
          ...money("total", "Total"),
          admin: {
            description:
              "En céntimos (Rappen). Lo cobrado por Stripe es el total menos el saldo a favor.",
            components: { Cell: "/components/admin/MoneyCell#MoneyCell" },
          },
        } as Field,
        money("refunded", "Reembolsado"),
      ],
    },
    {
      type: "row",
      fields: [
        // F-045 CA-5: the part of the total paid with store credit.
        money("credit", "Pagado con saldo a favor"),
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
          // F-060 CA-6: a mixed cart makes one order of each kind, with one payment.
          name: "kind",
          type: "select",
          label: "Tipo de pedido",
          required: true,
          defaultValue: "sale",
          options: options(ORDER_KINDS),
          admin: { components: { Field: NATIVE_SELECT } },
        },
        {
          name: "linkedOrder",
          type: "relationship",
          relationTo: ORDERS,
          label: "Pedido pagado a la vez",
          // The management panel links it; Payload's picker fails axe.
          admin: { hidden: true },
        },
      ],
    },
    {
      // F-053 CA-4: the version of the terms in force when the order was paid.
      name: "termsVersion",
      type: "text",
      label: "Condiciones aceptadas",
      admin: {
        readOnly: true,
        description: "Versión y fecha de las condiciones generales vigentes al pagar.",
      },
    },
    {
      type: "row",
      fields: [
        {
          name: "stripeSessionId",
          type: "text",
          label: "Sesión de Stripe",
          required: true,
          index: true,
        },
        { name: "stripePaymentIntentId", type: "text", label: "Pago de Stripe", index: true },
        {
          name: "paymentMethod",
          type: "text",
          label: "Método de pago",
          admin: { description: "Como lo llama Stripe: card, twint…" },
        },
      ],
    },
    {
      // F-041 CA-3 (plan D-4): the secret of the customer's «Mis pedidos» link. Whoever has it
      // sees the order's state, so the orders API never returns it.
      name: "accessToken",
      type: "text",
      required: true,
      unique: true,
      index: true,
      access: { read: () => false, create: () => false, update: () => false },
      admin: { hidden: true },
    },
    // F-040: shown and written by the management panel, never by the generic form.
    {
      name: "shipments",
      type: "array",
      label: "Envíos",
      labels: { singular: "Envío", plural: "Envíos" },
      admin: { hidden: true },
      fields: [
        { name: "carrier", type: "text", label: "Transportista", required: true },
        { name: "trackingNumber", type: "text", label: "Número de seguimiento" },
        { name: "trackingUrl", type: "text", label: "Enlace de seguimiento" },
        { name: "paidByShop", type: "checkbox", label: "Lo paga la tienda", defaultValue: false },
        { name: "lineIds", type: "json", label: "Líneas" },
        {
          name: "shippedAt",
          type: "date",
          label: "Enviado",
          required: true,
          admin: { components: { Field: READ_ONLY_DATE } },
        },
        {
          name: "deliveredAt",
          type: "date",
          label: "Entregado",
          admin: { components: { Field: READ_ONLY_DATE } },
        },
        { name: "createdBy", type: "text", label: "Registrado por" },
      ],
    },
    {
      // F-044: exchanges and EU withdrawals, written by the management panel (plan D-1).
      name: "exchanges",
      type: "array",
      label: "Cambios y devoluciones",
      labels: { singular: "Caso", plural: "Casos" },
      admin: { hidden: true },
      fields: [
        {
          name: "kind",
          type: "select",
          label: "Tipo",
          required: true,
          options: options(EXCHANGE_KINDS),
        },
        { name: "reason", type: "select", label: "Motivo", options: options(EXCHANGE_REASONS) },
        { name: "comment", type: "textarea", label: "Comentario" },
        {
          name: "status",
          type: "select",
          label: "Estado",
          required: true,
          options: options(EXCHANGE_STATUSES),
        },
        { name: "lines", type: "json", label: "Líneas devueltas" },
        { name: "returnCost", type: "number", label: "Coste del envío de vuelta (Rappen)" },
        { name: "refundDue", type: "number", label: "Importe a reembolsar (Rappen)" },
        { name: "shipmentId", type: "text", label: "Envío de la sustitución" },
        { name: "createdAt", type: "date", label: "Abierto", required: true },
        { name: "createdBy", type: "text", label: "Abierto por" },
        { name: "receivedAt", type: "date", label: "Recibido" },
        { name: "closedAt", type: "date", label: "Cerrado" },
      ],
    },
    {
      // F-043: every refund, from the panel, from Stripe's dashboard or for lack of stock.
      name: "refunds",
      type: "array",
      label: "Reembolsos",
      labels: { singular: "Reembolso", plural: "Reembolsos" },
      admin: { hidden: true },
      fields: [
        // Plan D-2, D-5: one row per Stripe refund, whichever way it arrived.
        {
          name: "stripeRefundId",
          type: "text",
          label: "Id en Stripe",
          required: true,
          unique: true,
        },
        { name: "amount", type: "number", label: "Importe (Rappen)", required: true },
        // F-045 D-15: the part of the amount that went back as store credit.
        { name: "credit", type: "number", label: "De ello, como saldo (Rappen)", defaultValue: 0 },
        { name: "shipping", type: "number", label: "Envío incluido (Rappen)", defaultValue: 0 },
        { name: "lines", type: "json", label: "Líneas" },
        { name: "restocked", type: "json", label: "Vuelto al stock" },
        { name: "reason", type: "textarea", label: "Motivo" },
        {
          name: "source",
          type: "select",
          label: "Origen",
          required: true,
          options: options(REFUND_SOURCES),
        },
        { name: "exchangeId", type: "text", label: "Desistimiento" },
        { name: "requestId", type: "text", label: "Formulario" },
        { name: "createdAt", type: "date", label: "Fecha", required: true },
        { name: "createdBy", type: "text", label: "Hecho por" },
      ],
    },
    {
      // F-042 plan D-7: each edit before shipping, as it was confirmed.
      name: "edits",
      type: "array",
      label: "Ediciones",
      labels: { singular: "Edición", plural: "Ediciones" },
      admin: { hidden: true },
      fields: [
        { name: "requestId", type: "text", label: "Formulario", required: true, unique: true },
        { name: "address", type: "json", label: "Dirección (antes y después)" },
        { name: "removed", type: "json", label: "Quitado" },
        { name: "added", type: "json", label: "Añadido" },
        { name: "shippingBefore", type: "number", label: "Envío antes (Rappen)", required: true },
        { name: "shippingAfter", type: "number", label: "Envío después (Rappen)", required: true },
        { name: "totalBefore", type: "number", label: "Total antes (Rappen)", required: true },
        { name: "totalAfter", type: "number", label: "Total después (Rappen)", required: true },
        { name: "difference", type: "number", label: "Diferencia (Rappen)", required: true },
        {
          name: "settlement",
          type: "select",
          label: "Liquidación",
          required: true,
          options: options(EDIT_SETTLEMENTS),
        },
        { name: "credit", type: "number", label: "Abonado como saldo (Rappen)", defaultValue: 0 },
        { name: "card", type: "number", label: "Devuelto a la tarjeta (Rappen)", defaultValue: 0 },
        // F-042 plan D-10: a dearer edit.
        { name: "creditUsed", type: "number", label: "Tomado del saldo (Rappen)", defaultValue: 0 },
        { name: "due", type: "number", label: "Por cobrar (Rappen)", defaultValue: 0 },
        { name: "waived", type: "number", label: "No cobrado (Rappen)", defaultValue: 0 },
        { name: "revertedAt", type: "date", label: "Revertida el" },
        { name: "stripeRefundId", type: "text", label: "Reembolso en Stripe" },
        { name: "createdAt", type: "date", label: "Fecha", required: true },
        { name: "createdBy", type: "text", label: "Hecho por" },
      ],
    },
    {
      name: "notes",
      type: "array",
      label: "Notas internas",
      labels: { singular: "Nota", plural: "Notas" },
      admin: { hidden: true },
      fields: [
        { name: "text", type: "textarea", label: "Nota", required: true },
        { name: "author", type: "text", label: "Autor" },
        {
          name: "at",
          type: "date",
          label: "Fecha",
          required: true,
          admin: { components: { Field: READ_ONLY_DATE } },
        },
      ],
    },
    {
      name: "history",
      type: "array",
      label: "Historial de estados",
      labels: { singular: "Cambio", plural: "Cambios" },
      admin: { hidden: true },
      fields: [
        { name: "from", type: "text", label: "De" },
        { name: "to", type: "text", label: "A", required: true },
        { name: "by", type: "text", label: "Quién" },
        {
          name: "at",
          type: "date",
          label: "Cuándo",
          required: true,
          admin: { components: { Field: READ_ONLY_DATE } },
        },
      ],
    },
  ],
  endpoints: [
    {
      // F-061 CA-5: a new latest date for a variant's overdue reservations. Before `/:id` routes.
      path: "/reservations/new-date",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const data = await body(req);
        const variant = idOf(data.variant);
        if (variant === undefined) return notFound();
        try {
          const { setNewDate } = await import("@/lib/reservation-choices");
          return Response.json(await setNewDate(req.payload, req.user, variant, data.until));
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // CA-7: the list's filters, as a CSV for Excel. Before `/:id` routes so it is not an id.
      path: "/export",
      method: "get",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        try {
          const orders = await ordersForExport(
            req.payload,
            exportWhere(req.query.where, req.query.search),
            req.user,
          );
          const day = new Date().toISOString().slice(0, 10);
          return new Response(ordersCsv(orders), {
            headers: {
              ...PRIVATE,
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="pedidos-${day}.csv"`,
            },
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // CA-10: the slip that goes in the parcel.
      path: "/:id/packing-slip",
      method: "get",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        const order = await req.payload
          .findByID({ collection: ORDERS, id, depth: 0, overrideAccess: true })
          .catch(() => null);
        if (!order) return notFound();
        const settings = resolveSettings(
          await req.payload.findGlobal({ slug: "settings", depth: 0 }),
        );
        return new Response(packingSlipHtml(order, settings.storeName), {
          headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" },
        });
      },
    },
    {
      // F-041 CA-6: the emails queued for this order, oldest first.
      path: "/:id/emails",
      method: "get",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        const { docs } = await req.payload.find({
          collection: "emails",
          where: { order: { equals: id } },
          sort: "createdAt",
          limit: 200,
          depth: 0,
          overrideAccess: true,
          select: { template: true, to: true, status: true, createdAt: true, sentAt: true },
        });
        return Response.json(
          {
            emails: docs.map((email) => ({
              id: email.id,
              template: email.template,
              to: email.to,
              status: email.status,
              createdAt: email.createdAt,
              sentAt: email.sentAt ?? null,
            })),
          },
          { headers: PRIVATE },
        );
      },
    },
    {
      // CA-2: a manual transition.
      path: "/:id/status",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          return Response.json(await changeStatus(req.payload, req.user, id, (await body(req)).to));
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // CA-4: a parcel leaves.
      path: "/:id/shipments",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          return Response.json(await addShipment(req.payload, req.user, id, await body(req)), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // CA-5: a parcel arrived.
      path: "/:id/shipments/:shipmentId/delivered",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        const shipmentId = req.routeParams?.shipmentId;
        if (id === undefined || typeof shipmentId !== "string") return notFound();
        try {
          return Response.json(await markShipmentDelivered(req.payload, req.user, id, shipmentId));
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-044 CA-1, CA-7: opens an exchange or an EU withdrawal.
      path: "/:id/exchanges",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          return Response.json(await openExchange(req.payload, req.user, id, await body(req)), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-044 CA-2…CA-5, CA-8: the next step of a case.
      path: "/:id/exchanges/:exchangeId/:step",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        const exchangeId = req.routeParams?.exchangeId;
        const step = req.routeParams?.step;
        if (id === undefined || typeof exchangeId !== "string") return notFound();
        try {
          if (step === "received") {
            return Response.json(
              await receiveExchange(req.payload, req.user, id, exchangeId, await body(req)),
            );
          }
          if (step === "replacement") {
            return Response.json(
              await sendReplacement(req.payload, req.user, id, exchangeId, await body(req)),
              { status: 201 },
            );
          }
          if (step === "close") {
            return Response.json(await closeExchange(req.payload, req.user, id, exchangeId));
          }
          return notFound();
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-043 CA-1…CA-6: a refund from the panel.
      path: "/:id/refunds",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          // Loaded on use: it reaches Stripe, which the Payload CLI has no business loading.
          const { refundOrder } = await import("@/lib/refunds");
          return Response.json(await refundOrder(req.payload, req.user, id, await body(req)), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-042 plan D-11: the payments of the order's edits, for the panel (never their links).
      path: "/:id/payments",
      method: "get",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        const { paymentsOfOrder } = await import("@/lib/order-payments");
        return Response.json({ payments: await paymentsOfOrder(req.payload, id) });
      },
    },
    {
      // F-042 plan D-14: closes a payment that could not be undone, without charging it.
      path: "/:id/payments/close",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        const input = await body(req);
        const paymentId = idOf(input.paymentId);
        if (paymentId === undefined) return notFound();
        const { closePayment } = await import("@/lib/order-payments");
        const result = await closePayment(req.payload, req.user, id, paymentId);
        return result.ok
          ? Response.json(result)
          : Response.json(
              { errors: [{ path: "status", message: result.message }] },
              { status: 409 },
            );
      },
    },
    {
      // F-042: what an edit would change, without writing anything.
      path: "/:id/edits/preview",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          const { previewEdit } = await import("@/lib/order-edits");
          return Response.json(await previewEdit(req.payload, id, await body(req)));
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-042 CA-1…CA-6: an edit before shipping.
      path: "/:id/edits",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          // Loaded on use: it reaches Stripe, which the Payload CLI has no business loading.
          const { applyEdit } = await import("@/lib/order-edits");
          return Response.json(await applyEdit(req.payload, req.user, id, await body(req)), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // F-043 (F-033 note): repeats a failed out-of-stock refund with its own key.
      path: "/:id/refunds/shortage",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          const { retryShortageRefund } = await import("@/lib/refunds");
          return Response.json(await retryShortageRefund(req.payload, req.user, id));
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // CA-6: an internal note.
      path: "/:id/notes",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return notFound();
        try {
          return Response.json(await addNote(req.payload, req.user, id, (await body(req)).text), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
  ],
};
