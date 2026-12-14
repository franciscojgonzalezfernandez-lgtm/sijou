import { circle, LEAF, type Motif } from "./motif";

/** Petals and heart of each flower: rose, coral, lavender, buttercup and cream. */
const FLOWERS = [
  { petal: "#d97f9b", heart: "#f3d46b" },
  { petal: "#e58f6f", heart: "#f7dc86" },
  { petal: "#9488c6", heart: "#f3d46b" },
  { petal: "#e4b53f", heart: "#8a5a2b" },
  { petal: "#efd9ad", heart: "#c98a2f" },
] as const;
const GREEN = "#86985a";
/** Nearer than this it is a whole flower; further away, a loose petal. */
const FLOWER_DEPTH = 0.58;

const PETALS = Array.from({ length: 5 }, (_, i) => {
  const angle = (i * 2 * Math.PI) / 5;
  return circle(Math.cos(angle) * 5.2, Math.sin(angle) * 5.2, 4);
}).join("");
const HEART = circle(0, 0, 2.5);
const PETAL = "M-7 0 C-5 -5.5 4 -6 7 -1.5 C7.8 0 7.8 0 7 1.5 C4 6 -5 5.5 -7 0Z";

/** Primavera: flowers and petals of many colours, with a green leaf now and then. */
export const motif: Motif = {
  motion: { fall: 20, depthFall: 28, bob: 12, carry: 60, drift: 34, spin: 1.2 },
  colors: FLOWERS.length + 1,
  size: { min: 12, range: 16 },
  flattest: 0.45,
  vivid: 0.6,
  layers: ({ color, depth }) => {
    const flower = FLOWERS[color];
    if (!flower) return [{ d: LEAF, fill: GREEN }];
    if (depth < FLOWER_DEPTH) return [{ d: PETAL, fill: flower.petal }];
    return [
      { d: PETALS, fill: flower.petal },
      { d: HEART, fill: flower.heart },
    ];
  },
};
