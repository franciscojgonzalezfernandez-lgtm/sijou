import type { GlobalConfig } from "payload";

import { expireTag } from "@/lib/expire-tag";
import { auditGlobalHooks } from "@/collections/audit";
import { SEASON_SETTINGS, type SeasonSetting } from "@/domain/season/season";
import {
  alertEmailsError,
  DEFAULT_SETTINGS,
  isNonNegativeInteger,
  isValidEmail,
  MAX_ALERT_EMAILS,
} from "@/domain/settings/settings";

/** The admin's names for the options of F-028 CA-1. */
const SEASON_LABELS: Record<SeasonSetting, string> = {
  auto: "Automática (según el calendario)",
  autumn: "Otoño",
  winter: "Invierno",
  spring: "Primavera",
  summer: "Verano",
  off: "Sin animación",
};

/** Cache tag for `getSettings()`. */
export const SETTINGS_TAG = "settings";

const wholeNumber = (value: number | null | undefined) =>
  value === null || value === undefined || isNonNegativeInteger(value)
    ? true
    : "Un número entero, 0 o mayor.";

const email = (value: string | null | undefined) =>
  !value || isValidEmail(value) ? true : "Email no válido.";

const countField = (name: string, label: string, description: string, fallback: number) => ({
  name,
  type: "number" as const,
  label,
  min: 0,
  defaultValue: fallback,
  admin: { step: 1, description },
  validate: wholeNumber,
});

/**
 * Shop settings (F-018 CA-1, CA-2). One row; features read it through `getSettings()`, never
 * directly. Nothing is translated: these are business data, not storefront texts.
 */
export const Settings: GlobalConfig = {
  slug: "settings",
  label: "Configuración",
  admin: { group: "Sistema" },
  // F-018 edge case: two admins, last save wins; no lock that blocks the other one.
  lockDocuments: false,
  access: { read: ({ req }) => Boolean(req.user), update: ({ req }) => Boolean(req.user) },
  fields: [
    {
      type: "tabs",
      tabs: [
        {
          label: "Tienda",
          fields: [
            {
              name: "storeName",
              type: "text",
              label: "Nombre de la tienda",
              required: true,
              defaultValue: DEFAULT_SETTINGS.storeName,
            },
            {
              name: "contactEmail",
              type: "email",
              label: "Email de contacto",
              admin: { description: "Obligatorio antes del lanzamiento." },
              validate: email,
            },
            {
              name: "impressumAddress",
              type: "textarea",
              label: "Dirección para el Impressum",
              admin: { description: "Obligatoria antes del lanzamiento." },
            },
            {
              // F-020 D-1: the shop menu's «Destacados» page shows this collection.
              name: "featuredCollection",
              type: "relationship",
              relationTo: "product-collections",
              label: "Colección de Destacados",
              admin: {
                description:
                  "Sus productos salen en la página «Destacados» del menú. Vacía = la página dice que no hay destacados.",
                components: { Field: "/components/admin/NativeRelationship#NativeRelationship" },
              },
            },
          ],
        },
        {
          label: "Apariencia",
          fields: [
            {
              // F-028 CA-1.
              name: "season",
              type: "select",
              label: "Animación de temporada",
              required: true,
              defaultValue: DEFAULT_SETTINGS.season,
              options: SEASON_SETTINGS.map((value) => ({ value, label: SEASON_LABELS[value] })),
              admin: {
                components: { Field: "/components/admin/NativeSelect#NativeSelect" },
                description:
                  "Lo que cae o flota detrás de toda la tienda. La automática cambia sola el 21 de marzo, el 21 de junio, el 23 de septiembre y el 21 de diciembre.",
              },
            },
          ],
        },
        {
          label: "Stock",
          fields: [
            countField(
              "lowStockThreshold",
              "Umbral de stock bajo (unidades)",
              "Se avisa cuando una variante baja de estas unidades.",
              DEFAULT_SETTINGS.lowStockThreshold,
            ),
            countField(
              "offerDaysBeforeExpiry",
              "Días antes de caducar para pasar a Ofertas",
              "Un lote pasa a Ofertas cuando le quedan estos días.",
              DEFAULT_SETTINGS.offerDaysBeforeExpiry,
            ),
            countField(
              "expiryWarningDays",
              "Días de aviso de caducidad",
              "Se avisa de los lotes que caducan en estos días.",
              DEFAULT_SETTINGS.expiryWarningDays,
            ),
            countField(
              "reservationWarningDays",
              "Días de aviso de una reserva",
              "Se avisa de las reservas a las que les quedan estos días para su fecha máxima.",
              DEFAULT_SETTINGS.reservationWarningDays,
            ),
          ],
        },
        {
          label: "Avisos",
          fields: [
            {
              name: "alertEmails",
              type: "array",
              label: "Emails que reciben los avisos",
              labels: { singular: "Email", plural: "Emails" },
              maxRows: MAX_ALERT_EMAILS,
              admin: {
                description: `Hasta ${MAX_ALERT_EMAILS}. Si no hay ninguno, se usa el email de contacto.`,
              },
              validate: (rows: unknown) =>
                alertEmailsError(rows as { email?: string | null }[] | null) ?? true,
              fields: [
                { name: "email", type: "email", label: "Email", required: true, validate: email },
              ],
            },
          ],
        },
      ],
    },
  ],
  hooks: {
    afterChange: [
      auditGlobalHooks({ entity: "settings", label: "Configuración" }),
      () => expireTag(SETTINGS_TAG),
    ],
  },
};
