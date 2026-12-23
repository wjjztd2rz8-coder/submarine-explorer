/** A held chord of soft voices behind one filter, each voice steered on its own. */
import type { AudioEngine, BusName } from './AudioEngine.js';
import { SOFT, Steered, waveOf } from './voices.js';

export interface DroneVoice {
  hz: number;
  /** Cents between the voice's two oscillators: the width of the sound. */
  spread?: number;
  pan?: number;
  /** Harmonic levels, first is the fundamental. */
  colour?: readonly number[];
}

export class Drone {
  readonly level: Steered;
  readonly hz: Steered;
  readonly voices: Steered[];
  readonly pitch: Steered[][];
  private readonly release: () => void;

  constructor(
    engine: AudioEngine,
    voices: readonly DroneVoice[],
    o: { bus: BusName; lowpass: number; send?: number },
  ) {
    const { ctx } = engine;
    const now = (): number => ctx.currentTime;
    const sum = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = o.lowpass;
    filter.Q.value = 0.4;
    const out = ctx.createGain();
    out.gain.value = 0;
    sum.connect(filter).connect(out).connect(engine.bus(o.bus));
    const nodes: AudioNode[] = [sum, filter, out];
    if (o.send) {
      const send = ctx.createGain();
      send.gain.value = o.send;
      out.connect(send).connect(engine.send(o.bus));
      nodes.push(send);
    }
    const sources: OscillatorNode[] = [];
    this.pitch = [];
    this.voices = voices.map((v) => {
      const wave = waveOf(engine.ctx, v.colour ?? SOFT);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pair: Steered[] = [];
      for (const side of [-1, 1] as const) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(wave);
        osc.frequency.value = v.hz;
        osc.detune.value = (side * (v.spread ?? 7)) / 2;
        const pan = ctx.createStereoPanner();
        pan.pan.value = Math.max(-1, Math.min(1, (v.pan ?? 0) + side * 0.35));
        osc.connect(pan).connect(gain);
        nodes.push(pan);
        sources.push(osc);
        pair.push(new Steered(osc.frequency, now));
      }
      this.pitch.push(pair);
      gain.connect(sum);
      nodes.push(gain);
      return new Steered(gain.gain, now);
    });
    this.level = new Steered(out.gain, now);
    this.hz = new Steered(filter.frequency, now);
    this.release = engine.manageSources(sources, nodes);
    for (const source of sources) source.start();
  }

  stop(): void {
    this.release();
  }
}
