/**
 * "Brisa" motion (F-027, F-028): the wind and what it carries in each season. Pure and frame-rate
 * independent (every step takes the elapsed seconds); the engine only draws the result.
 */

/** A source of numbers in [0, 1). `Math.random` in the browser, a fixed sequence in tests. */
export type Random = () => number;

/** CA-1: at most this many particles on narrow screens, and on the rest. */
export const MAX_PARTICLES = { narrow: 9, wide: 16 } as const;
/** Below this viewport width (px) the screen counts as narrow. */
export const NARROW_WIDTH = 700;

export function particleCount(viewportWidth: number): number {
  return viewportWidth < NARROW_WIDTH ? MAX_PARTICLES.narrow : MAX_PARTICLES.wide;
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

/** One thing the wind carries (a leaf, a snowflake, a flower, a mote of light), in CSS pixels. */
export interface Particle {
  x: number;
  y: number;
  /** Depth in [0.35, 1]: nearer particles are bigger, faster and more opaque. */
  depth: number;
  vx: number;
  /** Rotation in the screen plane (radians) and its speed. */
  rotation: number;
  spin: number;
  /** Phase of the tumble around the particle's own axis and its speed. */
  flip: number;
  flipSpeed: number;
  /** Phase of the side-to-side drift. */
  sway: number;
  /** Index into the palette. */
  color: number;
  opacity: number;
}

/** How a season's particles move (F-028 CA-3). Speeds in px/s; nearer particles add `depth…`. */
export interface Motion {
  /** Downward speed; negative rises. */
  fall: number;
  depthFall: number;
  /** How much the fall slows and quickens. */
  bob: number;
  /** How far the wind carries them, and their own side-to-side drift. */
  carry: number;
  drift: number;
  /** Turning, 1 = an olive leaf. */
  spin: number;
}

/** How far past an edge a particle may go before it re-enters (its size plus a margin). */
export const EDGE = 60;

/**
 * A new particle in one of `colors` colours. `scattered` places it anywhere on screen (first
 * frame); otherwise it starts just past the edge it comes from (the top, or the bottom when it
 * rises), shifted upwind so the wind carries it across.
 */
export function spawnParticle(
  width: number,
  height: number,
  random: Random,
  scattered: boolean,
  colors: number,
  rises = false,
): Particle {
  const outside = () => 30 + random() * 120;
  const entry = () => (rises ? height + outside() : -outside());
  return {
    x: scattered ? random() * width : -0.3 * width + random() * width * 1.1,
    y: scattered ? random() * height : entry(),
    depth: 0.35 + random() * 0.65,
    vx: 0,
    rotation: random() * Math.PI * 2,
    spin: (random() - 0.5) * 1.2,
    flip: random() * Math.PI * 2,
    flipSpeed: 1.2 + random() * 2.2,
    sway: random() * Math.PI * 2,
    color: Math.floor(random() * colors),
    opacity: 0.55 + random() * 0.35,
  };
}

/** Moves a particle by `dt` seconds in a wind of strength `wind`; it re-enters when it leaves. */
export function stepParticle(
  particle: Particle,
  dt: number,
  wind: number,
  width: number,
  height: number,
  random: Random,
  motion: Motion,
  colors: number,
): void {
  const { depth } = particle;
  const target = (wind * motion.carry + Math.sin(particle.sway) * motion.drift) * depth;
  particle.vx += (target - particle.vx) * Math.min(1, dt * 1.3);
  const vy = motion.fall + motion.depthFall * depth + Math.cos(particle.sway * 0.6) * motion.bob;
  particle.sway += dt * (0.9 + depth * 0.6);
  particle.flip += dt * particle.flipSpeed;
  particle.rotation += (particle.spin + particle.vx * 0.004) * motion.spin * dt;
  particle.x += particle.vx * dt;
  particle.y += vy * dt;
  const rises = motion.fall < 0;
  if (rises ? particle.y < -EDGE : particle.y > height + EDGE) {
    Object.assign(particle, spawnParticle(width, height, random, false, colors, rises));
  }
  if (particle.x > width + EDGE) particle.x = -EDGE;
  else if (particle.x < -EDGE) particle.x = width + EDGE;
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
