"use client";

import { useEffect, useRef } from "react";

import { shouldAnimate } from "@/domain/breeze/breeze";
import type { Season } from "@/domain/season/season";

import type { Motif } from "./motifs/motif";

/** One chunk per season: only the one on show is downloaded (F-028 CA-7). */
const MOTIFS: Record<Season, () => Promise<{ motif: Motif }>> = {
  autumn: () => import("./motifs/autumn"),
  winter: () => import("./motifs/winter"),
  spring: () => import("./motifs/spring"),
  summer: () => import("./motifs/summer"),
};

/** Runs `callback` once the page has loaded and the browser is idle (CA-6). */
function whenIdle(callback: () => void): () => void {
  const hasIdle = "requestIdleCallback" in window;
  let handle = 0;
  const schedule = () => {
    handle = hasIdle
      ? window.requestIdleCallback(callback, { timeout: 3000 })
      : window.setTimeout(callback, 1200);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    window.removeEventListener("load", schedule);
    if (hasIdle) window.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
  };
}

/**
 * F-027 "Brisa": what the season (F-028) carries on the wind behind the page (CA-1). The island only mounts the canvas;
 * the engine is a separate chunk loaded when the browser is idle, and never with reduced motion
 * or data saving (CA-5). Decorative: hidden from screen readers and from the pointer.
 */
export function Breeze({ season }: { season: Season }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const saveData = Boolean(
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
    );
    let stop: (() => void) | undefined;
    let cancelIdle: (() => void) | undefined;
    let live = true;

    const start = () => {
      if (!shouldAnimate({ reducedMotion: motion.matches, saveData })) return;
      cancelIdle = whenIdle(() => {
        void Promise.all([import("./engine"), MOTIFS[season]()]).then(
          ([{ startBreeze }, { motif }]) => {
            if (live && !stop && !motion.matches) stop = startBreeze(el, motif);
          },
        );
      });
    };
    // CA-5: a change of preference applies at once.
    const onChange = () => {
      cancelIdle?.();
      stop?.();
      stop = undefined;
      start();
    };

    start();
    motion.addEventListener("change", onChange);
    return () => {
      live = false;
      motion.removeEventListener("change", onChange);
      cancelIdle?.();
      stop?.();
    };
  }, [season]);

  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      data-breeze=""
      data-season={season}
      data-state="off"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    />
  );
}
