import sharp from "sharp";

import type { DemoImage, ImageShape } from "@/domain/demo/catalog";

const SIZE = 1200;

/** Simple silhouettes, drawn in a 1200 × 1200 box (F-008 D-6). */
const SHAPES: Record<ImageShape, string> = {
  jar: `<rect x="390" y="330" width="420" height="110" rx="28"/><rect x="350" y="450" width="500" height="420" rx="70"/>`,
  bottle: `<rect x="545" y="250" width="110" height="130" rx="20"/><path d="M500 380h200l60 120v370a50 50 0 0 1-50 50H490a50 50 0 0 1-50-50V500z"/>`,
  bar: `<rect x="300" y="470" width="600" height="300" rx="120"/>`,
  candle: `<rect x="560" y="300" width="80" height="120" rx="40"/><rect x="380" y="440" width="440" height="460" rx="40"/>`,
  tube: `<rect x="520" y="280" width="160" height="200" rx="60"/><rect x="490" y="490" width="220" height="430" rx="30"/>`,
  bowl: `<circle cx="600" cy="560" r="150"/><path d="M280 620h640a320 260 0 0 1-640 0z"/>`,
};

/** The word DEMO in strokes, so no font is needed on the build machine. */
const WORD = `<g fill="none" stroke-width="22" stroke-linecap="round" stroke-linejoin="round" transform="translate(420 980)">
  <path d="M0 0v100h30a50 50 0 0 0 0-100z"/>
  <path d="M150 0h-60v100h60M90 50h50"/>
  <path d="M190 100V0l50 60 50-60v100"/>
  <circle cx="380" cy="50" r="50"/>
</g>`;

/** A neutral WebP illustration for a demo photo, until the real ones arrive (N-04). */
export async function renderDemoImage(image: DemoImage): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <rect width="${SIZE}" height="${SIZE}" fill="${image.background}"/>
  <g fill="${image.ink}">${SHAPES[image.shape]}</g>
  <g stroke="${image.ink}">${WORD}</g>
</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer();
}
