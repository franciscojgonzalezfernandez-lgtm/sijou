import {
  createWind,
  type Leaf,
  leafCount,
  spawnLeaf,
  sprigPose,
  stepLeaf,
  stepWind,
} from "@/domain/breeze/breeze";

/**
 * F-026 engine: draws the falling leaves on the canvas and sways the hero sprig with the same
 * wind. Loaded with `import()` once the page is idle (CA-6), so it is not in the initial bundle.
 */

/** Brand colours of the leaves: olive ramp, sage and old gold (docs/brand). */
const COLORS = ["#4a552f", "#33421e", "#9d9f7e", "#7f8a52", "#977144", "#6b7444"];
/** CA-6: sharpness is capped at 2× on high-density screens. */
const MAX_DPR = 2;
/** A narrow olive leaf 20 units long, centred on its midpoint (same shape as the logo's). */
const LEAF_PATH = "M-10 0 C-5 -3.6 3 -3.9 10 0 C3 3.9 -5 3.6 -10 0Z";

interface SwayLeaf {
  el: Element;
  x: number;
  y: number;
  r: number;
  s: number;
}

function swayTargets() {
  return [...document.querySelectorAll<SVGGElement>("[data-breeze-sway]")].map((group) => ({
    group,
    pivot: group.dataset.breezeSway ?? "0 0",
    leaves: [...group.querySelectorAll<SVGGElement>("[data-breeze-leaf]")].map((el): SwayLeaf => {
      const [x = 0, y = 0, r = 0, s = 1] = (el.dataset.breezeLeaf ?? "").split(" ").map(Number);
      return { el, x, y, r, s };
    }),
  }));
}

/** Starts the animation on `canvas` and returns a function that stops it and clears up. */
export function startBreeze(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const leafPath = new Path2D(LEAF_PATH);
  const random = Math.random;
  const wind = createWind();
  const sway = swayTargets();
  let width = 0;
  let height = 0;
  let dpr = 1;
  let leaves: Leaf[] = [];
  let frame = 0;
  let last = 0;

  const resize = () => {
    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const count = leafCount(width);
    if (leaves.length !== count) {
      leaves = Array.from(
        { length: count },
        (_, i) => leaves[i] ?? spawnLeaf(width, height, random, true),
      );
    }
    canvas.dataset.leaves = String(leaves.length);
  };

  const draw = (leaf: Leaf) => {
    const scale = ((12 + 20 * leaf.depth) / 20) * dpr;
    const tumble = Math.cos(leaf.flip);
    ctx.setTransform(scale, 0, 0, scale, leaf.x * dpr, leaf.y * dpr);
    ctx.rotate(leaf.rotation);
    ctx.scale(1, (tumble < 0 ? -1 : 1) * Math.max(0.18, Math.abs(tumble)));
    ctx.globalAlpha = leaf.opacity * (0.45 + 0.55 * leaf.depth);
    ctx.fillStyle = COLORS[leaf.color] ?? COLORS[0]!;
    ctx.fill(leafPath);
  };

  const tick = (now: number) => {
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
    last = now;
    const strength = stepWind(wind, dt, random);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const leaf of leaves) {
      stepLeaf(leaf, dt, strength, width, height, random);
      draw(leaf);
    }
    for (const { group, pivot, leaves: parts } of sway) {
      const pose = sprigPose(strength, wind.time, parts.length);
      group.setAttribute("transform", `rotate(${pose.lean.toFixed(2)} ${pivot})`);
      parts.forEach((p, i) => {
        const r = (p.r + (pose.leaves[i] ?? 0)).toFixed(2);
        p.el.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${r}) scale(${p.s})`);
      });
    }
    frame = requestAnimationFrame(tick);
  };

  const play = () => {
    if (frame || document.hidden) return;
    last = 0;
    frame = requestAnimationFrame(tick);
    canvas.dataset.state = "running";
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    canvas.dataset.state = "paused";
  };
  // CA-6: nothing runs while the tab is hidden.
  const onVisibility = () => (document.hidden ? pause() : play());

  resize();
  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  play();

  return () => {
    pause();
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const { group, leaves: parts } of sway) {
      group.removeAttribute("transform");
      for (const p of parts) {
        p.el.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${p.r}) scale(${p.s})`);
      }
    }
    canvas.dataset.state = "off";
    delete canvas.dataset.leaves;
  };
}
