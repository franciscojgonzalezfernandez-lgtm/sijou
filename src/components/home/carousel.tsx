"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import {
  nextSlide,
  previousSlide,
  shouldAutoplay,
  SLIDE_INTERVAL_MS,
} from "@/domain/home/carousel";

interface Labels {
  pause: string;
  play: string;
  previous: string;
  next: string;
}

const BUTTON =
  "bg-raised text-ink border-line hover:bg-subtle inline-flex size-11 items-center justify-center rounded-full border";

/**
 * The main banner's rotation (F-024 CA-6, constitution IX: the one island of the home page).
 * The slides come from the server as children inside a scroll-snap strip, readable and
 * swipeable without JavaScript; this only moves the strip and draws the controls. WCAG 2.2.2:
 * a visible pause button, no turning while pointed at or focused, none with reduced motion.
 */
export function Carousel({
  count,
  labels,
  children,
}: {
  count: number;
  labels: Labels;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const show = useCallback((target: number) => {
    const el = strip.current;
    const slide = el?.children[target] as HTMLElement | undefined;
    if (!el || !slide) return;
    el.scrollTo({ left: slide.offsetLeft - el.offsetLeft, behavior: "smooth" });
    setIndex(target);
  }, []);

  // No turning while the visitor points at or works inside the banner.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const enter = () => setHovered(true);
    const leave = () => setHovered(false);
    const focusIn = () => setFocused(true);
    const focusOut = (event: FocusEvent) => {
      if (!el.contains(event.relatedTarget as Node | null)) setFocused(false);
    };
    el.addEventListener("mouseenter", enter);
    el.addEventListener("mouseleave", leave);
    el.addEventListener("focusin", focusIn);
    el.addEventListener("focusout", focusOut);
    return () => {
      el.removeEventListener("mouseenter", enter);
      el.removeEventListener("mouseleave", leave);
      el.removeEventListener("focusin", focusIn);
      el.removeEventListener("focusout", focusOut);
    };
  }, []);

  // A swipe or a keyboard scroll moves the strip by itself: follow it.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    let timer = 0;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))),
        120,
      );
    };
    el.addEventListener("scroll", sync, { passive: true });
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("scroll", sync);
    };
  }, []);

  const playing = shouldAutoplay({ count, reducedMotion, paused, hovered, focused });
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => show(nextSlide(index, count)), SLIDE_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index, count, show]);

  return (
    <div
      ref={root}
      className="flex flex-col gap-3"
      data-carousel-state={playing ? "playing" : "stopped"}
      data-slide={index}
    >
      <div
        ref={strip}
        // Announce slide changes only when the visitor makes them (WAI carousel pattern).
        aria-live={playing ? "off" : "polite"}
        // WCAG 2.1.1: the strip scrolls, so arrow keys must reach it (focus also stops the turn).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region.
        tabIndex={0}
        className="flex snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {count > 1 && (
        <div className="page-gutter mx-auto flex w-full max-w-(--content-max) items-center gap-2">
          <button
            type="button"
            className={BUTTON}
            aria-label={paused ? labels.play : labels.pause}
            onClick={() => setPaused((value) => !value)}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label={labels.previous}
            onClick={() => show(previousSlide(index, count))}
          >
            <ArrowIcon flip />
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label={labels.next}
            onClick={() => show(nextSlide(index, count))}
          >
            <ArrowIcon />
          </button>
        </div>
      )}
    </div>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function ArrowIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`size-5 ${flip ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}
