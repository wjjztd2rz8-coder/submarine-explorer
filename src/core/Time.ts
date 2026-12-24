import { FrameClock } from '../util/frameClock.js';

/**
 * Fixed-timestep clock.
 *
 * Physics runs at a fixed 60 Hz so that behaviour is deterministic and
 * frame-rate independent; rendering runs as fast as the browser allows and
 * interpolates using {@link Time.alpha}.
 */
export class Time {
  /** Seconds per physics step. */
  readonly fixedDelta: number;
  /** Real seconds elapsed since start(). */
  elapsed = 0;
  /** Seconds this frame moves the world on by: real time (clamped), evened out to the screen's beat. */
  frameDelta = 0;
  /** Interpolation factor in [0,1) between the last two physics steps. */
  alpha = 0;
  /** Total number of physics steps executed. */
  steps = 0;

  private accumulator = 0;
  private readonly clock = new FrameClock();
  private started = false;

  /** Guard against the spiral of death after a tab is backgrounded. */
  private readonly maxFrameDelta: number;
  private readonly maxStepsPerFrame: number;

  constructor(fixedHz = 60, maxFrameDelta = 0.25, maxStepsPerFrame = 8) {
    this.fixedDelta = 1 / fixedHz;
    this.maxFrameDelta = maxFrameDelta;
    this.maxStepsPerFrame = maxStepsPerFrame;
  }

  /** Discard frozen physics steps while preserving camera and animation timing. */
  discardSteps(): void {
    this.accumulator = 0;
    this.alpha = 0;
  }

  /** Advance the clock. Returns how many fixed steps the caller should run. */
  tick(nowMs: number): number {
    const dt = Math.min(this.maxFrameDelta, this.clock.tick(nowMs) / 1000);
    if (!this.started) {
      this.started = true;
      return 0;
    }

    this.frameDelta = dt;
    this.elapsed += dt;
    this.accumulator += dt;

    let n = 0;
    while (this.accumulator >= this.fixedDelta && n < this.maxStepsPerFrame) {
      this.accumulator -= this.fixedDelta;
      n++;
    }
    if (n === this.maxStepsPerFrame) this.accumulator = 0; // drop the backlog
    this.steps += n;
    this.alpha = this.accumulator / this.fixedDelta;
    return n;
  }
}
