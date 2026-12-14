import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

const { mediaThumbnail } = await import("./Media");

const ORIGINAL = "https://blob.example/media/photo.webp";
const SMALL = "https://blob.example/media/photo-480x640.webp";

describe("mediaThumbnail", () => {
  it("uses the small size's own URL, not Payload's file route", () => {
    expect(mediaThumbnail({ doc: { url: ORIGINAL, sizes: { w480: { url: SMALL } } } })).toBe(SMALL);
  });

  it("falls back to the photo itself when it has no small size", () => {
    expect(mediaThumbnail({ doc: { url: ORIGINAL, sizes: { w480: { url: null } } } })).toBe(
      ORIGINAL,
    );
    expect(mediaThumbnail({ doc: { url: ORIGINAL } })).toBe(ORIGINAL);
  });

  it("has no preview before the photo has a file", () => {
    expect(mediaThumbnail({ doc: {} })).toBeNull();
  });
});
