import { LEAF, type Motif } from "./motif";

/** Brand colours of the leaves: olive ramp, sage and old gold (docs/brand). */
const COLORS = ["#4a552f", "#33421e", "#9d9f7e", "#7f8a52", "#977144", "#6b7444"];

/** Otoño: the olive leaves of F-027. */
export const motif: Motif = {
  motion: { fall: 26, depthFall: 34, bob: 10, carry: 70, drift: 28, spin: 1 },
  colors: COLORS.length,
  size: { min: 12, range: 20 },
  flattest: 0.18,
  vivid: 0,
  layers: ({ color }) => [{ d: LEAF, fill: COLORS[color]! }],
};
