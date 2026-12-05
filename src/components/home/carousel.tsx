"use client";

import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  GUST_MS,
  nextSlide,
  previousSlide,
  shouldAutoplay,
  SLIDE_INTERVAL_MS,
  swipeTarget,
} from "@/domain/home/carousel";

interface Labels {
  pause: string;
  play: string;
  /** «Go to slide {number}», already translated for each slide. */
  goTo: string[];
}

/**
 * The main banner's rotation (F-024 CA-6, constitution IX: the one island of the home page).
 * The slides come from the server as children inside a scroll-snap strip, readable and
 * swipeable without JavaScript. Once loaded, this stacks them in one place and turns them with a
 * «brisa» gust (CSS, `.carousel-stage`), and draws a capsule with the pause button and one line
 * per slide that fills as its time runs out. WCAG 2.2.2: a visible pause button, no turning while
 * pointed at or focused, none with reduced motion.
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
  const stage = useRef<HTMLDivElement>(null);
  const [enhanced, setEnhanced] = useState(false);
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [gust, setGust] = useState(false);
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

  // Take over from the scroll strip: keep the slide the visitor may have swiped to already.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    setIndex(Math.min(count - 1, Math.round(el.scrollLeft / Math.max(1, el.clientWidth))));
    el.scrollLeft = 0;
    setEnhanced(true);
  }, [count]);

  // Only the current slide (and the one the gust carries away) is shown; the rest are inert.
  useEffect(() => {
    if (!enhanced) return;
    Array.from(stage.current?.children ?? []).forEach((child, i) => {
      const state = i === index ? "active" : i === leaving ? "leaving" : "";
      child.setAttribute("data-state", state);
      child.toggleAttribute("data-gust", i === index && gust);
      child.toggleAttribute("inert", i !== index);
      if (i === index) child.removeAttribute("aria-hidden");
      else child.setAttribute("aria-hidden", "true");
    });
  }, [enhanced, index, leaving, gust]);

  const show = useCallback(
    (target: number) => {
      if (target === index) return;
      setLeaving(reducedMotion ? null : index);
      setGust(!reducedMotion);
      setIndex(target);
    },
    [index, reducedMotion],
  );

  // The gust is over: the old slide goes back to sleep.
  useEffect(() => {
    if (leaving === null) return;
    const timer = window.setTimeout(() => setLeaving(null), GUST_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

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

  const playing = enhanced && shouldAutoplay({ count, reducedMotion, paused, hovered, focused });

  // Arrow keys and a sideways swipe turn the stacked slides (the strip scrolled by itself).
  useEffect(() => {
    const el = stage.current;
    if (!el || !enhanced) return;
    let from: number | null = null;
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") show(nextSlide(index, count));
      else if (event.key === "ArrowLeft") show(previousSlide(index, count));
      else return;
      event.preventDefault();
    };
    const down = (event: PointerEvent) => {
      from = event.isPrimary ? event.clientX : null;
    };
    const up = (event: PointerEvent) => {
      if (from !== null) show(swipeTarget(index, count, event.clientX - from));
      from = null;
    };
    const cancel = () => (from = null);
    // A drag of the photo or a link would start the browser's own drag and cancel the swipe.
    const noDrag = (event: DragEvent) => event.preventDefault();
    el.addEventListener("keydown", key);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("dragstart", noDrag);
    return () => {
      el.removeEventListener("keydown", key);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("dragstart", noDrag);
    };
  }, [enhanced, index, count, show]);

  return (
    <div
      ref={root}
      className="flex flex-col gap-1"
      data-carousel-state={playing ? "playing" : "stopped"}
      data-slide={index}
    >
      <div
        ref={stage}
        // Announce slide changes only when the visitor makes them (WAI carousel pattern).
        aria-live={playing ? "off" : "polite"}
        // WCAG 2.1.1: arrow keys reach the slides (focus also stops the turn).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region.
        tabIndex={0}
        className={
          enhanced
            ? "carousel-stage"
            : "flex snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain [&::-webkit-scrollbar]:hidden"
        }
        data-gusting={leaving === null ? undefined : ""}
      >
        {children}
      </div>
      <div className="page-gutter mx-auto flex w-full max-w-(--content-max)">
        <div className="carousel-capsule">
          <button
            type="button"
            className="carousel-toggle"
            aria-label={paused ? labels.play : labels.pause}
            onClick={() => setPaused((value) => !value)}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
          </button>
          {labels.goTo.map((label, i) => (
            <button
              key={label}
              type="button"
              className="carousel-dot"
              aria-label={label}
              aria-current={i === index ? "true" : undefined}
              onClick={() => show(i)}
            >
              <span className="carousel-track">
                {/* With reduced motion nothing turns, so there is no time line to fill. */}
                {enhanced && !reducedMotion && i === index && (
                  <span
                    // A new line for each slide restarts the fill.
                    key={index}
                    className="carousel-fill"
                    style={
                      {
                        "--slide-interval": `${SLIDE_INTERVAL_MS}ms`,
                        animationPlayState: playing ? "running" : "paused",
                      } as CSSProperties
                    }
                    // The turn follows the line: pausing it holds the slide where it is.
                    onAnimationEnd={() => {
                      if (playing) show(nextSlide(index, count));
                    }}
                  />
                )}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="currentColor">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="currentColor">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}
