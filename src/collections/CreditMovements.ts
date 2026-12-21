import type { CollectionConfig, PayloadRequest } from "payload";

import { CREDIT_REASONS } from "@/domain/credit/credit";

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const CREDIT_MOVEMENTS = "credit-movements";

async function body(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await req.json?.();
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });
// Personal data: never kept by a browser or a proxy.
const PRIVATE = { "Cache-Control": "no-store" } as const;

/**
 * F-045: the customers' credit, as a ledger (plan D-1). Append-only like the stock: the server
 * (`src/lib/credit.ts`) inserts the rows, the panel only through «Nuevo ajuste», and a Postgres
 * trigger rejects any UPDATE or DELETE. A movement keeps its author and date: it is its own audit.
 */
export const CreditMovements: CollectionConfig = {
  slug: CREDIT_MOVEMENTS,
  labels: { singular: "Movimiento de saldo", plural: "Saldo a favor" },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  timestamps: false,
  lockDocuments: false,
  admin: {
    group: "Pedidos",
    useAsTitle: "email",
    defaultColumns: ["createdAt", "email", "amount", "reason", "order", "author"],
    description:
      "Abonos y consumos del saldo a favor de cada cliente (por email). Busca un email para ver su saldo. Solo se añaden movimientos: una corrección es un ajuste de signo contrario.",
    pagination: { defaultLimit: 25 },
    listSearchableFields: ["email"],
    components: { beforeListTable: ["/components/admin/CreditAdjust#CreditAdjust"] },
  },
  defaultSort: "-createdAt",
  fields: [
    { name: "email", type: "email", label: "Email", required: true, index: true },
    {
      name: "amount",
      type: "number",
      label: "Importe (Rappen)",
      required: true,
      admin: {
        description: "En céntimos: positivo es un abono, negativo un consumo.",
        components: { Cell: "/components/admin/MoneyCell#MoneyCell" },
      },
    },
    {
      name: "reason",
      type: "select",
      label: "Motivo",
      required: true,
      options: options(CREDIT_REASONS),
    },
    { name: "order", type: "relationship", relationTo: "orders", label: "Pedido" },
    { name: "comment", type: "textarea", label: "Comentario" },
    { name: "author", type: "text", label: "Autor" },
    { name: "createdAt", type: "date", label: "Fecha", required: true, index: true },
  ],
  endpoints: [
    {
      // CA-9: the balance of one email, for the panel.
      path: "/balance",
      method: "get",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const { creditBalance } = await import("@/lib/credit");
        const email = typeof req.query.email === "string" ? req.query.email : "";
        return Response.json(
          { balance: await creditBalance(req.payload, email) },
          { headers: PRIVATE },
        );
      },
    },
    {
      // CA-9: a manual adjustment, with its reason.
      path: "/adjust",
      method: "post",
      handler: async (req) => {
        if (!req.user) return unauthorized();
        const { CreditError, adjustCredit } = await import("@/lib/credit");
        try {
          return Response.json(await adjustCredit(req.payload, req.user, await body(req)), {
            status: 201,
          });
        } catch (error) {
          if (error instanceof CreditError) {
            return Response.json({ errors: error.errors }, { status: 400 });
          }
          throw error;
        }
      },
    },
  ],
};
