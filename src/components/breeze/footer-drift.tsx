import type { Season } from "@/domain/season/season";

import { motif as autumn } from "./motifs/autumn";
import type { Motif } from "./motifs/motif";
import { motif as spring } from "./motifs/spring";
import { motif as winter } from "./motifs/winter";

/** The drawing repeats every `TILE` px, so it fills any width without stretching. */
const TILE = 720;
const HEIGHT = 28;
/** The footer's edge, where things rest. */
const GROUND = 25;

/** What lies on the edge: `x height turn size depth colour`, set by hand to look unplanned. */
type Piece = readonly [x: number, y: number, turn: number, px: number, depth: number, c: number];

const LEAVES: Piece[] = [
  [26, 0, -8, 26, 1, 3],
  [44, 4, 22, 22, 1, 4],
  [61, 0, 6, 24, 1, 0],
  [142, 0, -14, 21, 1, 2],
  [238, 0, 10, 27, 1, 5],
  [257, 4, -24, 23, 1, 4],
  [330, 0, 4, 20, 1, 1],
  [421, 0, -10, 25, 1, 3],
  [441, 3, 18, 21, 1, 2],
  [455, 0, -4, 24, 1, 0],
  [548, 0, 12, 22, 1, 4],
  [633, 0, -6, 26, 1, 5],
  [651, 4, 26, 20, 1, 3],
];
const BLOSSOM: Piece[] = [
  [24, 6.8, 12, 18, 1, 0],
  [42, 1, -14, 14, 0.4, 2],
  [58, 5.4, 40, 15, 1, 3],
  [118, 1, 10, 13, 0.4, 1],
  [186, 7.2, 25, 19, 1, 2],
  [204, 1, 8, 20, 1, 5],
  [221, 5.4, 5, 15, 1, 1],
  [296, 1, -18, 14, 0.4, 0],
  [352, 6.3, 50, 17, 1, 4],
  [371, 5.9, 18, 16, 1, 0],
  [388, 1, -6, 13, 0.4, 3],
  [462, 1, 14, 14, 0.4, 2],
  [524, 7.2, 33, 19, 1, 1],
  [543, 1, -10, 20, 1, 5],
  [560, 5.4, 12, 15, 1, 2],
  [628, 1, 6, 14, 0.4, 4],
  [676, 6.3, 20, 17, 1, 3],
];
const FLAKES: Piece[] = [
  [96, 9, 10, 13, 1, 0],
  [318, 11, 22, 11, 1, 1],
  [497, 8, 0, 14, 1, 0],
  [664, 10, 35, 11, 1, 1],
];

/** A soft bank of snow; its two waves fit the tile, so the repeat has no seam. */
function snowBank(crest: number): string {
  const points = Array.from({ length: TILE / 12 + 1 }, (_, i) => {
    const turn = (i * 12 * 2 * Math.PI) / TILE;
    const y = GROUND - crest - 2.6 * Math.sin(turn * 2 + crest) - 1.4 * Math.sin(turn * 5);
    return `${i * 12} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}V${HEIGHT}H0Z`;
}

function Pieces({ motif, pieces }: { motif: Motif; pieces: Piece[] }) {
  return pieces.map(([x, y, turn, px, depth, color]) => (
    <g key={x} transform={`translate(${x} ${GROUND - y}) scale(${px / 20}) rotate(${turn})`}>
      {motif.layers({ color, depth }).map((layer) => (
        <path key={layer.d} d={layer.d} fill={layer.fill} />
      ))}
    </g>
  ));
}

const DRIFTS: Record<Exclude<Season, "summer">, () => React.ReactNode> = {
  autumn: () => <Pieces motif={autumn} pieces={LEAVES} />,
  winter: () => (
    <>
      <path d={snowBank(8)} fill="#c3d2dc" />
      <path d={snowBank(5)} fill="#ffffff" />
      <Pieces motif={winter} pieces={FLAKES} />
    </>
  ),
  spring: () => <Pieces motif={spring} pieces={BLOSSOM} />,
};

/**
 * F-028 CA-6: a little of what the season drops, at rest on the footer's top edge. It has its own
 * strip above the footer, so it covers nothing and moves nothing. Still, server-rendered and
 * decorative: the same with reduced motion. Summer light leaves nothing behind.
 */
export function FooterDrift({ season }: { season: Season }) {
  if (season === "summer") return null;
  return (
    <svg
      aria-hidden="true"
      data-footer-drift={season}
      width="100%"
      height={HEIGHT}
      className="pointer-events-none relative -mb-0.5 block shrink-0"
    >
      <defs>
        <pattern id="footer-drift" width={TILE} height={HEIGHT} patternUnits="userSpaceOnUse">
          {DRIFTS[season]()}
        </pattern>
      </defs>
      <rect width="100%" height={HEIGHT} fill="url(#footer-drift)" />
    </svg>
  );
}
