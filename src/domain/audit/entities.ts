/**
 * Entities the audit log records (F-018 CA-3). F-013, F-017 and F-033/F-040 add theirs when they
 * create their collections, with a label, in the same migration (plan: "Contrato").
 */
export const AUDITED_ENTITIES = {
  products: "Producto",
  variants: "Variante",
  lots: "Lote",
  promotions: "Promoción",
  settings: "Configuración",
  home: "Portada",
  announcement: "Barra de avisos",
  shipping: "Envíos",
  pages: "Página",
  ingredients: "Ingrediente",
  posts: "Artículo",
  "post-topics": "Tema del blog",
  // F-042 plan D-7: order edits, written by the server (orders have no Payload hooks).
  orders: "Pedido",
} as const;

export type AuditedEntity = keyof typeof AUDITED_ENTITIES;

/** Entities whose rows the server writes itself, in SQL, without Payload's hooks (F-042 D-7). */
export const SERVER_AUDITED: readonly AuditedEntity[] = ["orders"];

export const AUDIT_ACTIONS = {
  create: "Creación",
  update: "Edición",
  delete: "Borrado",
  status: "Cambio de estado",
} as const;
