/**
 * Even time from uneven timestamps. Safari's `requestAnimationFrame` times are off by up to a third of
 * a frame while the picture itself changes on the screen's beat, so motion fed the raw difference
 * shakes although no frame is late. `ScreenRate` learns the beat; `FrameClock` counts it.
 */

/** Refresh rates screens have (Hz). */
const RATES = [50, 60, 72, 75, 90, 100, 120, 144, 165, 240];
/** How near the measured rate must be to one of them. */
const NEAR = 0.015;
const WINDOW = 48;
const LOOK_EVERY = 16;
/** Slower than any screen: the machine shows every second or third refresh. */
const SLOWEST_SCREEN_MS = 1000 / 48;

/** The screen's refresh interval, from the times between frames. */
export class ScreenRate {
  /** One refresh (ms); 0 until known. */
  intervalMs = 0;
  /** The usual time between frames lately (ms); 0 until known. */
  usualMs = 0;
  /** Counts the looks taken, so a clock can tell when there is news. */
  looks = 0;
  private readonly gaps: number[] = [];
  private count = 0;
  private last = 0;
  private candidate = 0;

  /** The time of a frame. Several loops may report the same one. */
  at(nowMs: number): void {
    if (nowMs <= this.last) return;
    if (this.last) this.add(nowMs - this.last);
    this.last = nowMs;
  }

  add(gapMs: number): void {
    if (!(gapMs > 0) || gapMs > 250) return;
    this.gaps[this.count++ % WINDOW] = gapMs;
    if (this.count >= WINDOW && this.count % LOOK_EVERY === 0) this.look();
  }

  private look(): void {
    this.looks++;
    const middle = [...this.gaps].sort((a, b) => a - b)[WINDOW >> 1]!;
    this.usualMs = middle;
    // The middle one is only as good as the timer; the average over what looks like single beats is not.
    let time = 0;
    let beats = 0;
    for (const gap of this.gaps) {
      if (gap > middle * 4) continue;
      time += gap;
      beats += gap > middle * 1.7 ? Math.round(gap / middle) : 1;
    }
    const found = this.screenFor(time / beats);
    // Twice the same answer before it counts; a slower machine is not a slower screen.
    const multiple = found / this.intervalMs;
    const same = this.intervalMs > 0 && Math.abs(multiple - Math.round(multiple)) < NEAR;
    if (found && found === this.candidate && !same) this.intervalMs = found;
    this.candidate = found;
  }

  /** The screen that shows a frame every `beatMs`, or 0. */
  private screenFor(beatMs: number): number {
    const near = (hz: number, shown = 1): boolean =>
      Math.abs((beatMs * hz) / shown / 1000 - 1) < NEAR;
    if (beatMs < SLOWEST_SCREEN_MS) return 1000 / (RATES.find((hz) => near(hz)) ?? Infinity);
    // Slow frames say little: 16 and 33 ms by turns average 25, which is no proof of a 120 Hz screen.
    // Only guess, while nothing better is known, that a steady 30 or 20 is an ordinary screen.
    return !this.intervalMs && (near(60, 2) || near(60, 3)) ? 1000 / 60 : 0;
  }
}

/** The page has one screen, whichever loop is drawing. */
export const screenRate = new ScreenRate();

/** Share of the difference from real time that each frame takes back. */
const CATCH_UP = 0.03;
/** A late timestamp borrows from the next: count another number of beats only when this much of one is off. */
const SURE = 0.9;
/** This many beats off the screen's rate must have changed. */
const LOST = 1.5;
/** From here a frame is a stall, not a beat: pass it on as it is. */
const STALL_MS = 100;

/** Turns frame times into even steps that never drift from them. */
export class FrameClock {
  /** Real time not yet given out (ms); below zero when ahead. */
  private owed = 0;
  private last = -1;
  /** Beats the last frame took. */
  private beats = 1;
  /** The look at which the beat did not fit; raw until the next one. */
  private doubted = -1;

  constructor(private readonly screen: ScreenRate = screenRate) {}

  /** Milliseconds to move the world on by for the frame at `nowMs`. */
  tick(nowMs: number): number {
    this.screen.at(nowMs);
    const gap = this.last < 0 ? 0 : Math.max(0, nowMs - this.last);
    this.last = nowMs;
    const beat = this.screen.intervalMs;
    const due = gap + this.owed;
    if (!beat || gap >= STALL_MS || this.doubted === this.screen.looks) return this.give(due, due);
    // What is due holds the error of one timestamp, the gap that of two.
    const seen = due / beat;
    if (Math.abs(seen - this.beats) > SURE) this.beats = Math.max(1, Math.round(seen));
    const even = this.beats * beat;
    if (Math.abs(due - even) > beat * LOST) {
      this.doubted = this.screen.looks;
      return this.give(due, due);
    }
    return this.give(due, even + (due - even) * CATCH_UP);
  }

  private give(due: number, ms: number): number {
    const given = Math.max(0, ms);
    this.owed = due - given;
    return given;
  }
}
