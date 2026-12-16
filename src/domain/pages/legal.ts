/** F-053: the legal pages of the shop, their fixed order and what they need to be published. */

export const LEGAL_KINDS = ["impressum", "terms", "privacy", "returns", "shipping"] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

/** Admin names (Spanish, like the panel). */
export const LEGAL_LABELS: Record<LegalKind, string> = {
  impressum: "Impressum / Aviso legal",
  terms: "Condiciones generales",
  privacy: "Política de privacidad",
  returns: "Cambios y devoluciones",
  shipping: "Envíos",
};

export const isLegalKind = (value: unknown): value is LegalKind =>
  LEGAL_KINDS.includes(value as LegalKind);

export interface LegalInput {
  legal?: unknown;
  legalVersion?: unknown;
  legalDate?: unknown;
}

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** CA-4: Spanish sentences with what a legal page lacks; empty when it can be published. */
export function legalMissing(page: LegalInput): string[] {
  return [
    ...(isLegalKind(page.legal) ? [] : ["Falta el tipo de página legal."]),
    ...(hasText(page.legalVersion) ? [] : ["Falta la versión."]),
    ...(hasText(page.legalDate) && !Number.isNaN(Date.parse(String(page.legalDate)))
      ? []
      : ["Falta la fecha de entrada en vigor."]),
  ];
}

/** D-2: the sentence that refuses a second published page of one legal kind. */
export function legalConflict(kind: LegalKind, other: string): string {
  return `Ya está publicada «${other}» como ${LEGAL_LABELS[kind]}: despublícala antes.`;
}

/** D-4: what an order keeps, «2027-1 · 2027-01-15». */
export function versionLabel(version: string, date: string): string {
  return `${version.trim()} · ${date.slice(0, 10)}`;
}

/** The footer and checkout order of legal pages (CA-2). */
export function byLegalOrder<T extends { legal: LegalKind }>(pages: readonly T[]): T[] {
  return [...pages].sort((a, b) => LEGAL_KINDS.indexOf(a.legal) - LEGAL_KINDS.indexOf(b.legal));
}
