/**
 * The way down. One chord hangs over the whole ocean and loses a voice at a time as you sink, until a single
 * low tone is left; under it the surface closes, the water rushes, and the hull takes the weight.
 *
 * The Line (home) plays the same chord against depth, so scrolling is already a small fall.
 */
import type { AudioEngine } from './AudioEngine.js';
import type { Bank } from './Bank.js';
import { NOTE, playStress } from './Cues.js';
import { Drone, type DroneVoice } from './Drone.js';
import { Layer, playTake, playTone } from './voices.js';
import { clamp01, lerp, smoothstep } from '../util/math.js';

const DEEPEST_M = 10935;

/** Each voice, and the share of the way down where it enters, and where it has gone. */
const CHORD: ReadonlyArray<
  DroneVoice & { gain: number; in?: [number, number]; out: [number, number] }
> = [
  { hz: NOTE.Fs5, pan: 0.5, gain: 0.1, out: [0.02, 0.16], colour: [1, 0.15] },
  { hz: NOTE.E5, pan: -0.5, gain: 0.13, out: [0.06, 0.24], colour: [1, 0.2] },
  { hz: NOTE.A4, pan: 0.3, gain: 0.26, out: [0.12, 0.34] },
  { hz: NOTE.Fs4, pan: -0.3, gain: 0.32, out: [0.2, 0.42] },
  { hz: NOTE.D4, pan: 0.15, gain: 0.34, out: [0.3, 0.54] },
  // The warmth goes: F sharp has left, and an F natural passes underneath like a shadow.
  { hz: 174.61, pan: -0.2, gain: 0.22, in: [0.34, 0.48], out: [0.52, 0.68] },
  { hz: NOTE.A3, pan: 0, gain: 0.4, out: [0.42, 0.66] },
  { hz: NOTE.D3, pan: 0.1, gain: 0.5, out: [0.58, 0.8] },
  { hz: NOTE.A2, pan: -0.1, gain: 0.55, out: [0.66, 0.88] },
  // The last one. Rich in harmonics, so that a phone can still say it.
  {
    hz: NOTE.D2,
    spread: 3,
    gain: 0.75,
    in: [0.05, 0.5],
    out: [0.955, 1],
    colour: [1, 0.55, 0.42, 0.34, 0.26, 0.18, 0.12, 0.08, 0.05],
  },
];

/** Level of every voice at a share `p` of the way down. */
export const chordAt = (p: number): number[] =>
  CHORD.map(
    (v) =>
      v.gain *
      (v.in ? smoothstep(v.in[0], v.in[1], p) : 1) *
      (1 - smoothstep(v.out[0], v.out[1], p)),
  );

/** Share of the way down on the Line: the top of the ocean gets most of the change, as it does for light. */
export const lineShare = (depthM: number): number =>
  clamp01(Math.max(0, depthM) / DEEPEST_M) ** 0.42 * 0.94;

export class Descent {
  private readonly chord: Drone;
  private readonly swells: Array<{ layer: Layer; period: number; phase: number }>;
  private readonly foam: Layer;
  private readonly lapping: Layer;
  private readonly rush: Layer;
  private readonly deepRush: Layer;
  private depth = 0;
  private speed = 0;
  private share = 0;
  private toDepth = 0;
  private falling = false;
  private nextStress = Infinity;
  private settled = false;
  /** Set once the fall is over: everything fades, then the voices are released. */
  private endedAt = Infinity;

  constructor(
    private readonly engine: AudioEngine,
    private readonly bank: Bank,
  ) {
    this.chord = new Drone(engine, CHORD, { bus: 'music', lowpass: 2200, send: 0.5 });
    this.swells = [
      { period: 7.3, phase: 0, pan: -0.55, rate: 1 },
      { period: 9.1, phase: 2.6, pan: 0.55, rate: 1.13 },
      { period: 12.7, phase: 4.4, pan: 0, rate: 0.82 },
    ].map(({ period, phase, pan, rate }) => {
      const layer = new Layer(engine, bank.get('brown'), {
        bus: 'outside',
        type: 'bandpass',
        hz: 420,
        q: 0.35,
        rate,
      });
      layer.pan.to(pan, 0.01);
      return { layer, period, phase };
    });
    this.foam = new Layer(engine, bank.get('white'), {
      bus: 'outside',
      type: 'bandpass',
      hz: 2400,
      q: 0.35,
    });
    this.lapping = new Layer(engine, bank.get('lapping'), {
      bus: 'outside',
      type: 'lowpass',
      hz: 3200,
      send: 0.1,
    });
    this.rush = new Layer(engine, bank.get('white'), {
      bus: 'outside',
      type: 'bandpass',
      hz: 420,
      q: 0.5,
    });
    this.deepRush = new Layer(engine, bank.get('brown'), {
      bus: 'outside',
      type: 'bandpass',
      hz: 130,
      q: 0.4,
    });
  }

  /** Home: `depthM` is where the scroll is; speed comes from how fast it moves. */
  setLine(depthM: number, speed01: number): void {
    this.falling = false;
    this.endedAt = Infinity;
    this.depth = Math.max(0, depthM);
    this.speed = speed01;
    this.share = lineShare(depthM);
  }

  startFall(toDepthM: number, late = false): void {
    const { engine, bank } = this;
    this.falling = true;
    this.settled = false;
    this.endedAt = Infinity;
    this.toDepth = Math.max(1, toDepthM);
    this.depth = 0;
    this.speed = 0;
    this.share = 0;
    this.nextStress = engine.now + 6;
    if (late) return;
    playTake(engine, bank.get('slap'), { bus: 'outside', gain: 1.25, send: 0.2 });
    playTake(engine, bank.get('thunk'), { bus: 'sub', gain: 0.45, rate: 0.7, delay: 0.02 });
    playTake(engine, bank.get('plunge'), { bus: 'outside', gain: 0.7, delay: 0.14, send: 0.12 });
  }

  setFall(depthM: number, speed01: number): void {
    this.depth = Math.max(0, depthM);
    this.speed = clamp01(speed01);
    this.share = Math.max(this.share, clamp01(this.depth / this.toDepth));
  }

  /** Down. The rush stops, one breath of the boat settling, and then nothing. */
  arrive(): void {
    if (!this.falling) return;
    this.falling = false;
    this.endedAt = this.engine.now;
    this.speed = 0;
    this.share = 1;
    playTake(this.engine, this.bank.get('thunk'), {
      bus: 'sub',
      gain: 0.24,
      rate: 0.62,
      send: 0.5,
    });
    // What is left of the tone, dying in the space of the place itself.
    playTone(this.engine, {
      bus: 'music',
      hz: NOTE.D2,
      partials: [
        [1, 1],
        [2, 0.5],
        [3, 0.3],
        [5, 0.14],
      ],
      attack: 0.9,
      decay: 7,
      gain: 0.1,
      send: 0.7,
      lowpass: 700,
    });
  }

  /** Leave without an arrival (a site opened directly from home). */
  end(): void {
    if (this.endedAt === Infinity) this.endedAt = this.engine.now;
    this.falling = false;
    this.speed = 0;
  }

  /** False once it has faded out and can be released. */
  update(): boolean {
    const { engine } = this;
    const now = engine.now;
    const over = now >= this.endedAt;
    const open = over ? 0 : 1;
    const { depth, share, speed } = this;
    const slew = over ? 1.1 : this.falling ? 0.5 : 0.7;

    chordAt(share).forEach((level, i) => {
      const breath = 0.86 + 0.14 * Math.sin(now / (3.1 + i * 0.73) + i * 2.1);
      this.chord.voices[i]!.to(level * breath, slew);
    });
    // On the home screen it is a held note under the swell, not a tune over it.
    this.chord.level.to((this.falling || over ? 0.075 : 0.036) * open, over ? 1.6 : 1.2);
    this.chord.hz.to(lerp(2400, 640, clamp01(share * 1.25)), 0.8);

    // The surface. Air goes first, within a boat's length; the weight of the swell is felt far below.
    const air = Math.exp(-depth / 5);
    const under = Math.exp(-depth / 70);
    for (const { layer, period, phase } of this.swells) {
      // Two sines out of step: waves come in sets, never evenly.
      const wave =
        0.5 +
        0.32 * Math.sin((now * 6.283) / period + phase) +
        0.18 * Math.sin((now * 6.283) / (period * 0.39) + phase * 3);
      layer.gain.to(open * under * (0.07 + 0.3 * wave * wave), 0.35);
      layer.hz.to(130 + 190 * under + 620 * air * (0.4 + wave * 0.6), 0.35);
    }
    const set = 0.5 + 0.5 * Math.sin(now * 0.73) * Math.sin(now * 0.31 + 1);
    this.foam.gain.to(open * air * (0.012 + 0.05 * set * set), 0.4);
    this.lapping.gain.to(open * 0.16 * Math.exp(-depth / 14), 0.4);

    const fast = speed ** 1.3;
    // The rush loses its edge with depth and lets go before the bottom.
    const late = this.falling ? 1 - 0.75 * smoothstep(0.8, 1, share) : 1;
    this.rush.gain.to(open * 0.1 * fast * late * (1 - 0.45 * share), over ? 0.7 : 0.35);
    this.rush.hz.to(lerp(720, 330, share) * (0.7 + 0.5 * speed), 0.35);
    this.deepRush.gain.to(open * 0.22 * fast * late, over ? 0.8 : 0.45);

    if (this.falling && now >= this.nextStress) this.stress(now);
    return !over || now < this.endedAt + 8;
  }

  /** Ticks near the top, whole frames by the bottom; then the hull has said all it has to say. */
  private stress(now: number): void {
    const load = clamp01(this.depth / 5000) ** 0.6;
    const { share } = this;
    if (share > 0.93) {
      this.nextStress = Infinity;
      return;
    }
    if (!this.settled && share > 0.78 && this.toDepth > 1000) {
      // Once, late: the deepest sound of the fall.
      this.settled = true;
      playTake(this.engine, this.bank.get('groan'), {
        bus: 'sub',
        gain: 0.6,
        rate: 0.62,
        send: 0.55,
      });
      playTake(this.engine, this.bank.get('thunk'), {
        bus: 'sub',
        gain: 0.5,
        rate: 0.55,
        delay: 2.1,
        send: 0.6,
      });
      this.nextStress = now + 4.5;
      return;
    }
    playStress(this.engine, this.bank, 0.06 + 0.8 * load * smoothstep(0, 0.75, share));
    this.nextStress = now + lerp(3.4, 1.5, load) * (0.5 + Math.random());
  }

  stop(): void {
    this.chord.stop();
    for (const { layer } of this.swells) layer.stop();
    for (const layer of [this.foam, this.lapping, this.rush, this.deepRush]) layer.stop();
  }
}
