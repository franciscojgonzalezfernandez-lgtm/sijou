import { describe, expect, it } from "vitest";

import {
  createWind,
  EDGE,
  GUST,
  LEAF_COLORS,
  leafCount,
  MAX_LEAVES,
  NARROW_WIDTH,
  shouldAnimate,
  spawnLeaf,
  sprigPose,
  stepLeaf,
  stepWind,
} from "./breeze";

/** A repeatable sequence in [0, 1). */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}
const constant = (value: number) => () => value;

describe("leafCount", () => {
  it("CA-1: at most 9 leaves on narrow screens and 16 on the rest", () => {
    expect(leafCount(320)).toBe(MAX_LEAVES.narrow);
    expect(leafCount(NARROW_WIDTH - 1)).toBe(9);
    expect(leafCount(NARROW_WIDTH)).toBe(MAX_LEAVES.wide);
    expect(leafCount(2560)).toBe(16);
  });
});

describe("shouldAnimate", () => {
  it("CA-5: animates only without reduced motion and without data saving", () => {
    expect(shouldAnimate({ reducedMotion: false, saveData: false })).toBe(true);
    expect(shouldAnimate({ reducedMotion: true, saveData: false })).toBe(false);
    expect(shouldAnimate({ reducedMotion: false, saveData: true })).toBe(false);
    expect(shouldAnimate({ reducedMotion: true, saveData: true })).toBe(false);
  });
});

describe("stepWind", () => {
  it("CA-2: stays calm and bounded over ten minutes, with gusts now and then", () => {
    const wind = createWind();
    const random = seeded(7);
    let min = Infinity;
    let max = -Infinity;
    let gusts = 0;
    let previousNext = wind.nextGust;
    for (let i = 0; i < 60 * 600; i++) {
      const strength = stepWind(wind, 1 / 60, random);
      min = Math.min(min, strength);
      max = Math.max(max, strength);
      if (wind.nextGust > previousNext) gusts++;
      previousNext = wind.nextGust;
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThan(3);
    // A gust every 6–13 s: between 46 and 100 in ten minutes.
    expect(gusts).toBeGreaterThan(40);
    expect(gusts).toBeLessThan(101);
  });

  it("CA-2: a gust lifts the wind and then dies away", () => {
    const wind = createWind();
    const calm = stepWind(wind, 1, constant(1));
    expect(wind.gustTarget).toBe(0);
    wind.nextGust = 0.05;
    const peak = Math.max(...Array.from({ length: 30 }, () => stepWind(wind, 0.1, constant(1))));
    expect(wind.gustTarget).toBeLessThan(GUST.minStrength + GUST.strengthRange);
    expect(peak).toBeGreaterThan(calm + 0.5);
    for (let i = 0; i < 40; i++) stepWind(wind, 0.1, constant(1));
    expect(wind.gust).toBeLessThan(0.2);
  });

  it("is frame-rate independent: one big step does not overshoot the gust", () => {
    const wind = createWind();
    wind.nextGust = 0;
    stepWind(wind, 5, constant(0.5));
    expect(wind.gust).toBeLessThanOrEqual(GUST.minStrength + GUST.strengthRange);
    expect(wind.nextGust).toBe(GUST.minGap + 0.5 * GUST.gapRange);
  });
});

describe("spawnLeaf", () => {
  it("scatters the first leaves over the screen", () => {
    const leaf = spawnLeaf(1000, 800, constant(0.5), true);
    expect(leaf).toMatchObject({ x: 500, y: 400, vx: 0 });
    expect(leaf.depth).toBeCloseTo(0.675);
    expect(leaf.color).toBe(3);
  });

  it("starts later leaves above the top, shifted upwind", () => {
    const low = spawnLeaf(1000, 800, constant(0), false);
    const high = spawnLeaf(1000, 800, constant(0.999), false);
    expect(low.x).toBe(-300);
    expect(high.x).toBeLessThanOrEqual(800);
    expect(low.y).toBe(-30);
    expect(high.y).toBeLessThan(-140);
    expect(high.color).toBe(LEAF_COLORS - 1);
  });
});

describe("stepLeaf", () => {
  it("CA-1: falls and drifts with the wind", () => {
    const leaf = spawnLeaf(1000, 800, constant(0.5), true);
    const { x, y } = leaf;
    for (let i = 0; i < 60; i++) stepLeaf(leaf, 1 / 60, 1.5, 1000, 800, constant(0.5));
    expect(leaf.y).toBeGreaterThan(y + 20);
    expect(leaf.x).toBeGreaterThan(x);
  });

  it("CA-1: re-enters above the top once it falls past the bottom", () => {
    const leaf = spawnLeaf(1000, 800, constant(0.5), true);
    leaf.y = 800 + EDGE + 1;
    stepLeaf(leaf, 0.01, 0.6, 1000, 800, constant(0.2));
    expect(leaf.y).toBeLessThan(0);
  });

  it("wraps from one side to the other", () => {
    const right = spawnLeaf(1000, 800, constant(0.5), true);
    right.x = 1000 + EDGE + 1;
    stepLeaf(right, 0.001, 0.6, 1000, 800, constant(0.5));
    expect(right.x).toBe(-EDGE);

    const left = spawnLeaf(1000, 800, constant(0.5), true);
    left.x = -EDGE - 10;
    left.vx = -100;
    stepLeaf(left, 0.001, 0, 1000, 800, constant(0.5));
    expect(left.x).toBe(1000 + EDGE);
  });
});

describe("sprigPose", () => {
  it("CA-2: the sprig leans further in a stronger wind and every leaf flutters", () => {
    const calm = sprigPose(0.6, 0, 8);
    const gust = sprigPose(2, 0, 8);
    expect(gust.lean).toBeGreaterThan(calm.lean);
    expect(calm.leaves).toHaveLength(8);
    const later = sprigPose(0.6, 1.3, 8);
    expect(later.leaves).not.toEqual(calm.leaves);
    for (const angle of gust.leaves) expect(Math.abs(angle)).toBeLessThan(20);
  });
});
