/**
 * "Brisa" motion (F-027): the wind and the olive leaves it carries. Pure and frame-rate
 * independent (every step takes the elapsed seconds); the engine only draws the result.
 */

/** A source of numbers in [0, 1). `Math.random` in the browser, a fixed sequence in tests. */
export type Random = () => number;

/** CA-1: at most this many leaves on narrow screens, and on the rest. */
export const MAX_LEAVES = { narrow: 9, wide: 16 } as const;
/** Below this viewport width (px) the screen counts as narrow. */
export const NARROW_WIDTH = 700;

export function leafCount(viewportWidth: number): number {
  return viewportWidth < NARROW_WIDTH ? MAX_LEAVES.narrow : MAX_LEAVES.wide;
}

/** CA-5 and edge case: no motion when the visitor asks for less motion or to save data. */
export function shouldAnimate({
  reducedMotion,
  saveData,
}: {
  reducedMotion: boolean;
  saveData: boolean;
}): boolean {
  return !reducedMotion && !saveData;
}

/** Calm with slow swells, plus a gust now and then that rises fast and dies away. */
export interface Wind {
  /** Seconds since the wind started. */
  time: number;
  /** Current gust strength, easing towards `gustTarget`. */
  gust: number;
  gustTarget: number;
  /** Seconds until the next gust. */
  nextGust: number;
}

export const GUST = { minGap: 6, gapRange: 7, minStrength: 0.9, strengthRange: 1.3 } as const;

export function createWind(): Wind {
  return { time: 0, gust: 0, gustTarget: 0, nextGust: 4 };
}

/** Advances the wind by `dt` seconds and returns its strength (about 0 to 3; calm is ~0.6). */
export function stepWind(wind: Wind, dt: number, random: Random): number {
  wind.time += dt;
  wind.nextGust -= dt;
  if (wind.nextGust <= 0) {
    wind.gustTarget = GUST.minStrength + random() * GUST.strengthRange;
    wind.nextGust = GUST.minGap + random() * GUST.gapRange;
  }
  wind.gust += (wind.gustTarget - wind.gust) * Math.min(1, dt * 1.4);
  wind.gustTarget *= Math.pow(0.35, dt);
  const swell = 0.35 * Math.sin(wind.time * 0.07) + 0.2 * Math.sin(wind.time * 0.23 + 1);
  return 0.55 + swell + wind.gust;
}

/** One falling leaf, in CSS pixels. */
export interface Leaf {
  x: number;
  y: number;
  /** Depth in [0.35, 1]: nearer leaves are bigger, faster and more opaque. */
  depth: number;
  vx: number;
  /** Rotation in the screen plane (radians) and its speed. */
  rotation: number;
  spin: number;
  /** Phase of the tumble around the leaf's own axis and its speed. */
  flip: number;
  flipSpeed: number;
  /** Phase of the side-to-side drift. */
  sway: number;
  /** Index into the palette. */
  color: number;
  opacity: number;
}

export const LEAF_COLORS = 6;
/** How far past an edge a leaf may go before it re-enters (its size plus a margin). */
export const EDGE = 60;

/**
 * A new leaf. `scattered` places it anywhere on screen (first frame); otherwise it starts just
 * above the top, shifted upwind so the wind carries it across.
 */
export function spawnLeaf(width: number, height: number, random: Random, scattered: boolean): Leaf {
  return {
    x: scattered ? random() * width : -0.3 * width + random() * width * 1.1,
    y: scattered ? random() * height : -30 - random() * 120,
    depth: 0.35 + random() * 0.65,
    vx: 0,
    rotation: random() * Math.PI * 2,
    spin: (random() - 0.5) * 1.2,
    flip: random() * Math.PI * 2,
    flipSpeed: 1.2 + random() * 2.2,
    sway: random() * Math.PI * 2,
    color: Math.floor(random() * LEAF_COLORS),
    opacity: 0.55 + random() * 0.35,
  };
}

/** Moves a leaf by `dt` seconds in a wind of strength `wind`; it re-enters when it leaves. */
export function stepLeaf(
  leaf: Leaf,
  dt: number,
  wind: number,
  width: number,
  height: number,
  random: Random,
): void {
  const target = wind * 70 * leaf.depth + Math.sin(leaf.sway) * 28 * leaf.depth;
  leaf.vx += (target - leaf.vx) * Math.min(1, dt * 1.3);
  const vy = 26 + 34 * leaf.depth + Math.cos(leaf.sway * 0.6) * 10;
  leaf.sway += dt * (0.9 + leaf.depth * 0.6);
  leaf.flip += dt * leaf.flipSpeed;
  leaf.rotation += (leaf.spin + leaf.vx * 0.004) * dt;
  leaf.x += leaf.vx * dt;
  leaf.y += vy * dt;
  if (leaf.y > height + EDGE) Object.assign(leaf, spawnLeaf(width, height, random, false));
  if (leaf.x > width + EDGE) leaf.x = -EDGE;
  else if (leaf.x < -EDGE) leaf.x = width + EDGE;
}

/**
 * CA-2: how far the hero sprig and each of its leaves turn (degrees) in a wind of strength
 * `wind` at `time` seconds. The sprig leans with the wind; each leaf flutters on its own beat.
 */
export function sprigPose(
  wind: number,
  time: number,
  leaves: number,
): { lean: number; leaves: number[] } {
  return {
    lean: (wind - 0.6) * 3.2 + Math.sin(time * 1.1) * 0.8,
    leaves: Array.from(
      { length: leaves },
      (_, i) => Math.sin(time * (2.1 + i * 0.17) + i * 1.3) * (2 + wind * 5) * (0.6 + i * 0.08),
    ),
  };
}
