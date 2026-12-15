import { circle, type Motif } from "./motif";

/** Warm light: honey, gold and amber. */
const COLORS = ["#e3a93a", "#efc35c", "#dd9440"];
/** Circles that fade outwards: a glow without the cost of a canvas gradient or blur. */
const GLOW = [10, 8.4, 6.8, 5.2, 3.8].map((radius) => circle(0, 0, radius));
const CORE = circle(0, 0, 2.2);

/** Verano: motes of warm light that rise slowly on the breeze. */
export const motif: Motif = {
  motion: { fall: -12, depthFall: -18, bob: 8, carry: 30, drift: 26, spin: 0 },
  colors: COLORS.length,
  size: { min: 14, range: 16 },
  flattest: 1,
  vivid: 0.2,
  layers: ({ color }) => {
    const fill = COLORS[color]!;
    return [...GLOW.map((d) => ({ d, fill, opacity: 0.13 })), { d: CORE, fill }];
  },
};
