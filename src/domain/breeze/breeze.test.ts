import { describe, expect, it } from "vitest";

import {
  createWind,
  EDGE,
  GUST,
  MAX_PARTICLES,
  type Motion,
  NARROW_WIDTH,
  particleCount,
  shouldAnimate,
  spawnParticle,
  sprigPose,
  stepParticle,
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
/** The olive leaves of F-027. */
const FALL: Motion = { fall: 26, depthFall: 34, bob: 10, carry: 70, drift: 28, spin: 1 };
const RISE: Motion = { ...FALL, fall: -14, depthFall: -18, bob: 8 };
const constant = (value: number) => () => value;

describe("particleCount", () => {
  it("CA-1: at most 9 leaves on narrow screens and 16 on the rest", () => {
    expect(particleCount(320)).toBe(MAX_PARTICLES.narrow);
    expect(particleCount(NARROW_WIDTH - 1)).toBe(9);
    expect(particleCount(NARROW_WIDTH)).toBe(MAX_PARTICLES.wide);
    expect(particleCount(2560)).toBe(16);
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

describe("spawnParticle", () => {
  it("scatters the first leaves over the screen", () => {
    const leaf = spawnParticle(1000, 800, constant(0.5), true, 6);
    expect(leaf).toMatchObject({ x: 500, y: 400, vx: 0 });
    expect(leaf.depth).toBeCloseTo(0.675);
    expect(leaf.color).toBe(3);
  });

  it("starts later leaves above the top, shifted upwind", () => {
    const low = spawnParticle(1000, 800, constant(0), false, 6);
    const high = spawnParticle(1000, 800, constant(0.999), false, 6);
    expect(low.x).toBe(-300);
    expect(high.x).toBeLessThanOrEqual(800);
    expect(low.y).toBe(-30);
    expect(high.y).toBeLessThan(-140);
    expect(high.color).toBe(5);
  });
});

describe("stepParticle", () => {
  it("CA-1: falls and drifts with the wind", () => {
    const leaf = spawnParticle(1000, 800, constant(0.5), true, 6);
    const { x, y } = leaf;
    for (let i = 0; i < 60; i++) stepParticle(leaf, 1 / 60, 1.5, 1000, 800, constant(0.5), FALL, 6);
    expect(leaf.y).toBeGreaterThan(y + 20);
    expect(leaf.x).toBeGreaterThan(x);
  });

  it("CA-1: re-enters above the top once it falls past the bottom", () => {
    const leaf = spawnParticle(1000, 800, constant(0.5), true, 6);
    leaf.y = 800 + EDGE + 1;
    stepParticle(leaf, 0.01, 0.6, 1000, 800, constant(0.2), FALL, 6);
    expect(leaf.y).toBeLessThan(0);
  });

  it("F-028 CA-3: summer light rises and re-enters below the bottom", () => {
    const mote = spawnParticle(1000, 800, constant(0.5), true, 3);
    for (let i = 0; i < 60; i++) {
      stepParticle(mote, 1 / 60, 0.6, 1000, 800, constant(0.5), RISE, 3);
    }
    expect(mote.y).toBeLessThan(400);
    mote.y = -EDGE - 1;
    stepParticle(mote, 0.01, 0.6, 1000, 800, constant(0.5), RISE, 3);
    expect(mote.y).toBe(890);
    expect(mote.color).toBe(1);
  });

  it("wraps from one side to the other", () => {
    const right = spawnParticle(1000, 800, constant(0.5), true, 6);
    right.x = 1000 + EDGE + 1;
    stepParticle(right, 0.001, 0.6, 1000, 800, constant(0.5), FALL, 6);
    expect(right.x).toBe(-EDGE);

    const left = spawnParticle(1000, 800, constant(0.5), true, 6);
    left.x = -EDGE - 10;
    left.vx = -100;
    stepParticle(left, 0.001, 0, 1000, 800, constant(0.5), FALL, 6);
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
