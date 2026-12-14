import { revalidateTag } from "next/cache";
import type { PayloadRequest } from "payload";

import type { Localized } from "@/domain/home/blocks";

type Data = Record<string, unknown>;

/**
 * Runs a `locale: "all"` read without leaving `req.locale` at "all": the rest of the save goes on
 * in the language being edited (the bug F-023 found in the product publish check).
 */
export async function keepingLocale<T>(req: PayloadRequest, read: () => Promise<T>): Promise<T> {
  const locale = req.locale;
  try {
    return await read();
  } finally {
    req.locale = locale;
  }
}

/** One localized value in every language: the stored ones, with the one being saved on top. */
export function overlay(stored: unknown, pending: unknown, locale: unknown): Localized {
  const merged: Record<string, unknown> = {
    ...(typeof stored === "object" && stored !== null ? (stored as Data) : {}),
  };
  if (locale === "all") {
    if (typeof pending === "object" && pending !== null) Object.assign(merged, pending);
  } else if (typeof locale === "string" && pending !== undefined) {
    merged[locale] = pending;
  }
  return merged;
}

export function idOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (typeof value === "object" && value !== null && "id" in value) return idOf(value.id);
  return null;
}

/** Rows of a stored array or blocks field, by their `id`. */
export function byId(rows: unknown): Map<string, Data> {
  const map = new Map<string, Data>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows as Data[]) {
    if (typeof row?.id === "string") map.set(row.id, row);
  }
  return map;
}

/** Expires a cache tag at once; a no-op outside Next.js (scripts, integration tests). */
export function revalidate(tag: string): void {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Not running inside Next.js: nothing cached to expire.
  }
}
