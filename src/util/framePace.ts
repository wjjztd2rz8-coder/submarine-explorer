/**
 * A steady 30 for a machine that cannot hold more. Between 25 and 45 frames a second a 60 Hz screen
 * shows some pictures for one refresh and some for three, which looks worse than an even half rate, and
 * drawing as fast as possible only queues work up. So such a machine draws every second refresh, and
 * tries the full rate again now and then.
 */
import { screenRate } from './frameClock.js';
import { HeldBack } from './heldBack.js';

/** Slower than this on average (ms), about 44 a second, the full rate is out of reach. */
const SLOW_MS = 22.5;
const HALF_MS = 33.4;
const LOOK_MS = 1500;
const FIRST_HOLD_MS = 20_000;
const LONGEST_HOLD_MS = 320_000;

export class FramePace {
  /** Draw every this many refreshes. */
  every = 1;
  /** Timestamp of the frame drawn last. */
  drawnAt = 0;
  /** Whether something outside slows the page. */
  readonly held = new HeldBack();
  private time = 0;
  private frames = 0;
  private slowLooks = 0;
  private holdMs = 0;
  private nextHoldMs = FIRST_HOLD_MS;

  /** Whether to draw the refresh at `nowMs`. */
  draws(nowMs: number, beatMs = screenRate.intervalMs || 1000 / 60): boolean {
    const look = this.held.refresh(nowMs, beatMs);
    if (look || (this.every > 1 && nowMs - this.drawnAt < (this.every - 0.5) * beatMs)) {
      this.held.left();
      return false;
    }
    this.drawnAt = nowMs;
    return true;
  }

  /** The slow rhythm was not the machine's: back to every refresh, as if nothing had been. */
  release(): void {
    this.every = 1;
    this.time = this.frames = this.slowLooks = this.holdMs = 0;
    this.nextHoldMs = FIRST_HOLD_MS;
  }

  /** A drawn frame of play took `ms`; `spent` once no cheaper picture is left to try. */
  learn(ms: number, spent: boolean, beatMs = screenRate.intervalMs || 1000 / 60): void {
    if (this.every > 1) {
      this.holdMs -= ms;
      if (this.holdMs > 0) return;
      this.every = 1;
      // One slow look is enough to go back.
      this.slowLooks = 1;
      this.time = this.frames = 0;
      return;
    }
    if (!spent) {
      this.time = this.frames = this.slowLooks = 0;
      return;
    }
    this.time += ms;
    this.frames++;
    if (this.time < LOOK_MS) return;
    this.slowLooks = this.time / this.frames > SLOW_MS ? this.slowLooks + 1 : 0;
    this.time = this.frames = 0;
    if (this.slowLooks < 2) return;
    this.every = Math.max(2, Math.floor(HALF_MS / beatMs));
    this.holdMs = this.nextHoldMs;
    this.nextHoldMs = Math.min(LONGEST_HOLD_MS, this.nextHoldMs * 2);
  }
}

/** The dive's own; the quality system teaches it, the loop asks it. */
export const framePace = new FramePace();
