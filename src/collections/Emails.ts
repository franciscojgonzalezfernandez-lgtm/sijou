import type { CollectionConfig, PayloadRequest } from "payload";

import {
  EMAIL_STATUSES,
  STATUS_LABELS,
  TEMPLATE_IDS,
  TEMPLATE_LABELS,
} from "@/domain/email/outbox";
import { isLocale } from "@/i18n/locales";
import { EmailError, renderStoredEmail, resendEmail, sendTestEmail } from "@/lib/email/outbox";

export const EMAILS = "emails";

// Read-only react-select fails axe (aria-hidden-focus); the native select does not.
const NATIVE_SELECT = "/components/admin/NativeSelect#NativeSelect";

const LOCALE_LABELS = { es: "Español", en: "Inglés", de: "Alemán" } as const;

function idOf(value: unknown): number | undefined {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function body(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    return ((await req.json?.()) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function refused(error: unknown): Response {
  if (error instanceof EmailError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  throw error;
}

/**
 * F-006: the outbox (ADR-07, plan D-1) and the log of every email (CA-6). Read-only in the panel
 * and the API: only `src/lib/email/outbox.ts` writes rows, with SQL, so an email can be queued
 * inside the caller's transaction (CA-2). Resend and the test email are endpoints of their own.
 */
export const Emails: CollectionConfig = {
  slug: EMAILS,
  labels: { singular: "Email", plural: "Emails" },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  lockDocuments: false,
  admin: {
    group: "Sistema",
    useAsTitle: "subject",
    defaultColumns: ["createdAt", "to", "template", "locale", "subject", "status", "attempts"],
    description:
      "Todos los emails que envía la tienda. Fuera de producción, y hasta verificar el dominio, se capturan: no salen, pero se ven aquí tal como llegarían.",
    pagination: { defaultLimit: 25 },
    components: { beforeListTable: ["/components/admin/TestEmailButton#TestEmailButton"] },
  },
  defaultSort: "-createdAt",
  indexes: [{ fields: ["status", "nextAttemptAt"] }],
  fields: [
    {
      name: "preview",
      type: "ui",
      admin: { components: { Field: "/components/admin/EmailPreview#EmailPreview" } },
    },
    {
      type: "row",
      fields: [
        { name: "to", type: "email", label: "Destinatario", required: true, index: true },
        {
          name: "status",
          type: "select",
          label: "Estado",
          required: true,
          index: true,
          options: EMAIL_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
          admin: { components: { Field: NATIVE_SELECT } },
        },
      ],
    },
    { name: "subject", type: "text", label: "Asunto" },
    {
      type: "row",
      fields: [
        {
          name: "template",
          type: "select",
          label: "Plantilla",
          required: true,
          options: TEMPLATE_IDS.map((value) => ({ value, label: TEMPLATE_LABELS[value] })),
          admin: { components: { Field: NATIVE_SELECT } },
        },
        {
          name: "locale",
          type: "select",
          label: "Idioma",
          required: true,
          options: Object.entries(LOCALE_LABELS).map(([value, label]) => ({ value, label })),
          admin: { components: { Field: NATIVE_SELECT } },
        },
      ],
    },
    {
      type: "row",
      fields: [
        { name: "attempts", type: "number", label: "Intentos", required: true, defaultValue: 0 },
        {
          name: "nextAttemptAt",
          type: "date",
          label: "Próximo intento",
          admin: { components: { Field: "/components/admin/ReadOnlyDate#ReadOnlyDate" } },
        },
        {
          name: "sentAt",
          type: "date",
          label: "Enviado",
          admin: { components: { Field: "/components/admin/ReadOnlyDate#ReadOnlyDate" } },
        },
      ],
    },
    { name: "lastError", type: "textarea", label: "Último error" },
    {
      name: "idempotencyKey",
      type: "text",
      label: "Clave de idempotencia",
      required: true,
      unique: true,
      index: true,
    },
    {
      name: "resendOf",
      type: "relationship",
      relationTo: EMAILS,
      label: "Reenvío de",
      admin: {
        components: { Field: "/components/admin/NativeRelationship#NativeRelationship" },
      },
    },
    {
      name: "requestedBy",
      type: "text",
      label: "Pedido por",
      admin: { description: "Quién lo reenvió o pidió la prueba desde el panel." },
    },
    { name: "providerId", type: "text", label: "Id en Resend", index: true },
    {
      // F-041 CA-6 (plan D-6): the order this email is about, so its detail can list them.
      name: "order",
      type: "relationship",
      relationTo: "orders",
      label: "Pedido",
      index: true,
      admin: {
        components: { Field: "/components/admin/NativeRelationship#NativeRelationship" },
      },
    },
    {
      // F-070: the template's data can hold a secret link; the API never returns it.
      name: "data",
      type: "json",
      access: { read: () => false },
      admin: { hidden: true },
    },
    { name: "lockedUntil", type: "date", admin: { hidden: true } },
    { name: "sensitive", type: "checkbox", defaultValue: false, admin: { hidden: true } },
  ],
  endpoints: [
    {
      // CA-6, D-8: a pending copy linked to the original.
      path: "/:id/resend",
      method: "post",
      handler: async (req) => {
        if (!req.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return Response.json({ error: "Not found" }, { status: 404 });
        try {
          return Response.json(await resendEmail(req.payload, id, req.user.email), {
            status: 201,
          });
        } catch (error) {
          return refused(error);
        }
      },
    },
    {
      // D-10: a test email to the admin who asks, in the chosen language.
      path: "/test",
      method: "post",
      handler: async (req) => {
        if (!req.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const { locale } = await body(req);
        if (!isLocale(locale)) {
          return Response.json({ error: "Idioma no válido." }, { status: 400 });
        }
        return Response.json(await sendTestEmail(req.payload, req.user.email, locale), {
          status: 201,
        });
      },
    },
    {
      // The email as it was (or would be) sent, for the panel's preview.
      path: "/:id/preview",
      method: "get",
      handler: async (req) => {
        if (!req.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const id = idOf(req.routeParams?.id);
        if (id === undefined) return Response.json({ error: "Not found" }, { status: 404 });
        try {
          return Response.json(await renderStoredEmail(req.payload, id));
        } catch (error) {
          return refused(error);
        }
      },
    },
  ],
};
