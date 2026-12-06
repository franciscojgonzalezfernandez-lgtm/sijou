/** Time each banner slide stays before the next one (F-024 CA-6). */
export const SLIDE_INTERVAL_MS = 5_000;

/** Length of the «brisa» gust that carries one slide out and the next one in. */
export const GUST_MS = 1_100;

/** A horizontal swipe shorter than this (px) is a tap or a wobble, not a turn. */
export const SWIPE_THRESHOLD_PX = 40;

/** The slide after `index`, back to the first after the last. */
export function nextSlide(index: number, count: number): number {
  return count <= 0 ? 0 : (index + 1) % count;
}

/** The slide before `index`, round to the last before the first. */
export function previousSlide(index: number, count: number): number {
  return count <= 0 ? 0 : (index - 1 + count) % count;
}

/**
 * The slide a horizontal swipe of `dx` pixels leads to: a swipe to the left shows the next one,
 * to the right the previous one, and a short one stays put.
 */
export function swipeTarget(index: number, count: number, dx: number): number {
  if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return index;
  return dx < 0 ? nextSlide(index, count) : previousSlide(index, count);
}

export interface AutoplayState {
  count: number;
  /** `prefers-reduced-motion: reduce`. */
  reducedMotion: boolean;
  /** The visitor pressed «Pausar». */
  paused: boolean;
  hovered: boolean;
  /** Keyboard focus is inside the carousel. */
  focused: boolean;
}

/**
 * CA-6 and WCAG 2.2.2: the banner turns by itself only with two slides or more, without reduced
 * motion, and while nobody paused it, points at it or has focus inside it.
 */
export function shouldAutoplay(state: AutoplayState): boolean {
  return (
    state.count > 1 && !state.reducedMotion && !state.paused && !state.hovered && !state.focused
  );
}
