import { isDeepStrictEqual } from "node:util";

import { DEMO_CODE, type DemoLot, type ExpiryKind } from "./catalog";

/** D-4: the window, in days from today, where the `soon` lot must expire. */
export const SOON_WINDOW = { from: 10, to: 40 } as const;
const SOON_DAYS = 30;
/** A `far` lot expires in about two years and is replaced once it is less than a year away. */
const FAR_DAYS = 730;
const FAR_MIN_DAYS = 365;

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` plus `days`. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysUntil(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

const TAGS: Record<ExpiryKind, string> = { soon: "SOON", far: "FAR", none: "STD" };

/** Demo lot codes carry their kind and the day they were received: `DEMO-SOON-20261129`. */
export function lotCode(kind: ExpiryKind, today: string): string {
  return `${DEMO_CODE}${TAGS[kind]}-${today.replaceAll("-", "")}`;
}

function kindOf(code: string): ExpiryKind | null {
  const kind = (Object.keys(TAGS) as ExpiryKind[]).find((k) =>
    code.startsWith(`${DEMO_CODE}${TAGS[k]}-`),
  );
  return kind ?? null;
}

/** True when a stored lot still fits its kind today (D-4). */
function fits(kind: ExpiryKind, expiresAt: string | null, today: string): boolean {
  if (kind === "none") return expiresAt === null;
  if (expiresAt === null) return false;
  const days = daysUntil(today, expiresAt);
  return kind === "soon"
    ? days >= SOON_WINDOW.from && days <= SOON_WINDOW.to
    : days >= FAR_MIN_DAYS;
}

export interface StoredLot {
  id: number;
  code: string;
  quantityAvailable: number;
  expiresAt: string | null;
}

export interface LotPlan {
  receive: { code: string; quantity: number; expiresAt: string | null }[];
  adjust: { lotId: number; delta: number }[];
}

/**
 * D-3, D-4: what to receive and adjust so a demo variant has exactly its defined lots today. A
 * lot that no longer fits (or is not defined) goes to 0 by an adjustment; it is never deleted.
 */
export function lotPlan(stored: StoredLot[], wanted: DemoLot[], today: string): LotPlan {
  const plan: LotPlan = { receive: [], adjust: [] };
  const used = new Set<number>();
  for (const lot of wanted) {
    const match = stored.find(
      (candidate) =>
        !used.has(candidate.id) &&
        kindOf(candidate.code) === lot.kind &&
        fits(lot.kind, candidate.expiresAt, today),
    );
    if (match) {
      used.add(match.id);
      const delta = lot.quantity - match.quantityAvailable;
      if (delta !== 0) plan.adjust.push({ lotId: match.id, delta });
    } else if (lot.quantity > 0) {
      const taken = new Set([...stored, ...plan.receive].map((candidate) => candidate.code));
      const base = lotCode(lot.kind, today);
      let code = base;
      for (let n = 2; taken.has(code); n++) code = `${base}-${n}`;
      plan.receive.push({
        code,
        quantity: lot.quantity,
        expiresAt:
          lot.kind === "none" ? null : addDays(today, lot.kind === "soon" ? SOON_DAYS : FAR_DAYS),
      });
    }
  }
  for (const lot of stored) {
    if (!used.has(lot.id) && lot.quantityAvailable > 0) {
      plan.adjust.push({ lotId: lot.id, delta: -lot.quantityAvailable });
    }
  }
  return plan;
}

/** D-3: the keys of `wanted` whose stored value differs, compared as plain data. */
export function changedFields<T extends Record<string, unknown>>(
  stored: Record<string, unknown>,
  wanted: T,
): (keyof T)[] {
  return (Object.keys(wanted) as (keyof T & string)[]).filter(
    (key) => !isDeepStrictEqual(normalize(stored[key]), normalize(wanted[key])),
  );
}

/** Empty strings, `undefined` and `null` all mean "no value" once stored. */
function normalize(value: unknown): unknown {
  if (value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, inner]) => [key, normalize(inner)] as const)
        .filter(([, inner]) => inner !== null),
    );
  }
  return value;
}

/** The visible text of a Lexical document, to compare descriptions without editor metadata. */
export function plainText(node: unknown): string {
  if (typeof node !== "object" || node === null) return "";
  const { text, root, children } = node as { text?: unknown; root?: unknown; children?: unknown };
  if (typeof text === "string") return text;
  if (root !== undefined) return plainText(root);
  return Array.isArray(children) ? children.map(plainText).join("") : "";
}
