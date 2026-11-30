import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { demoCatalog } from "@/domain/demo/catalog";

import { sameFile } from "./demo";
import { demoImageName, demoImageSvg, renderDemoImage } from "./demo-images";

describe("demo photos (F-008 D-6)", () => {
  const [jar, ...rest] = demoCatalog.images;

  it("renders every photo as a light 1200 × 1200 WebP", async () => {
    const photos = await Promise.all(demoCatalog.images.map(renderDemoImage));
    for (const data of photos) {
      const meta = await sharp(data).metadata();
      expect(meta.format).toBe("webp");
      expect([meta.width, meta.height]).toEqual([1200, 1200]);
      expect(data.length).toBeLessThan(60_000);
    }
  }, 60_000);

  it("uses no fonts, so any build machine draws the same picture", () => {
    for (const image of demoCatalog.images) expect(demoImageSvg(image)).not.toMatch(/<text/);
  });

  it("names each file after its drawing, so a new drawing gets a new name", () => {
    expect(demoImageName(jar!)).toMatch(/^demo-jar-[0-9a-f]{8}\.webp$/);
    expect(demoImageName(jar!)).toBe(demoImageName(jar!));
    expect(demoImageName({ ...jar!, ink: "#000000" })).not.toBe(demoImageName(jar!));
    const names = new Set(demoCatalog.images.map(demoImageName));
    expect(names.size).toBe(rest.length + 1);
  });

  it("matches a stored name even when Payload added a suffix", () => {
    const name = demoImageName(jar!);
    expect(sameFile(name, name)).toBe(true);
    expect(sameFile(name.replace(".webp", "-1.webp"), name)).toBe(true);
    expect(sameFile("demo-jar.webp", name)).toBe(false);
    expect(sameFile(undefined, name)).toBe(false);
  });
});
