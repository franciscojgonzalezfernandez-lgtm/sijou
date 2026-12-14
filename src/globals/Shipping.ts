import { type GlobalBeforeChangeHook, type GlobalConfig, ValidationError } from "payload";

import { auditGlobalHooks } from "@/collections/audit";
import { isValidAmount } from "@/domain/settings/settings";
import { type RawShipping, shippingRulesErrors } from "@/domain/shipping/shipping";

import { revalidate } from "./localized";

/** Cache tag of `getShippingRules()` (F-031). */
export const SHIPPING_TAG = "shipping";

const amount =
  (empty: string) =>
  (value: number | null | undefined): true | string =>
    value === null || value === undefined || isValidAmount(value) ? true : empty;

const CHF = "Importe en CHF, 0 o mayor, con 2 decimales como máximo.";

const countryPicker = {
  Field: "/components/admin/CountryPicker#CountryPicker",
};

/**
 * CA-2, CA-4, CA-7: a country in one zone at most, Switzerland always in a zone and never blocked.
 * A save from the panel also makes the values the client's own (D-6: `demoKey` goes away).
 */
const enforceRules: GlobalBeforeChangeHook = ({ data, req }) => {
  const problems = shippingRulesErrors(data as RawShipping);
  if (problems.length > 0) {
    throw new ValidationError({
      global: "shipping",
      // The reason also goes in the label: Payload can drop `data` in production (see Home.ts).
      errors: problems.map(({ path, message }) => ({ path, message, label: message })),
      req,
    });
  }
  const saved = data as Record<string, unknown>;
  return req.user ? { ...saved, demoKey: null } : saved;
};

/**
 * Shipping rules (F-031 CA-1): zones with a flat rate, free-shipping thresholds and blocked
 * countries, on one screen. The shop reads them through `getShippingRules()`, never directly.
 */
export const Shipping: GlobalConfig = {
  slug: "shipping",
  label: "Envíos",
  admin: {
    group: "Ventas",
    description:
      "A qué países se envía y cuánto cuesta. Tarifa fija por pedido según la zona del país.",
  },
  lockDocuments: false,
  access: { read: ({ req }) => Boolean(req.user), update: ({ req }) => Boolean(req.user) },
  fields: [
    {
      name: "zones",
      type: "array",
      label: "Zonas",
      labels: { singular: "Zona", plural: "Zonas" },
      minRows: 1,
      defaultValue: [{ name: "Suiza", countries: ["CH"] }],
      admin: {
        description: "Un país solo puede estar en una zona. Suiza tiene que estar en una.",
        components: { RowLabel: "/components/admin/ZoneRowLabel#ZoneRowLabel" },
      },
      fields: [
        { name: "name", type: "text", label: "Nombre", required: true },
        {
          name: "countries",
          type: "text",
          hasMany: true,
          label: "Países",
          required: true,
          admin: { components: countryPicker },
        },
        {
          name: "rate",
          type: "number",
          label: "Tarifa (CHF)",
          required: true,
          min: 0,
          admin: { step: 0.05, description: "Precio fijo por pedido, en CHF. 0 = gratis." },
          validate: (value: number | null | undefined) =>
            value === null || value === undefined
              ? "Pon la tarifa de la zona."
              : amount(CHF)(value),
        },
        {
          name: "freeShippingThreshold",
          type: "number",
          label: "Envío gratis a partir de (CHF)",
          min: 0,
          admin: { step: 0.05, description: "Vacío = se usa el general." },
          validate: amount(CHF),
        },
      ],
    },
    {
      // D-2: moved here from Configuración (F-018).
      name: "freeShippingThreshold",
      type: "number",
      label: "Envío gratis a partir de (CHF)",
      min: 0,
      admin: {
        step: 0.05,
        description: "Para todas las zonas sin umbral propio. Vacío = sin envío gratis.",
      },
      validate: amount(CHF),
    },
    {
      name: "blockedCountries",
      type: "text",
      hasMany: true,
      label: "Países bloqueados",
      admin: {
        description:
          "No se envía a estos países aunque estén en una zona. Suiza no se puede bloquear: es necesaria para TWINT.",
        components: countryPicker,
      },
    },
    {
      // D-6: set by `pnpm demo`; a save from the panel clears it.
      name: "demoKey",
      type: "text",
      admin: { hidden: true },
    },
  ],
  hooks: {
    beforeChange: [enforceRules],
    afterChange: [
      auditGlobalHooks({ entity: "shipping", label: "Envíos" }),
      () => revalidate(SHIPPING_TAG),
    ],
  },
};
