/** The few ways this game makes a voice: a recorded take, a tone, a looping layer. */
import type { AudioEngine, BusName } from './AudioEngine.js';

interface Placement {
  bus: BusName;
  gain: number;
  /** -1 left .. 1 right. */
  pan?: number;
  /** Share sent into the space around the boat, 0..1 of the dry level. */
  send?: number;
  /** Seconds from now. */
  delay?: number;
  lowpass?: number;
  highpass?: number;
}

export interface Tone extends Placement {
  hz: number;
  /** Glide: reach this frequency by `glideS`. */
  toHz?: number;
  glideS?: number;
  /** Harmonics as [multiple, level]; each doubles the die-away speed of the one below it a little. */
  partials?: ReadonlyArray<readonly [number, number]>;
  attack: number;
  /** Held at full level this long before dying away. */
  hold?: number;
  /** Time to fall 60 dB. */
  decay: number;
  vibrato?: { hz: number; cents: number };
}

function place(engine: AudioEngine, p: Placement, input: AudioNode, nodes: AudioNode[]): void {
  const { ctx } = engine;
  let tail = input;
  const add = <T extends AudioNode>(node: T): T => {
    tail.connect(node);
    nodes.push(node);
    tail = node;
    return node;
  };
  for (const [type, hz] of [
    ['lowpass', p.lowpass],
    ['highpass', p.highpass],
  ] as const) {
    if (!hz) continue;
    const filter = add(ctx.createBiquadFilter());
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = 0.6;
  }
  if (p.pan) add(ctx.createStereoPanner()).pan.value = Math.max(-1, Math.min(1, p.pan));
  tail.connect(engine.bus(p.bus));
  if (p.send) {
    const send = ctx.createGain();
    send.gain.value = p.send;
    tail.connect(send).connect(engine.send(p.bus));
    nodes.push(send);
  }
}

/** Play one take from the bank. */
export function playTake(
  engine: AudioEngine,
  buffer: AudioBuffer,
  p: Placement & {
    rate?: number;
    seconds?: number;
    attack?: number;
    release?: number;
    onEnded?: () => void;
  },
): () => void {
  const { ctx } = engine;
  const at = ctx.currentTime + (p.delay ?? 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = p.rate ?? 1;
  const gain = ctx.createGain();
  gain.gain.value = p.gain;
  if (p.attack) {
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(p.gain, at + p.attack);
  }
  source.connect(gain);
  const nodes: AudioNode[] = [gain];
  place(engine, p, gain, nodes);
  const stop = engine.manageSources([source], nodes, p.onEnded);
  source.start(at);
  if (p.seconds) {
    source.loop = true;
    const release = p.release ?? 0.2;
    gain.gain.setTargetAtTime(0, at + p.seconds, release);
    source.stop(at + p.seconds + release * 7);
  }
  return stop;
}

/** A struck or bowed tone. */
export function playTone(engine: AudioEngine, t: Tone): void {
  const { ctx } = engine;
  const at = ctx.currentTime + (t.delay ?? 0);
  const out = ctx.createGain();
  out.gain.value = t.gain;
  const nodes: AudioNode[] = [out];
  const sources: OscillatorNode[] = [];
  let vibrato: GainNode | null = null;
  const hold = at + t.attack + (t.hold ?? 0);
  if (t.vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = t.vibrato.hz;
    vibrato = ctx.createGain();
    vibrato.gain.value = t.vibrato.cents;
    lfo.connect(vibrato);
    nodes.push(vibrato);
    sources.push(lfo);
  }
  for (const [multiple, level] of t.partials ?? [[1, 1]]) {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(t.hz * multiple, at);
    if (t.toHz)
      osc.frequency.exponentialRampToValueAtTime(t.toHz * multiple, at + (t.glideS ?? 0.1));
    vibrato?.connect(osc.detune);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    // A raised start: linear in level reads as soft, and never clicks.
    env.gain.linearRampToValueAtTime(level, at + t.attack);
    env.gain.setValueAtTime(level, hold);
    const decay = t.decay / (1 + 0.45 * Math.max(0, multiple - 1));
    env.gain.setTargetAtTime(0, hold, decay / 6.9);
    osc.connect(env).connect(out);
    nodes.push(env);
    sources.push(osc);
  }
  place(engine, t, out, nodes);
  engine.manageSources(sources, nodes);
  for (const source of sources) {
    source.start(at);
    source.stop(hold + t.decay * 1.1 + 0.05);
  }
}

/** Skips updates too small to hear, so steering dozens of parameters costs next to nothing. */
export class Steered {
  private target: number;
  constructor(
    private readonly param: AudioParam,
    private readonly now: () => number,
  ) {
    this.target = param.value;
  }
  to(value: number, timeConstantS: number): void {
    if (Math.abs(value - this.target) <= Math.abs(this.target) * 0.01 + 1e-6) return;
    this.target = value;
    this.param.setTargetAtTime(value, this.now(), timeConstantS);
  }
}

/** A looping bed through one filter, steered smoothly. */
export class Layer {
  readonly gain: Steered;
  readonly hz: Steered;
  readonly pan: Steered;
  readonly rate: Steered;
  private readonly release: () => void;

  constructor(
    engine: AudioEngine,
    buffer: AudioBuffer,
    o: {
      bus: BusName;
      type: BiquadFilterType;
      hz: number;
      q?: number;
      send?: number;
      rate?: number;
    },
  ) {
    const { ctx } = engine;
    const now = (): number => ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = o.rate ?? 1;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type;
    filter.frequency.value = o.hz;
    filter.Q.value = o.q ?? 0.6;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    source.connect(filter).connect(gain).connect(pan).connect(engine.bus(o.bus));
    const nodes: AudioNode[] = [filter, gain, pan];
    if (o.send) {
      const send = ctx.createGain();
      send.gain.value = o.send;
      pan.connect(send).connect(engine.send(o.bus));
      nodes.push(send);
    }
    this.gain = new Steered(gain.gain, now);
    this.hz = new Steered(filter.frequency, now);
    this.pan = new Steered(pan.pan, now);
    this.rate = new Steered(source.playbackRate, now);
    this.release = engine.manageSources([source], nodes);
    // Layers sharing one buffer start in different places, so they never line up.
    source.start(0, Math.random() * buffer.duration);
  }
  stop(): void {
    this.release();
  }
}
