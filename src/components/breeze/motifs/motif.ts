import type { Motion, Particle } from "@/domain/breeze/breeze";

/** A filled outline (SVG path data), in a box about 20 units wide centred on 0 0. */
export interface Layer {
  d: string;
  fill: string;
  /** 1 by default. */
  opacity?: number;
}

/**
 * What a season carries on the wind (F-028 CA-3). Plain data: the canvas engine draws it in the
 * browser and the footer decoration draws the same shapes on the server.
 */
export interface Motif {
  motion: Motion;
  /** How many colours `layers` knows. */
  colors: number;
  /** Width in px: `min`, plus up to `range` for the nearest ones. */
  size: { min: number; range: number };
  /** Narrowest it looks while it tumbles, from 0 (edge-on) to 1 (always seen flat). */
  flattest: number;
  /** How much of the fading with distance it skips: 0 fades like an olive leaf, 1 never fades. */
  vivid: number;
  /** Its shapes, bottom first. */
  layers(particle: Pick<Particle, "color" | "depth">): Layer[];
}

const n = (value: number) => String(Math.round(value * 100) / 100);

export function circle(x: number, y: number, r: number): string {
  return `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
}

/** A bar from one point to another, `width` thick. */
export function bar(x1: number, y1: number, x2: number, y2: number, width: number): string {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const dx = ((y1 - y2) / length) * (width / 2);
  const dy = ((x2 - x1) / length) * (width / 2);
  const corners = [
    [x1 + dx, y1 + dy],
    [x2 + dx, y2 + dy],
    [x2 - dx, y2 - dy],
    [x1 - dx, y1 - dy],
  ];
  return `M${corners.map(([x, y]) => `${n(x!)} ${n(y!)}`).join("L")}Z`;
}

/** A narrow olive leaf (same shape as the logo's). */
export const LEAF = "M-10 0 C-5 -3.6 3 -3.9 10 0 C3 3.9 -5 3.6 -10 0Z";
