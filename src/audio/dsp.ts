/**
 * Offline synthesis: every textured sound the game needs, computed as plain sample arrays.
 *
 * Sounds that are a crowd of small physical events (bubbles, a hull shifting, shrimp, ice) are cheaper and
 * more alive when their physics is computed once than when faked with live oscillators. Each function is
 * pure and seeded, so tests and the loudness report hear exactly what players hear.
 */

export type Random = () => number;

/** mulberry32: small, fast, repeatable. */
export function seeded(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;
const between = (r: Random, a: number, b: number): number => a + (b - a) * r();
/** Even across octaves, as pitch is heard. */
const betweenLog = (r: Random, a: number, b: number): number => a * (b / a) ** r();

/** Scale to a peak and fade the two ends, so no buffer can click. */
export function finish(out: Float32Array, rate: number, peak = 0.9, fadeS = 0.004): Float32Array {
  let max = 0;
  let mean = 0;
  for (const v of out) mean += v;
  mean /= out.length || 1;
  for (let i = 0; i < out.length; i++) {
    out[i]! -= mean;
    max = Math.max(max, Math.abs(out[i]!));
  }
  const scale = max > 0 ? peak / max : 0;
  const fade = Math.min(out.length >> 1, Math.max(1, Math.round(fadeS * rate)));
  for (let i = 0; i < out.length; i++) {
    const edge = Math.min(1, i / fade, (out.length - 1 - i) / fade);
    out[i]! *= scale * edge;
  }
  return out;
}

/** Blend the overrun back into the head at equal power, so a noise loop has no seam. */
function seamless(raw: Float32Array, length: number): Float32Array {
  const out = raw.slice(0, length);
  const overlap = raw.length - length;
  for (let i = 0; i < overlap; i++) {
    const t = i / overlap;
    out[i] = raw[i]! * Math.sin((t * Math.PI) / 2) + raw[length + i]! * Math.cos((t * Math.PI) / 2);
  }
  return out;
}

/** Looping noise. `tilt` 0 is white, 1 is brown (minus 6 dB per octave). */
export function noiseLoop(rate: number, seconds: number, tilt: 0 | 1, seed: number): Float32Array {
  const r = seeded(seed);
  const length = Math.floor(rate * seconds);
  const raw = new Float32Array(length + Math.floor(rate * 0.25));
  let low = 0;
  for (let i = 0; i < raw.length; i++) {
    const white = r() * 2 - 1;
    // The leak keeps brown noise from wandering off centre.
    low += (white - low) * 0.02;
    raw[i] = tilt ? low : white;
  }
  const out = seamless(raw, length);
  let sum = 0;
  for (const v of out) sum += v * v;
  const scale = 0.25 / Math.sqrt(sum / length);
  for (let i = 0; i < length; i++) out[i]! *= scale;
  return out;
}

/**
 * Air bubbles. A bubble of radius r rings at the Minnaert frequency, 3.26 / r Hz at the surface, and dies
 * away faster the smaller it is; as it nears the surface its pitch lifts. The damping law is van den Doel's
 * ("Physically based models for liquid sounds", 2005). `rate` is bubbles per second over time.
 */
export function bubbles(
  rate: number,
  seconds: number,
  seed: number,
  density: (t: number) => number,
  radiusMm: [number, number] = [1.2, 14],
): [Float32Array, Float32Array] {
  const r = seeded(seed);
  const left = new Float32Array(Math.floor(rate * seconds));
  const right = new Float32Array(left.length);
  for (let t = 0; t < seconds;) {
    const perSecond = Math.max(0.2, density(t));
    t += -Math.log(1 - r()) / perSecond;
    const radius = betweenLog(r, radiusMm[0], radiusMm[1]) / 1000;
    const hz = 3.26 / radius;
    if (hz > rate * 0.4) continue;
    const damping = 0.13 / radius + 0.0072 * radius ** -1.5;
    const rise = r() < 0.4 ? between(r, 0.02, 0.12) * damping : 0;
    const amp = (radius * 1000) ** 0.75 * r() ** 2;
    const pan = r();
    const gl = amp * Math.cos((pan * Math.PI) / 2);
    const gr = amp * Math.sin((pan * Math.PI) / 2);
    const start = Math.floor(t * rate);
    const count = Math.min(left.length - start, Math.floor((rate * 4.8) / damping));
    let phase = 0;
    for (let i = 0; i < count; i++) {
      const s = i / rate;
      phase += (TAU * hz * (1 + rise * s)) / rate;
      const v = Math.sin(phase) * Math.exp(-damping * s) * Math.min(1, i / 12);
      left[start + i]! += v * gl;
      right[start + i]! += v * gr;
    }
  }
  return [finish(left, rate), finish(right, rate)];
}

/** A bank of two-pole resonators: the body that a scrape, tap or slip excites. */
class Body {
  private readonly y1: Float64Array;
  private readonly y2: Float64Array;
  private readonly a1: Float64Array;
  private readonly a2: Float64Array;
  private readonly level: Float64Array;
  constructor(
    private readonly rate: number,
    readonly modes: ReadonlyArray<{ hz: number; ringS: number; gain: number }>,
  ) {
    const n = modes.length;
    this.y1 = new Float64Array(n);
    this.y2 = new Float64Array(n);
    this.a1 = new Float64Array(n);
    this.a2 = new Float64Array(n);
    // A tap makes a low resonator swing 1 / sin(w) times further than a high one; even that out, so
    // `gain` means what it says and the sound is not all bass.
    this.level = Float64Array.from(modes, (m) => m.gain * Math.sin((TAU * m.hz) / rate));
    this.bend(1);
  }
  /** Shift every mode together, as when the load on a plate changes. */
  bend(by: number): void {
    this.modes.forEach((m, i) => {
      const pole = Math.exp(-6.91 / (m.ringS * this.rate));
      this.a1[i] = 2 * pole * Math.cos((TAU * Math.min(m.hz * by, this.rate * 0.45)) / this.rate);
      this.a2[i] = -pole * pole;
    });
  }
  step(x: number): number {
    let sum = 0;
    for (let i = 0; i < this.modes.length; i++) {
      const y = x + this.a1[i]! * this.y1[i]! + this.a2[i]! * this.y2[i]!;
      this.y2[i] = this.y1[i]!;
      this.y1[i] = y;
      sum += y * this.level[i]!;
    }
    return sum;
  }
}

export interface GroanOptions {
  /** Slips per second at the start, middle and end: the melody of the groan. */
  slip: [number, number, number];
  seconds: number;
  /** Lowest body mode, Hz. */
  body: number;
  /** Mode ring time, s. Steel rings; timber and ice do not. */
  ring: number;
  modes?: number;
  /** 0 an even moan, 1 a gritty creak. */
  grit?: number;
}

/**
 * Stick-slip: a loaded joint holds, slips, holds again. The slips come fast enough to be heard as a low
 * moan, and the plates around the joint ring with them. This is what a squeezed hull, a ship's side, a door
 * hinge and pack ice have in common; only the rates and the body differ.
 */
export function groan(rate: number, seed: number, o: GroanOptions): Float32Array {
  const r = seeded(seed);
  const out = new Float32Array(Math.floor(rate * o.seconds));
  const modes = Array.from({ length: o.modes ?? 9 }, (_, i) => ({
    hz: o.body * (1 + i * 0.83 + i * i * 0.11) * between(r, 0.94, 1.06),
    ringS: (o.ring * between(r, 0.6, 1.2)) / (1 + i * 0.35),
    gain: between(r, 0.5, 1) / (1 + i * 0.3),
  }));
  const body = new Body(rate, modes);
  const grit = o.grit ?? 0.3;
  const wobble = between(r, 0.5, 1.4);
  const wobblePhase = between(r, 0, TAU);
  let phase = 0;
  let hold = 1;
  let kick = 0;
  let load = 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    const s = i / rate;
    const [a, b, c] = o.slip;
    const path = t < 0.5 ? a + (b - a) * smooth(t * 2) : b + (c - b) * smooth(t * 2 - 1);
    const slip = path * (1 + 0.06 * Math.sin(TAU * wobble * s + wobblePhase));
    phase += slip / rate;
    if (phase >= hold) {
      phase -= hold;
      hold = 1 + (r() - 0.5) * grit;
      load = 1 - r() * grit * 0.8;
      kick = load;
    }
    // A short sharp slip reaches the upper plates; those are what small speakers can play.
    kick *= 0.75;
    // Slow swell in, longer release; pressure never starts or stops at once.
    const env = smooth(Math.min(1, t / 0.28)) * smooth(Math.min(1, (1 - t) / 0.5));
    // The load shifts the plates as well, so the whole sound leans with the slip rate.
    if (i % 64 === 0) body.bend((slip / o.slip[1]) ** 0.3);
    const saw = (phase / hold - 0.5) * 0.12;
    out[i] = body.step((kick + saw + (r() - 0.5) * 0.05 * grit) * env) + saw * env * 0.2;
  }
  return finish(out, rate, 0.9, 0.02);
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** One struck object: a short tap into a resonant body, with an optional low thump under it. */
export function knock(
  rate: number,
  seed: number,
  o: {
    body: number;
    ring: number;
    modes?: number;
    spread?: number;
    thump?: number;
    hard?: number;
    seconds: number;
  },
): Float32Array {
  const r = seeded(seed);
  const out = new Float32Array(Math.floor(rate * o.seconds));
  const n = o.modes ?? 10;
  const body = new Body(
    rate,
    Array.from({ length: n }, (_, i) => ({
      hz: o.body * (1 + i * (o.spread ?? 1.37)) * between(r, 0.9, 1.1),
      ringS: (o.ring * between(r, 0.5, 1.3)) / (1 + i * 0.3),
      gain: between(r, 0.3, 1) / (1 + i * 0.22),
    })),
  );
  // Harder contacts are shorter, so they reach higher modes.
  const contact = Math.max(2, Math.floor(rate * (0.0035 - 0.003 * (o.hard ?? 0.5))));
  for (let i = 0; i < out.length; i++) {
    const s = i / rate;
    const tap = i < contact ? Math.sin((Math.PI * i) / contact) * (0.8 + 0.4 * r()) : 0;
    const thump = o.thump
      ? o.thump * Math.sin(TAU * (48 * s + 1.6 * (1 - Math.exp(-s * 28)))) * Math.exp(-s * 9)
      : 0;
    out[i] = body.step(tap) + thump * Math.min(1, i / 40);
  }
  return finish(out, rate, 0.9, 0.0008);
}

/** The surface closing over the boat: a flat slap, a deep heave, and spray that dulls as it is drowned. */
export function slap(rate: number, seed: number): [Float32Array, Float32Array] {
  const seconds = 3.2;
  const channel = (offset: number): Float32Array => {
    const r = seeded(seed + offset);
    const out = new Float32Array(Math.floor(rate * seconds));
    let low = 0;
    let lower = 0;
    let bed = 0;
    for (let i = 0; i < out.length; i++) {
      const s = i / rate;
      const white = r() * 2 - 1;
      // The cutoff falls from open air to under water in about half a second.
      const cutoff = 240 + 9000 * Math.exp(-s * 5.2);
      const k = 1 - Math.exp((-TAU * cutoff) / rate);
      low += (white - low) * k;
      lower += (low - lower) * k;
      bed += (white - bed) * 0.018;
      const hit = Math.exp(-s * 13) * Math.min(1, s / 0.004);
      const spray = Math.exp(-s * 3.1) * Math.min(1, s / 0.05) * 0.5;
      const churn = Math.exp(-s * 1.7) * Math.min(1, s / 0.18);
      const heave =
        Math.sin(TAU * (38 * s + 1.9 * (1 - Math.exp(-s * 11)))) *
        Math.exp(-s * 3.4) *
        Math.min(1, s / 0.006);
      out[i] = lower * (hit * 1.5 + spray) + bed * churn * 2.6 + heave * 0.5;
    }
    return finish(out, rate);
  };
  return [channel(0), channel(101)];
}

/**
 * Snapping shrimp: thousands of claws, each a collapsing bubble that makes one very short broadband crack.
 * Most are far off and faint, a few are close.
 */
export function shrimp(
  rate: number,
  seconds: number,
  seed: number,
  perSecond: number,
): [Float32Array, Float32Array] {
  const r = seeded(seed);
  const left = new Float32Array(Math.floor(rate * seconds));
  const right = new Float32Array(left.length);
  for (let n = 0; n < perSecond * seconds; n++) {
    // Leave the ends clear: the pattern loops without a cut.
    const start = Math.floor(between(r, 0.005, seconds - 0.02) * rate);
    const amp = 0.04 + 0.96 * r() ** 9;
    const hz = betweenLog(r, 2200, Math.min(9000, rate * 0.4));
    const pan = r();
    const length = Math.floor(rate * between(r, 0.0012, 0.004));
    for (let i = 0; i < length && start + i < left.length; i++) {
      const s = i / rate;
      const v = amp * Math.sin(TAU * hz * s) * Math.exp(-s * 1500) * (0.7 + 0.6 * r());
      left[start + i]! += v * Math.cos((pan * Math.PI) / 2);
      right[start + i]! += v * Math.sin((pan * Math.PI) / 2);
    }
  }
  return [finish(left, rate), finish(right, rate)];
}

/**
 * One sperm whale click, heard from far off. Sound bounces between the air sacs at either end of the
 * spermaceti organ, so each click is a row of pulses a few milliseconds apart, each weaker than the last.
 */
export function whaleClick(rate: number, seed: number): Float32Array {
  const r = seeded(seed);
  const out = new Float32Array(Math.floor(rate * 0.16));
  const gap = between(r, 0.0052, 0.0064);
  for (let pulse = 0; pulse < 5; pulse++) {
    const start = Math.floor(rate * (0.002 + pulse * gap));
    const hz = between(r, 2300, 3600) * (1 - pulse * 0.06);
    for (let i = 0; i < rate * 0.012 && start + i < out.length; i++) {
      const s = i / rate;
      out[start + i]! +=
        0.55 ** pulse *
        (Math.sin(TAU * hz * s) + 0.7 * Math.sin(TAU * hz * 0.41 * s)) *
        Math.exp(-s * 620);
    }
  }
  // The dull wooden knock left after kilometres of water have taken the top off.
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const s = i / rate;
    low += (out[i]! - low) * 0.45;
    out[i] = low + 0.25 * Math.sin(TAU * 480 * s) * Math.exp(-s * 90);
  }
  return finish(out, rate, 0.9, 0.001);
}

/** A crack running through an ice sheet: high frequencies travel faster, so it arrives as a falling chirp. */
export function iceChirp(rate: number, seed: number): Float32Array {
  const r = seeded(seed);
  const seconds = between(r, 0.7, 1.2);
  const out = new Float32Array(Math.floor(rate * seconds));
  const spread = between(r, 26, 44);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const s = i / rate;
    const hz = 170 + 2600 / (1 + s * spread) ** 1.15;
    phase += (TAU * hz) / rate;
    const env = Math.min(1, s / 0.004) * Math.exp(-s * 5.5);
    out[i] = (Math.sin(phase) + 0.25 * Math.sin(phase * 2.01)) * env;
  }
  return finish(out, rate, 0.9, 0.002);
}

export interface Space {
  /** Time to fall 60 dB, s. */
  tail: number;
  /** Brightness at the start and at the end of the tail, Hz. */
  bright: number;
  dark: number;
  /** How long the reflections take to gather, s. */
  bloom: number;
  /** Far walls answering as separate echoes: delay s, level, side -1..1. */
  walls?: ReadonlyArray<[number, number, number]>;
}

/** The sound of a place: stereo impulse response of open water, a canyon, an ice ceiling. */
export function impulse(rate: number, seed: number, o: Space): [Float32Array, Float32Array] {
  // Below about -48 dB it is inaudible under the beds, and convolution cost grows with length.
  const length = Math.floor(rate * o.tail * 0.8);
  const channel = (side: -1 | 1): Float32Array => {
    const r = seeded(seed + (side + 1) * 977);
    const out = new Float32Array(length);
    let a = 0;
    let b = 0;
    let bass = 0;
    let k = 0;
    for (let i = 0; i < length; i++) {
      const s = i / rate;
      if (i % 32 === 0) {
        const t = Math.min(1, s / (o.tail * 0.6));
        k = 1 - Math.exp((-TAU * o.bright * (o.dark / o.bright) ** t) / rate);
      }
      const white = r() * 2 - 1;
      a += (white - a) * k;
      b += (a - b) * k;
      // Keep the lows out of the tail: they turn to mud under everything else.
      bass += (b - bass) * 0.012;
      out[i] =
        (b - bass) *
        Math.exp((-6.91 * s) / o.tail) *
        smooth(Math.min(1, s / o.bloom)) *
        Math.min(1, (length - i) / (rate * 0.4));
    }
    for (const [delay, level, pan] of o.walls ?? []) {
      const at = Math.floor(delay * rate);
      const gain = level * (side < 0 ? Math.min(1, 1 - pan) : Math.min(1, 1 + pan));
      let low = 0;
      // Each wall smears its echo over about 60 ms.
      for (let i = 0; i < rate * 0.18 && at + i < length; i++) {
        low += (r() * 2 - 1 - low) * 0.16;
        const s = i / rate;
        out[at + i]! += low * gain * Math.exp(-s * 26) * Math.min(1, s / 0.012) * 0.5;
      }
    }
    return out;
  };
  const pair: [Float32Array, Float32Array] = [channel(-1), channel(1)];
  // Unit energy: every place is as loud as every other, only shaped differently.
  let sum = 0;
  for (const c of pair) for (const v of c) sum += v * v;
  const scale = 1 / Math.sqrt(sum / 2);
  for (const c of pair) for (let i = 0; i < c.length; i++) c[i]! *= scale;
  return pair;
}
