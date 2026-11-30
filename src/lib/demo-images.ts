import { createHash } from "node:crypto";

import sharp from "sharp";

import type { DemoImage, ImageShape } from "@/domain/demo/catalog";

/**
 * F-008 D-6: demo product photos, drawn as SVG and turned into WebP by `sharp`. Each one is a
 * still life in the brand's look (docs/brand): a linen wall in warm side light, a stone ledge, a
 * soft shadow, the product and an olive sprig or dried lavender. No fonts, so any build machine
 * renders the same picture; the label carries a small "DEMO" drawn in strokes.
 */

const SIZE = 1200;
/** Where products stand on the ledge. */
const FLOOR = 900;

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const hex = ([r, g, b]: Rgb) =>
  `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;

/** `from` moved towards `to` by `amount` (0…1). */
const mix = (from: string, to: string, amount: number) => {
  const a = rgb(from);
  const b = rgb(to);
  return hex([0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * amount) as Rgb);
};

const shade = (color: string, amount: number) => mix(color, "#1f1a14", amount);
const tint = (color: string, amount: number) => mix(color, "#fbf8f3", amount);

/** Brand colours used for props (docs/brand). */
const SAGE = "#9d9f7e";
const OLIVE = "#6b7041";
const LAVENDER = "#6f6a8f";
const KRAFT = "#e8dcc6";
const WOOD = "#8a6a48";

/** A horizontal gradient that makes a flat shape read as a cylinder lit from the left. */
function cylinder(id: string, color: string) {
  return `<linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0" stop-color="${shade(color, 0.35)}"/>
    <stop offset="0.18" stop-color="${tint(color, 0.28)}"/>
    <stop offset="0.32" stop-color="${tint(color, 0.08)}"/>
    <stop offset="0.75" stop-color="${shade(color, 0.12)}"/>
    <stop offset="1" stop-color="${shade(color, 0.45)}"/>
  </linearGradient>`;
}

/** A shadow on the ledge, cast to the right of a product `width` wide. */
const shadow = (cx: number, width: number) =>
  `<ellipse cx="${cx + width * 0.16}" cy="${FLOOR + 6}" rx="${width * 0.62}" ry="${width * 0.07}" fill="#2a2116" opacity="0.32" filter="url(#soft)"/>
   <ellipse cx="${cx + 4}" cy="${FLOOR + 2}" rx="${width * 0.5}" ry="${width * 0.035}" fill="#2a2116" opacity="0.35" filter="url(#tight)"/>`;

/** The word DEMO in strokes (100 units tall), so no font is needed on the build machine. */
const word = (x: number, y: number, scale: number, color: string) =>
  `<g fill="none" stroke="${color}" stroke-width="${2.2 / scale}" stroke-linecap="round" stroke-linejoin="round" transform="translate(${x} ${y}) scale(${scale})">
    <path d="M0 0v100h30a50 50 0 0 0 0-100z"/>
    <path d="M150 0h-60v100h60M90 50h50"/>
    <path d="M190 100V0l50 60 50-60v100"/>
    <circle cx="380" cy="50" r="50"/>
  </g>`;

/** A small olive branch in fine strokes, like the logo, centred on (x, y). */
const mark = (x: number, y: number, size: number, color: string) =>
  `<g fill="none" stroke="${color}" stroke-width="${size * 0.05}" stroke-linecap="round" transform="translate(${x} ${y})">
    <path d="M${-size * 0.45} ${size * 0.3}Q0 0 ${size * 0.45} ${-size * 0.3}"/>
    <path d="M${-size * 0.12} ${size * 0.1}q-0.05 ${-size * 0.32} ${size * 0.2} ${-size * 0.35}q0 ${size * 0.25} ${-size * 0.2} ${size * 0.35}z"/>
    <path d="M${size * 0.14} ${-size * 0.08}q${size * 0.3} ${-size * 0.05} ${size * 0.32} ${size * 0.2}q${-size * 0.25} 0 ${-size * 0.32} ${-size * 0.2}z"/>
  </g>`;

/** A paper label with the branch, two text lines and DEMO. */
function label(x: number, y: number, width: number, height: number, ink: string) {
  const cx = x + width / 2;
  const line = Math.max(2, width * 0.012);
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" fill="${KRAFT}"/>
    <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" fill="url(#label-light)"/>
    ${mark(cx, y + height * 0.24, Math.min(width, height) * 0.28, ink)}
    <rect x="${cx - width * 0.3}" y="${y + height * 0.47}" width="${width * 0.6}" height="${line * 2.2}" rx="${line}" fill="${ink}" opacity="0.85"/>
    <rect x="${cx - width * 0.2}" y="${y + height * 0.58}" width="${width * 0.4}" height="${line * 1.4}" rx="${line}" fill="${ink}" opacity="0.5"/>
    ${word(cx - width * 0.15, y + height * 0.7, (width * 0.3) / 430, ink)}`;
}

/** An olive sprig: a curved stem with narrow leaves, from (x, y) at `angle` degrees. */
function sprig(x: number, y: number, angle: number, length: number, flip = false) {
  const leaves = Array.from({ length: 9 }, (_, i) => {
    const t = (i + 1) / 10;
    const side = i % 2 === 0 ? 1 : -1;
    const along = t * length;
    const bend = Math.sin(t * Math.PI) * length * 0.08;
    const tilt = side * (38 - t * 10);
    const leaf = length * (0.17 - t * 0.05);
    const color = i % 3 === 0 ? SAGE : i % 3 === 1 ? OLIVE : mix(SAGE, OLIVE, 0.5);
    return `<ellipse cx="${along}" cy="${bend - side * leaf * 0.45}" rx="${leaf}" ry="${leaf * 0.24}" fill="${color}" transform="rotate(${tilt} ${along} ${bend})"/>`;
  }).join("");
  return `<g transform="translate(${x} ${y}) rotate(${angle})${flip ? " scale(1 -1)" : ""}">
    <path d="M0 0Q${length * 0.5} ${length * 0.12} ${length} 0" fill="none" stroke="${shade(OLIVE, 0.3)}" stroke-width="5" stroke-linecap="round"/>
    ${leaves}
  </g>`;
}

/** A few stems of dried lavender lying on the ledge, from (x, y) at `angle` degrees. */
function lavender(x: number, y: number, angle: number) {
  return [0, 1, 2]
    .map((stem) => {
      const tilt = angle + stem * 4 - 4;
      const buds = Array.from({ length: 10 }, (_, i) => {
        const at = 230 + i * 13;
        return `<ellipse cx="${at}" cy="${(i % 2 ? 5 : -5) + stem}" rx="9" ry="5.5" fill="${i % 3 ? LAVENDER : shade(LAVENDER, 0.25)}"/>`;
      }).join("");
      return `<g transform="translate(${x} ${y + stem * 10}) rotate(${tilt})">
        <path d="M0 0L370 ${stem}" stroke="${mix(SAGE, "#7a7656", 0.4)}" stroke-width="3.5" stroke-linecap="round"/>
        ${buds}
      </g>`;
    })
    .join("");
}

/** A smooth river stone on the ledge. */
const pebble = (cx: number, width: number, color: string) =>
  `${shadow(cx, width)}<ellipse cx="${cx}" cy="${FLOOR - width * 0.16}" rx="${width / 2}" ry="${width * 0.2}" fill="url(#pebble)"/>
   <ellipse cx="${cx}" cy="${FLOOR - width * 0.16}" rx="${width / 2}" ry="${width * 0.2}" fill="${color}" opacity="0.35"/>`;

/** The product itself, standing on the ledge at the centre. */
const PRODUCTS: Record<ImageShape, (ink: string) => { defs: string; body: string }> = {
  jar: (ink) => ({
    defs: cylinder("body", ink) + cylinder("lid", WOOD),
    body: `${shadow(600, 440)}
      <rect x="380" y="560" width="440" height="${FLOOR - 560}" rx="46" fill="url(#body)"/>
      <rect x="392" y="${FLOOR - 26}" width="416" height="22" rx="11" fill="${shade(ink, 0.3)}" opacity="0.5"/>
      <rect x="395" y="470" width="410" height="104" rx="16" fill="url(#lid)"/>
      <rect x="395" y="470" width="410" height="12" rx="6" fill="${tint(WOOD, 0.35)}" opacity="0.7"/>
      ${label(470, 640, 260, 190, ink)}`,
  }),
  bottle: (ink) => ({
    defs: cylinder("body", ink) + cylinder("cap", "#2f2a24"),
    body: `${shadow(600, 270)}
      <path d="M520 470h160q50 0 50 50v${FLOOR - 560}q0 40-40 40H510q-40 0-40-40V520q0-50 50-50z" fill="url(#body)"/>
      <rect x="555" y="420" width="90" height="60" rx="8" fill="url(#body)"/>
      <rect x="545" y="370" width="110" height="64" rx="10" fill="url(#cap)"/>
      <path d="M572 372q0-112 28-112t28 112z" fill="url(#cap)"/>
      <rect x="506" y="590" width="7" height="${FLOOR - 640}" rx="3.5" fill="#fff" opacity="0.28"/>
      ${label(498, 600, 204, 220, ink)}`,
  }),
  bar: (ink) => ({
    defs: `<linearGradient id="top" x1="0" x2="1" y1="0" y2="1">
        <stop offset="0" stop-color="${tint(ink, 0.35)}"/><stop offset="1" stop-color="${tint(ink, 0.05)}"/>
      </linearGradient>
      <linearGradient id="side" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="${shade(ink, 0.05)}"/><stop offset="1" stop-color="${shade(ink, 0.35)}"/>
      </linearGradient>`,
    body: `${shadow(600, 560)}
      <rect x="320" y="720" width="560" height="${FLOOR - 720}" rx="56" fill="url(#side)"/>
      <rect x="320" y="640" width="560" height="190" rx="70" fill="url(#top)"/>
      <ellipse cx="600" cy="735" rx="120" ry="52" fill="none" stroke="${shade(ink, 0.22)}" stroke-width="5" opacity="0.6"/>
      <g transform="translate(600 735) scale(1 0.55)">${mark(0, 0, 110, shade(ink, 0.25))}</g>`,
  }),
  candle: (ink) => ({
    defs: `${cylinder("glass", ink)}
      <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="#ffd58a" stop-opacity="0.55"/><stop offset="1" stop-color="#ffd58a" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="flame" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#fff3c4"/><stop offset="0.6" stop-color="#f2b450"/><stop offset="1" stop-color="#c9772e"/>
      </linearGradient>`,
    body: `${shadow(600, 420)}
      <circle cx="600" cy="400" r="170" fill="url(#glow)"/>
      <rect x="390" y="480" width="420" height="${FLOOR - 480}" rx="34" fill="url(#glass)"/>
      <ellipse cx="600" cy="500" rx="196" ry="26" fill="${tint(ink, 0.6)}"/>
      <ellipse cx="600" cy="500" rx="196" ry="26" fill="none" stroke="${shade(ink, 0.2)}" stroke-width="4" opacity="0.5"/>
      <path d="M600 498v-46" stroke="#2f2a24" stroke-width="5" stroke-linecap="round"/>
      <path d="M600 452q-22-40 0-102q22 62 0 102z" fill="url(#flame)"/>
      <rect x="410" y="520" width="8" height="${FLOOR - 560}" rx="4" fill="#fff" opacity="0.25"/>
      ${label(480, 610, 240, 210, ink)}`,
  }),
  tube: (ink) => ({
    defs: cylinder("body", ink) + cylinder("cap", tint(ink, 0.45)),
    body: `${shadow(600, 190)}
      <rect x="505" y="600" width="190" height="${FLOOR - 600}" rx="18" fill="url(#body)"/>
      <rect x="505" y="420" width="190" height="200" rx="26" fill="url(#cap)"/>
      <rect x="505" y="606" width="190" height="10" fill="${shade(ink, 0.4)}" opacity="0.4"/>
      ${label(522, 660, 156, 190, ink)}`,
  }),
  bowl: (ink) => ({
    defs: `${cylinder("body", ink)}
      <radialGradient id="salt" cx="0.4" cy="0.3" r="0.8">
        <stop offset="0" stop-color="#fdfbf6"/><stop offset="1" stop-color="#d9d1c3"/>
      </radialGradient>`,
    body: `${shadow(600, 560)}
      <path d="M330 650q-10 0 0 0h540q-6 250-270 250t-270-250z" fill="url(#body)"/>
      <ellipse cx="600" cy="650" rx="270" ry="46" fill="${shade(ink, 0.35)}"/>
      <path d="M350 650q60-90 250-96t250 96q-120 30-250 30t-250-30z" fill="url(#salt)"/>
      ${Array.from({ length: 26 }, (_, i) => {
        const x = 400 + ((i * 97) % 400);
        const y = 600 + ((i * 53) % 60);
        return `<rect x="${x}" y="${y}" width="${10 + (i % 4) * 4}" height="${8 + (i % 3) * 4}" rx="2" fill="#fff" opacity="${0.55 + (i % 3) * 0.15}" transform="rotate(${(i * 37) % 90} ${x} ${y})"/>`;
      }).join("")}
      <g transform="translate(700 610) rotate(-24)">
        <rect x="0" y="-9" width="300" height="18" rx="9" fill="${WOOD}"/>
        <ellipse cx="0" cy="0" rx="46" ry="30" fill="${tint(WOOD, 0.12)}"/>
      </g>`,
  }),
};

/** Props around the product, varied by shape so the photos do not all look alike. */
const PROPS: Record<ImageShape, { back: string; front: string }> = {
  jar: { back: sprig(170, FLOOR - 22, -7, 330), front: pebble(930, 150, "#b8ae9f") },
  bottle: { back: sprig(1050, FLOOR - 24, 187, 360, true), front: lavender(150, FLOOR + 30, -5) },
  bar: { back: sprig(150, FLOOR - 26, -6, 320), front: lavender(1090, FLOOR + 55, 187) },
  candle: { back: "", front: sprig(840, FLOOR + 30, -4, 300) + pebble(230, 140, "#a89f90") },
  tube: { back: sprig(1040, FLOOR - 24, 189, 340, true), front: pebble(340, 120, "#b8ae9f") },
  bowl: { back: "", front: lavender(70, FLOOR + 45, -4) + pebble(990, 130, "#a89f90") },
};

/** The SVG for a demo photo. */
export function demoImageSvg(image: DemoImage): string {
  const wall = image.background;
  const ledge = mix(wall, "#b9ad99", 0.55);
  const product = PRODUCTS[image.shape](image.ink);
  const props = PROPS[image.shape];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <linearGradient id="wall" x1="0" x2="1" y1="0" y2="1">
      <stop offset="0" stop-color="${tint(wall, 0.45)}"/><stop offset="0.55" stop-color="${wall}"/><stop offset="1" stop-color="${shade(wall, 0.1)}"/>
    </linearGradient>
    <linearGradient id="ledge" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="${tint(ledge, 0.25)}"/><stop offset="0.08" stop-color="${ledge}"/><stop offset="1" stop-color="${shade(ledge, 0.2)}"/>
    </linearGradient>
    <radialGradient id="sun" cx="0.18" cy="0.12" r="0.75">
      <stop offset="0" stop-color="#fffaf0" stop-opacity="0.6"/><stop offset="1" stop-color="#fffaf0" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="vignette" cx="0.5" cy="0.5" r="0.75">
      <stop offset="0.6" stop-color="#2a2116" stop-opacity="0"/><stop offset="1" stop-color="#2a2116" stop-opacity="0.18"/>
    </radialGradient>
    <radialGradient id="pebble" cx="0.35" cy="0.25" r="0.85">
      <stop offset="0" stop-color="#e9e3d8"/><stop offset="1" stop-color="#7d7466"/>
    </radialGradient>
    <linearGradient id="label-light" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#2a2116" stop-opacity="0.12"/><stop offset="0.25" stop-color="#fff" stop-opacity="0.18"/>
      <stop offset="0.8" stop-color="#2a2116" stop-opacity="0.04"/><stop offset="1" stop-color="#2a2116" stop-opacity="0.2"/>
    </linearGradient>
    <filter id="soft" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="22"/></filter>
    <filter id="tight" x="-20%" y="-200%" width="140%" height="500%"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="weave" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.55 0.035" numOctaves="2" seed="7"/>
      <feColorMatrix values="0 0 0 0 0.16  0 0 0 0 0.13  0 0 0 0 0.09  0 0 0 0.9 0"/>
    </filter>
    ${product.defs}
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#wall)"/>
  <rect width="${SIZE}" height="${FLOOR - 40}" filter="url(#weave)" opacity="0.07"/>
  <rect y="${FLOOR - 40}" width="${SIZE}" height="${SIZE - FLOOR + 40}" fill="url(#ledge)"/>
  <rect y="${FLOOR - 40}" width="${SIZE}" height="3" fill="#fff" opacity="0.35"/>
  ${props.back}
  ${product.body}
  ${props.front}
  <rect width="${SIZE}" height="${SIZE}" fill="url(#sun)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#vignette)"/>
</svg>`;
}

/** A short fingerprint of the drawing, so a rerun can tell when a photo has to be replaced. */
export const demoImageVersion = (image: DemoImage) =>
  createHash("sha256").update(demoImageSvg(image)).digest("hex").slice(0, 8);

/** The file name of a demo photo: changes whenever the drawing does. */
export const demoImageName = (image: DemoImage) =>
  `demo-${image.key}-${demoImageVersion(image)}.webp`;

/** A demo photo as WebP (F-008 D-6), until the real ones arrive (N-04). */
export async function renderDemoImage(image: DemoImage): Promise<Buffer> {
  return sharp(Buffer.from(demoImageSvg(image)))
    .webp({ quality: 82 })
    .toBuffer();
}
