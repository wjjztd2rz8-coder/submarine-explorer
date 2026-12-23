/** The Line's own vertical motion: a target depth, a fling, and an eased glide between places. */
import { clamp } from '../util/math.js';

export class LineScroll {
  depth: number;
  /** m/s, for the water's response. */
  speed = 0;
  private target: number;
  private fling = 0;
  private glide: { from: number; to: number; t: number; seconds: number } | null = null;

  constructor(
    private min: number,
    private max: number,
    start = min,
  ) {
    this.depth = this.target = clamp(start, min, max);
  }

  setRange(min: number, max: number): void {
    const atTop = this.depth <= this.min + 0.5;
    this.min = min;
    this.max = max;
    this.depth = atTop ? min : clamp(this.depth, min, max);
    this.target = atTop ? min : clamp(this.target, min, max);
  }

  /** The shallowest it goes. */
  get top(): number {
    return this.min;
  }

  get atTop(): boolean {
    return this.target <= this.min + 1;
  }

  get gliding(): boolean {
    return this.glide !== null;
  }

  /** Wheel and keys: move the target; the view follows smoothly. */
  push(metres: number): void {
    if (this.glide) this.target = this.depth;
    this.glide = null;
    this.fling = 0;
    this.target = clamp(this.target + metres, this.min, this.max);
  }

  /** Finger or drag: the water stays under it. */
  drag(metres: number): void {
    this.glide = null;
    this.fling = 0;
    this.depth = this.target = clamp(this.depth + metres, this.min, this.max);
  }

  release(metresPerSecond: number): void {
    this.fling = metresPerSecond;
  }

  /** Travel to a depth. Long trips take longer, but never long. */
  to(depth: number, instant = false): void {
    const to = clamp(depth, this.min, this.max);
    this.fling = 0;
    this.target = to;
    if (instant) {
      this.glide = null;
      this.depth = to;
      return;
    }
    const distance = Math.abs(to - this.depth);
    this.glide = {
      from: this.depth,
      to,
      t: 0,
      seconds: clamp(0.55 + Math.log10(1 + distance / 60) * 0.75, 0.55, 2.2),
    };
  }

  update(dt: number): void {
    const before = this.depth;
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / g.seconds);
      const e = g.t < 0.5 ? 4 * g.t ** 3 : 1 - (-2 * g.t + 2) ** 3 / 2;
      this.depth = g.from + (g.to - g.from) * e;
      if (g.t >= 1) this.glide = null;
    } else {
      if (Math.abs(this.fling) > 2) {
        this.target = clamp(this.target + this.fling * dt, this.min, this.max);
        this.fling *= Math.exp(-dt * 1.9);
        this.depth = this.target;
      } else this.depth += (this.target - this.depth) * (1 - Math.exp(-dt * 9));
      if (Math.abs(this.target - this.depth) < 0.02) this.depth = this.target;
    }
    this.speed = dt > 0 ? (this.depth - before) / dt : 0;
  }
}
