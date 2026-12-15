import { describe, expect, it } from "vitest";

import { motif as autumn } from "./autumn";
import { bar, circle } from "./motif";
import { motif as spring } from "./spring";
import { motif as summer } from "./summer";
import { motif as winter } from "./winter";

const MOTIFS = { autumn, winter, spring, summer };
const fills = (motif: typeof autumn, depth: number) =>
  Array.from({ length: motif.colors }, (_, color) => motif.layers({ color, depth })[0]!.fill);

describe("seasonal motifs (F-028 CA-3)", () => {
  it.each(Object.entries(MOTIFS))("CA-3: %s draws every colour at every depth", (_, motif) => {
    for (const depth of [0.35, 0.6, 1]) {
      for (let color = 0; color < motif.colors; color++) {
        const layers = motif.layers({ color, depth });
        expect(layers.length).toBeGreaterThan(0);
        for (const layer of layers) {
          expect(layer.d).toMatch(/^M[^a-z]*[\d\sA-Za-z.-]*Z$/);
          expect(layer.d).not.toContain("NaN");
          expect(layer.fill).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });

  it("CA-3: only summer rises, at every moment of its bob", () => {
    for (const [season, { motion }] of Object.entries(MOTIFS)) {
      const speeds = [0.35, 1].flatMap((depth) =>
        [-1, 1].map((bob) => motion.fall + motion.depthFall * depth + motion.bob * bob),
      );
      if (season === "summer") expect(Math.max(...speeds)).toBeLessThan(0);
      else expect(Math.min(...speeds)).toBeGreaterThan(0);
    }
  });

  it("CA-3: spring is the most colourful: five flowers and a green leaf", () => {
    expect(new Set(fills(spring, 1)).size).toBe(6);
    expect(spring.layers({ color: 0, depth: 1 })).toHaveLength(2);
    expect(spring.layers({ color: 0, depth: 0.4 })).toHaveLength(1);
  });

  it("builds circles and bars as path data", () => {
    expect(circle(0, 0, 2)).toBe("M-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z");
    expect(bar(0, 0, 10, 0, 2)).toBe("M0 1L10 1L10 -1L0 -1Z");
  });
});
