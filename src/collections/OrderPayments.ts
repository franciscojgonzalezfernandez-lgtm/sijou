import type { CollectionConfig } from "payload";

import { PAYMENT_STATUSES } from "@/domain/orders/edits";

// Read-only react-select fails axe (aria-hidden-focus); the native select does not.
const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";

const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });

/**
 * F-042 CA-4, plan D-10 to D-14 (and F-040 CA-9): what a dearer edit still has to charge. Not an
 * order, so it never shows in the orders list: this is the «Pendientes de pago» tab. Read-only in
 * the panel and the API; only `src/lib/order-payments.ts` writes rows, with SQL, inside the
 * transactions of the edit, the webhook and the 7-day revert.
 */
export const OrderPayments: CollectionConfig = {
  slug: "order-payments",
  labels: { singular: "Pago pendiente", plural: "Pendientes de pago" },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  lockDocuments: false,
  admin: {
    group: "Ventas",
    useAsTitle: "edit",
    defaultColumns: ["order", "email", "amount", "creditUsed", "status", "expiresAt"],
    description:
      "Diferencias de pedidos editados que la clienta aún tiene que pagar. Hasta que se pagan, el pedido no se puede enviar; a los 7 días sin pagar, la edición se deshace.",
    pagination: { defaultLimit: 25 },
  },
  defaultSort: "-createdAt",
  indexes: [{ fields: ["status", "expiresAt"] }],
  fields: [
    {
      type: "row",
      fields: [
        {
          name: "order",
          type: "relationship",
          relationTo: "orders",
          label: "Pedido",
          required: true,
          index: true,
        },
        { name: "email", type: "email", label: "Email", required: true, index: true },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "amount", type: "number", label: "Por pagar (Rappen)", required: true },
        { name: "creditUsed", type: "number", label: "Tomado del saldo (Rappen)", defaultValue: 0 },
        {
          name: "status",
          type: "select",
          label: "Estado",
          required: true,
          defaultValue: "pending",
          index: true,
          options: Object.entries(PAYMENT_STATUSES).map(([value, label]) => ({ value, label })),
          admin: { components: { Field: NATIVE_SELECT } },
        },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "expiresAt", type: "date", label: "Fecha límite", required: true },
        { name: "paidAt", type: "date", label: "Pagado el" },
        { name: "revertedAt", type: "date", label: "Revertido el" },
      ],
    },
    { name: "edit", type: "text", label: "Edición", required: true, unique: true },
    { name: "stripeSessionId", type: "text", label: "Sesión de Stripe" },
    { name: "stripePaymentIntentId", type: "text", label: "Pago en Stripe" },
    // The link itself and the order as it was: never read through the API (plan D-12, D-14).
    {
      name: "token",
      type: "text",
      required: true,
      unique: true,
      access: { read: () => false },
      admin: { hidden: true },
    },
    { name: "snapshot", type: "json", access: { read: () => false }, admin: { hidden: true } },
  ],
  endpoints: [
    {
      // Plan D-14: a payment that could not be undone is closed by hand, without charging it.
      path: "/:id/close",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const id = Number(req.routeParams?.id);
        if (!Number.isInteger(id) || id <= 0) {
          return Response.json({ error: "Not found" }, { status: 404 });
        }
        const { closePayment } = await import("@/lib/order-payments");
        const result = await closePayment(req.payload, req.user, id);
        return result.ok
          ? Response.json(result)
          : Response.json(
              { errors: [{ path: "status", message: result.message }] },
              { status: 409 },
            );
      },
    },
  ],
};
