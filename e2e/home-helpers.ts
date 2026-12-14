import type { APIRequestContext } from "@playwright/test";

import { api, LOCALES, type Locale } from "./catalog-helpers";

type Row = Record<string, unknown>;

/** Text fields of the home page's blocks and slides that hold one value per language. */
const LOCALIZED = new Set(["title", "text", "buttonLabel", "linkLabel"]);

/** A row of blocks or slides in one language, from a `locale=all` read. */
function inLocale(row: Row, locale: Locale): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (LOCALIZED.has(key)) {
      out[key] = value && typeof value === "object" ? ((value as Row)[locale] ?? null) : value;
    } else if (key === "slides" && Array.isArray(value)) {
      out[key] = (value as Row[]).map((slide) => inLocale(slide, locale));
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Saves the home page as an admin does: es and en as drafts, then de as a draft or published.
 * `blocks(locale)` gives the blocks in that language; ids are carried from one save to the next.
 */
export async function saveHome(
  request: APIRequestContext,
  blocks: (locale: Locale) => Row[],
  publish: boolean,
): Promise<void> {
  let ids: string[][] = [];
  for (const locale of LOCALES) {
    const last = locale === "de";
    const rows = blocks(locale).map((block, i) => ({
      ...block,
      ...(ids[i]?.[0] ? { id: ids[i][0] } : {}),
      ...(Array.isArray(block.slides)
        ? {
            slides: (block.slides as Row[]).map((slide, s) => ({
              ...slide,
              ...(ids[i]?.[s + 1] ? { id: ids[i][s + 1] } : {}),
            })),
          }
        : {}),
    }));
    const status = last && publish ? "published" : "draft";
    const saved = await api<{ result: { blocks: Row[] } }>(
      request,
      "post",
      `/api/globals/home?locale=${locale}&depth=0${status === "draft" ? "&draft=true" : ""}`,
      { blocks: rows, _status: status },
    );
    ids = saved.result.blocks.map((b) => [
      String(b.id),
      ...((b.slides as Row[] | undefined) ?? []).map((s) => String(s.id)),
    ]);
  }
}

/** The published home page in every language, to put back after a test. */
export async function snapshotHome(request: APIRequestContext): Promise<Row[]> {
  const doc = await api<Row>(request, "get", "/api/globals/home?locale=all&depth=0");
  return doc._status === "published" && Array.isArray(doc.blocks) ? (doc.blocks as Row[]) : [];
}

/** Publishes `blocks` (from `snapshotHome`) again, language by language. */
export async function restoreHome(request: APIRequestContext, blocks: Row[]): Promise<void> {
  if (blocks.length === 0) {
    await emptyHome(request);
    return;
  }
  await saveHome(request, (locale) => blocks.map((block) => inLocale(block, locale)), true);
}

/** No blocks: the shop shows the «Brisa» hero (F-027). */
export async function emptyHome(request: APIRequestContext): Promise<void> {
  await api(request, "post", "/api/globals/home?locale=es&depth=0", {
    blocks: [],
    _status: "published",
  });
}
