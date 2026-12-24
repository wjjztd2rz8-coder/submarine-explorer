import { screenRate } from './frameClock.js';

/** Awaited between two pieces of long work; resolves at once until this frame's share is used up, or `now`. */
export type Pause = (now?: boolean) => Promise<void> | undefined;

/** Share of a frame that drawing and long work may take together. */
const FULL = 0.7;

/** The frame going on: when it began, how long frames are on this screen (ms), when long work must stop. */
const frame = { at: 0, length: 1000 / 60, until: 0 };

function newFrame(at: number, share: number): void {
  if (at !== frame.at) {
    // Until the screen's rate is known, the shortest gap seen lately: a late frame says nothing about it.
    const shortest = Math.min(frame.length * 1.02, Math.max(6, at - frame.at));
    frame.length = Math.min(1000 / 60, screenRate.intervalMs || shortest);
    frame.at = at;
    frame.until = 0;
  }
  frame.until = Math.max(frame.until, performance.now() + share, at + frame.length * FULL);
}

/**
 * Spread long work over frames so the picture keeps moving. Each frame draws first, then the work gets
 * what is left of it, `leastMs` at any rate, shared with whatever else is being spread. While `hidden`
 * (nothing to see), it takes far more of each frame.
 */
export function pacer(leastMs = 6, hidden: () => boolean = () => false): Pause {
  const share = (): number => (hidden() ? 50 : leastMs);
  let until = performance.now() + share();
  return (now = false) => {
    if (!now && performance.now() < until) return undefined;
    return new Promise((done) => {
      let resumed = false;
      const resume = (at: number): void => {
        if (resumed) return;
        resumed = true;
        window.clearTimeout(fallback);
        if (at !== frame.at || hidden()) newFrame(at, share());
        until = frame.until;
        done();
      };
      // Frames stop in a hidden tab; the work should not.
      const fallback = window.setTimeout(() => resume(performance.now()), 200);
      requestAnimationFrame((at) => window.setTimeout(() => resume(at), 0));
    });
  };
}
