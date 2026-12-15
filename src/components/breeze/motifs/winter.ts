import { bar, circle, type Motif } from "./motif";

/** Icy blues: white alone would vanish on the linen background. */
const COLORS = ["#8fa9bd", "#a5bac9", "#b6c8d4"];
/** Flakes nearer than this show their six arms; the rest are soft dots. */
const CRYSTAL_DEPTH = 0.62;

const ARMS = Array.from({ length: 6 }, (_, i) => {
  const angle = (i * Math.PI) / 3;
  const at = (r: number, turn = 0) =>
    [Math.cos(angle + turn) * r, Math.sin(angle + turn) * r] as const;
  return (
    bar(0, 0, ...at(9.5), 1.3) +
    bar(...at(5), ...at(8, 0.42), 1.1) +
    bar(...at(5), ...at(8, -0.42), 1.1)
  );
}).join("");
const DOT = circle(0, 0, 4.5);
const SNOW = circle(0, 0, 2.8);

/** Invierno: snowflakes that fall slowly and waver. */
export const motif: Motif = {
  motion: { fall: 15, depthFall: 24, bob: 6, carry: 42, drift: 36, spin: 0.4 },
  colors: COLORS.length,
  size: { min: 9, range: 15 },
  flattest: 1,
  vivid: 0.2,
  layers: ({ color, depth }) => {
    const fill = COLORS[color]!;
    return depth > CRYSTAL_DEPTH
      ? [{ d: ARMS, fill }]
      : [
          { d: DOT, fill },
          { d: SNOW, fill: "#ffffff" },
        ];
  },
};
