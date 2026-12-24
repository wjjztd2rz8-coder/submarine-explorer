/**
 * The WebAudio graph and the mix.
 *
 *   outside (the water) -> duck -> depth low-pass --+
 *   sub (hull, thrusters) -> duck ------------------+-> effects volume -+
 *   sonar, ui --------------------------------------+                   |
 *   music -> duck -> music volume --------------------------------------+-> mix
 *   voice sends -> effects / music send -> space (convolution) ---------+
 *   mix -> rumble filter -> glue compressor -> limiter -> ceiling -> master -> out
 *
 * The master volume sits after the limiter, so turning the game down never changes its balance.
 * The graph is built on any BaseAudioContext: the loudness report renders it offline.
 */

import type { AudioConfig } from '../core/Config.js';

export type BusName = 'outside' | 'sub' | 'ui' | 'sonar' | 'music';
type DuckedBus = 'outside' | 'sub' | 'music';

const SPACE_PIECES = 3;

export class AudioEngine {
  readonly ctx: AudioContext;
  /** User master volume and mute. */
  readonly master: GainNode;
  /** User effects volume. */
  readonly effects: GainNode;
  /** User music volume. */
  readonly music: GainNode;
  private readonly effectsSend: GainNode;
  private readonly musicSend: GainNode;
  private readonly depthFilter: BiquadFilterNode;
  private readonly buses: Record<BusName, GainNode>;
  private readonly ducks: Record<DuckedBus, GainNode>;
  private readonly mix: GainNode;
  private readonly nodes: AudioNode[];
  private space: { input: GainNode; gain: GainNode; nodes: AudioNode[] } | null = null;
  private readonly releases = new Set<() => void>();
  private disposed = false;

  constructor(config: AudioConfig, context?: BaseAudioContext) {
    // Safari still exposes webkitAudioContext only in some versions.
    const Ctor: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    // Only the lifecycle calls need a live context; the offline report never makes them.
    const ctx = (this.ctx = (context as AudioContext | undefined) ?? new Ctor());
    const gain = (value = 1): GainNode => {
      const node = ctx.createGain();
      node.gain.value = value;
      return node;
    };

    this.mix = gain(config.mixGain);
    this.master = gain(config.masterVolume);
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass';
    rumble.frequency.value = 28;
    rumble.Q.value = 0.7;
    const glue = this.compressor(config.glue);
    const limiter = this.compressor(config.limiter);
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = ceilingCurve(config.outputCeiling);
    const trim = gain(config.limiterTrim);
    this.mix.connect(rumble).connect(glue).connect(limiter).connect(trim).connect(ceiling);
    ceiling.connect(this.master).connect(ctx.destination);

    this.effects = gain(config.sfxVolume);
    this.music = gain(config.musicVolume);
    this.effects.connect(this.mix);
    this.music.connect(this.mix);
    this.effectsSend = gain(config.sfxVolume);
    this.musicSend = gain(config.musicVolume);

    this.depthFilter = ctx.createBiquadFilter();
    this.depthFilter.type = 'lowpass';
    this.depthFilter.frequency.value = 16000;
    this.depthFilter.Q.value = 0.5;
    this.depthFilter.connect(this.effects);

    this.buses = { outside: gain(), sub: gain(), ui: gain(), sonar: gain(), music: gain() };
    this.ducks = { outside: gain(), sub: gain(), music: gain() };
    this.buses.outside.connect(this.ducks.outside).connect(this.depthFilter);
    this.buses.sub.connect(this.ducks.sub).connect(this.effects);
    this.buses.music.connect(this.ducks.music).connect(this.music);
    this.buses.sonar.connect(this.effects);
    this.buses.ui.connect(this.effects);
    this.nodes = [
      ...Object.values(this.buses),
      ...Object.values(this.ducks),
      this.effectsSend,
      this.musicSend,
      this.depthFilter,
      this.effects,
      this.music,
      this.mix,
      rumble,
      glue,
      limiter,
      trim,
      ceiling,
      this.master,
    ];
  }

  private compressor(c: AudioConfig['glue']): DynamicsCompressorNode {
    const node = this.ctx.createDynamicsCompressor();
    node.threshold.value = c.thresholdDb;
    node.knee.value = c.kneeDb;
    node.ratio.value = c.ratio;
    node.attack.value = c.attackS;
    node.release.value = c.releaseS;
    return node;
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  bus(name: BusName): GainNode {
    return this.buses[name];
  }

  /** Where a voice on this bus sends its reverb, so each volume slider also governs its own tail. */
  send(name: BusName): GainNode {
    return name === 'music' ? this.musicSend : this.effectsSend;
  }

  /** Apply saved volumes; `instant` before anything sounds, smoothed afterwards. */
  setVolumes(v: { effects: number; music: number }, instant = false): void {
    const set = (param: AudioParam, value: number): void => {
      if (instant) param.value = value;
      else param.setTargetAtTime(value, this.now, 0.03);
    };
    set(this.effects.gain, v.effects);
    set(this.effectsSend.gain, v.effects);
    set(this.music.gain, v.music);
    set(this.musicSend.gain, v.music);
  }

  /** Lower a bus while something more important speaks, then let it return. `sinkS`: time to get most of the way down. */
  duck(name: DuckedBus, to: number, holdS: number, returnS: number, sinkS = 0.35): void {
    const param = this.ducks[name].gain;
    const now = this.now;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(to, now, sinkS / 3);
    param.setTargetAtTime(1, now + holdS, returnS / 3);
  }

  /** Water takes the top off distant sound. Mild: phone speakers have nothing else to play. */
  setDepth(depthM: number): void {
    const t = Math.min(1, Math.log1p(Math.max(0, depthM) / 40) / Math.log1p(4000 / 40));
    this.depthFilter.frequency.setTargetAtTime(16000 * (3200 / 16000) ** t, this.now, 0.4);
  }

  /** Move to a different place: the new tail fades in as the old one is let go. */
  setSpace(buffer: AudioBuffer): void {
    if (this.disposed) return;
    const { ctx } = this;
    const input = ctx.createGain();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, this.now, 0.1);
    gain.connect(this.mix);
    this.effectsSend.connect(input);
    this.musicSend.connect(input);
    const old = this.space;
    const space = (this.space = { input, gain, nodes: [input, gain] as AudioNode[] });
    // Handing a convolver five seconds of response holds the page up for some 30 ms. Thirds of it, each
    // delayed to its own place, add up to the same sound; the later ones join while the tail fades in.
    const length = Math.ceil(buffer.length / SPACE_PIECES);
    const add = (piece: number): void => {
      if (this.disposed || this.space !== space) return;
      const from = piece * length;
      const part = ctx.createBuffer(
        buffer.numberOfChannels,
        Math.min(length, buffer.length - from),
        buffer.sampleRate,
      );
      for (let c = 0; c < buffer.numberOfChannels; c++)
        part.getChannelData(c).set(buffer.getChannelData(c).subarray(from, from + part.length));
      const convolver = ctx.createConvolver();
      convolver.normalize = false;
      convolver.buffer = part;
      const delay = ctx.createDelay(10);
      delay.delayTime.value = from / buffer.sampleRate;
      input.connect(delay).connect(convolver).connect(gain);
      space.nodes.push(delay, convolver);
      if (piece + 1 >= SPACE_PIECES) return;
      // An offline render has no frames to spare, and no time to wait.
      if (typeof ctx.close === 'function') setTimeout(() => add(piece + 1), 60);
      else add(piece + 1);
    };
    add(0);
    if (!old) return;
    this.effectsSend.disconnect(old.input);
    this.musicSend.disconnect(old.input);
    old.gain.gain.setTargetAtTime(0, this.now, 0.6);
    // A silent source marks the moment the old tail can go; the audio clock also stops on pause.
    const marker = ctx.createConstantSource();
    marker.offset.value = 0;
    marker.connect(ctx.destination);
    this.manageSources([marker], old.nodes);
    marker.start();
    marker.stop(this.now + 4);
  }

  /** Must be called from inside a user gesture (autoplay policy). */
  unlock(): Promise<void> {
    if (this.disposed || this.ctx.state === 'running') return Promise.resolve();
    const resumed = this.ctx.resume();
    // iOS also needs a source started synchronously in the gesture.
    const source = this.ctx.createBufferSource();
    source.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    source.connect(this.master);
    const release = this.manageSources([source], []);
    source.start();
    return resumed.catch(() => release());
  }

  /** Release a complete voice when its last source ends, or at teardown even while suspended. */
  manageSources(
    sources: AudioScheduledSourceNode[],
    nodes: AudioNode[],
    onEnded?: () => void,
  ): () => void {
    const pending = new Set(sources);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.releases.delete(release);
      for (const source of sources) {
        source.onended = null;
        if (pending.has(source)) {
          try {
            source.stop();
          } catch {
            /* It may already have ended before its event is delivered. */
          }
        }
        source.disconnect();
      }
      for (const node of nodes) node.disconnect();
    };
    for (const source of sources)
      source.onended = () => {
        pending.delete(source);
        if (pending.size) return;
        release();
        onEnded?.();
      };
    this.releases.add(release);
    return release;
  }

  /** Voices alive now; ornamental sounds stand aside when the mix is already busy. */
  get voices(): number {
    return this.releases.size;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const release of [...this.releases]) release();
    if (this.space) for (const node of this.space.nodes) node.disconnect();
    for (const node of this.nodes) node.disconnect();
    if (typeof this.ctx.close === 'function') void this.ctx.close().catch(() => {});
  }
}

/** Straight to 80% of the ceiling, then rounded into it: a rare overshoot bends instead of cracking. */
export function ceilingCurve(ceiling: number): Float32Array<ArrayBuffer> {
  const knee = ceiling * 0.8;
  return Float32Array.from({ length: 4097 }, (_, i) => {
    const x = i / 2048 - 1;
    const over = Math.abs(x) - knee;
    if (over <= 0) return x;
    return Math.sign(x) * (knee + (ceiling - knee) * Math.tanh(over / (ceiling - knee)));
  });
}
