/**
 * How a fall is timed. Depth against time is one smooth curve: a slow start in the sunlight, then
 * faster and faster, then the brakes. Deep sites take longer, but the speed grows with the depth, so
 * Challenger Deep feels twenty times deeper without taking twenty times as long.
 *
 * What streams past the window is slower than the true speed (nobody can read 400 m/s), and equal to
 * it by the end, when the real sea floor takes over.
 */
import { clamp, clamp01 } from '../util/math.js';

export interface FallShape {
  /** Whole fall in seconds, control handed over at the end. */
  seconds: number;
  /** The last part, inside the real site. */
  approachS: number;
  /** Metres above the arrival pose at which the real site takes over. */
  approachM: number;
}

export interface FallKind {
  repeat: boolean;
  calm: boolean;
}

const DEEPEST = 10935;

export function fallShape(depthM: number, { repeat, calm }: FallKind): FallShape {
  const shallow = depthM < 200;
  const full = shallow ? 10.2 : 12.5 + 18 * Math.sqrt(Math.min(1, depthM / DEEPEST));
  const seconds = calm ? 11 : repeat ? Math.max(shallow ? 6 : 8.5, full * 0.4) : full;
  // Once the site shows, the fall is nearly done: a boat that hangs there reads as one to be steered.
  const approachS = shallow ? 3.2 : repeat || calm ? 3.5 : 4.4;
  return {
    seconds,
    approachS,
    approachM: clamp(depthM * 0.32, 14, repeat || calm ? 60 : 90),
  };
}

/** True speed to what the eye is shown: the same when slow, softened when fast. */
export function shownSpeed(metresPerSecond: number): number {
  const v = Math.abs(metresPerSecond);
  return v < 30 ? v : 30 * (v / 30) ** 0.56;
}

const STEP = 1 / 30;
/** 2 would glide to a halt over seconds; nearer 1 the boat keeps its speed and then arrives. */
const BRAKE = 1.4;

export class FallCurve {
  readonly seconds: number;
  /** When the real site takes over. */
  readonly approachAt: number;
  private readonly depths: Float64Array;
  private readonly flows: Float64Array;
  readonly topSpeed: number;

  constructor(
    readonly depthM: number,
    readonly shape: FallShape,
  ) {
    this.seconds = shape.seconds;
    this.approachAt = shape.seconds - shape.approachS;
    const keys = this.keys();
    const slopes = monotoneSlopes(keys, 0, this.arrivalSpeed);
    if (keys.length > 4) {
      // The hard braking before that key is its own business.
      slopes[keys.length - 2] = 1.5 * this.arrivalSpeed;
      slopes[keys.length - 1] = this.arrivalSpeed;
    }
    const n = Math.ceil(this.seconds / STEP) + 1;
    this.depths = new Float64Array(n);
    this.flows = new Float64Array(n);
    let top = 0;
    for (let i = 0; i < n; i++) {
      const t = i * STEP;
      this.depths[i] = Math.max(i ? this.depths[i - 1]! : 0, this.exact(t, keys, slopes));
      if (!i) continue;
      const v = (this.depths[i]! - this.depths[i - 1]!) / STEP;
      top = Math.max(top, v);
      this.flows[i] = this.flows[i - 1]! + shownSpeed(v) * STEP;
    }
    this.topSpeed = top;
  }

  /** Sinking speed as the real site takes over (m/s). */
  private get arrivalSpeed(): number {
    return (BRAKE * this.shape.approachM) / this.shape.approachS;
  }

  private keys(): Array<[number, number]> {
    const end = this.depthM - this.shape.approachM;
    const at = this.approachAt;
    const keys: Array<[number, number]> = [[0, 0]];
    // Where the light goes is worth the time: sunlight, twilight, then the long dark.
    if (at > 12 && end > 300) {
      keys.push([2.4, 9]);
      // From hundreds of metres a second the brakes are nearly done before the site shows.
      if (end > 1500)
        keys.push([at * 0.29, 200], [at * 0.47, 1000], [at - 1.4, end - 1.75 * this.arrivalSpeed]);
      else keys.push([at * 0.42, Math.min(200, end * 0.36)]);
    } else if (at > 2) keys.push([at * 0.3, end * 0.12]);
    keys.push([at, end]);
    return keys;
  }

  private exact(
    t: number,
    keys: ReadonlyArray<readonly [number, number]>,
    slopes: readonly number[],
  ): number {
    if (t >= this.approachAt) return this.depthM - this.heightAt(t);
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1]![0]) i++;
    const [t0, d0] = keys[i]!;
    const [t1, d1] = keys[i + 1]!;
    const h = t1 - t0;
    const s = clamp01((t - t0) / h);
    const s2 = s * s;
    const s3 = s2 * s;
    return (
      d0 * (2 * s3 - 3 * s2 + 1) +
      slopes[i]! * h * (s3 - 2 * s2 + s) +
      d1 * (3 * s2 - 2 * s3) +
      slopes[i + 1]! * h * (s3 - s2)
    );
  }

  /** Metres above the arrival pose: still sinking to the eye until the last moment, then stopped. */
  heightAt(t: number): number {
    const left = 1 - clamp01((t - this.approachAt) / this.shape.approachS);
    return this.shape.approachM * left ** BRAKE;
  }

  depthAt(t: number): number {
    return sample(this.depths, t / STEP);
  }

  /** Metres of water that have streamed past the window by then. */
  flowAt(t: number): number {
    return sample(this.flows, t / STEP);
  }

  timeAt(depthM: number): number {
    const d = this.depths;
    let lo = 0;
    let hi = d.length - 1;
    if (depthM >= d[hi]!) return this.seconds;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid]! < depthM) lo = mid;
      else hi = mid;
    }
    const span = d[hi]! - d[lo]!;
    return (lo + (span > 0 ? (depthM - d[lo]!) / span : 0)) * STEP;
  }
}

function sample(table: Float64Array, at: number): number {
  const x = clamp(at, 0, table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(x));
  return table[i]! + (table[i + 1]! - table[i]!) * (x - i);
}

/** Fritsch-Carlson: a cubic through the keys that never overshoots or turns back. */
function monotoneSlopes(
  keys: ReadonlyArray<readonly [number, number]>,
  first: number,
  last: number,
): number[] {
  const n = keys.length;
  const chord = keys.slice(1).map(([t, d], i) => (d - keys[i]![1]) / (t - keys[i]![0]));
  const slopes = keys.map((_, i) =>
    i === 0 ? first : i === n - 1 ? last : (chord[i - 1]! + chord[i]!) / 2,
  );
  chord.forEach((c, i) => {
    if (c <= 0) {
      slopes[i] = slopes[i + 1] = 0;
      return;
    }
    const a = slopes[i]! / c;
    const b = slopes[i + 1]! / c;
    const s = a * a + b * b;
    if (s <= 9) return;
    const k = 3 / Math.sqrt(s);
    slopes[i] = k * a * c;
    slopes[i + 1] = k * b * c;
  });
  return slopes;
}
