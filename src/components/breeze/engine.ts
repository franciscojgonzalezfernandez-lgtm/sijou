import {
  createWind,
  type Particle,
  particleCount,
  spawnParticle,
  sprigPose,
  stepParticle,
  stepWind,
} from "@/domain/breeze/breeze";

import type { Motif } from "./motifs/motif";

/**
 * F-027 engine: draws what the season's motif (F-028) carries on the wind and sways the hero
 * sprig with it. Loaded with `import()` once the page is idle (CA-6), so it is not in the initial bundle.
 */

/** CA-6: sharpness is capped at 2× on high-density screens. */
const MAX_DPR = 2;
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

/** Starts the animation of `motif` on `canvas` and returns a function that stops it and clears up. */
export function startBreeze(canvas: HTMLCanvasElement, motif: Motif): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const { motion, colors } = motif;
  const random = Math.random;
  const wind = createWind();
  const sway = swayTargets();
  let width = 0;
  let height = 0;
  let dpr = 1;
  let particles: Particle[] = [];
  let frame = 0;
  let last = 0;

  const resize = () => {
    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const count = particleCount(width);
    if (particles.length !== count) {
      particles = Array.from(
        { length: count },
        (_, i) => particles[i] ?? spawnParticle(width, height, random, true, colors),
      );
    }
    canvas.dataset.leaves = String(particles.length);
  };

  // Each outline is parsed once, not on every frame.
  const paths = new Map<string, Path2D>();
  const outline = (d: string) => {
    const path = paths.get(d) ?? new Path2D(d);
    paths.set(d, path);
    return path;
  };

  const draw = (particle: Particle) => {
    const { depth, flip } = particle;
    const scale = ((motif.size.min + motif.size.range * depth) / 20) * dpr;
    const tumble = Math.cos(flip);
    const squash = (tumble < 0 ? -1 : 1) * Math.max(motif.flattest, Math.abs(tumble));
    const faded = particle.opacity * (0.45 + 0.55 * depth);
    const alpha = faded + (1 - faded) * motif.vivid;
    ctx.setTransform(scale, 0, 0, scale, particle.x * dpr, particle.y * dpr);
    ctx.rotate(particle.rotation);
    ctx.scale(1, squash);
    for (const layer of motif.layers(particle)) {
      ctx.globalAlpha = alpha * (layer.opacity ?? 1);
      ctx.fillStyle = layer.fill;
      ctx.fill(outline(layer.d));
    }
  };

  const tick = (now: number) => {
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
    last = now;
    const strength = stepWind(wind, dt, random);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const particle of particles) {
      stepParticle(particle, dt, strength, width, height, random, motion, colors);
      draw(particle);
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
