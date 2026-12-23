/**
 * The library of computed sounds, shared by every voice. A worker builds it in the background; anything
 * wanted before it is ready is built on the spot. Several takes of each, never the same one twice running,
 * so nothing sounds like a sample.
 */
import type { Done, Job } from './bank.worker.js';
import { impulse } from './dsp.js';
import { make, rateOf, RECIPES, type SoundName } from './recipes.js';
import { SPACES } from './sites.js';

export type { SoundName };
export type SpaceName = keyof typeof SPACES;

const NAMES = Object.keys(RECIPES) as SoundName[];

export class Bank {
  private readonly built = new Map<string, AudioBuffer>();
  private readonly last = new Map<SoundName, number>();
  private worker: Worker | null = null;
  private waiting: { space: SpaceName; ready: (buffer: AudioBuffer) => void } | null = null;

  constructor(private readonly ctx: BaseAudioContext) {}

  get(name: SoundName): AudioBuffer {
    const { takes } = RECIPES[name];
    let take = Math.floor(Math.random() * takes);
    if (takes > 1 && take === this.last.get(name)) take = (take + 1) % takes;
    this.last.set(name, take);
    return this.build(name, take);
  }

  private build(name: SoundName, take: number): AudioBuffer {
    return this.built.get(`${name}${take}`) ?? this.keep(name, take, make(name, take));
  }

  private keep(name: SoundName, take: number, channels: Float32Array<ArrayBuffer>[]): AudioBuffer {
    const buffer = this.toBuffer(channels, rateOf(name));
    this.built.set(`${name}${take}`, buffer);
    return buffer;
  }

  private toBuffer(channels: Float32Array<ArrayBuffer>[], rate: number): AudioBuffer {
    const buffer = this.ctx.createBuffer(channels.length, channels[0]!.length, rate);
    channels.forEach((data, i) => buffer.getChannelData(i).set(data));
    return buffer;
  }

  /** Start building everything in the background. */
  warm(): void {
    if (typeof Worker === 'undefined' || this.worker) return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./bank.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return; // Blocked by the page's host: sounds are then built as they are needed.
    }
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<Done>) => {
      if (data.kind === 'sound') {
        if (!this.built.has(`${data.name}${data.take}`))
          this.keep(data.name, data.take, data.channels);
      } else if (this.waiting?.space === data.space) {
        const { ready } = this.waiting;
        this.waiting = null;
        ready(this.toBuffer(data.channels, data.rate));
      }
    };
    worker.onerror = () => {
      worker.terminate();
      this.worker = null;
      const { waiting } = this;
      this.waiting = null;
      if (waiting) this.space(waiting.space, waiting.ready);
    };
    for (const name of NAMES)
      for (let take = 0; take < RECIPES[name].takes; take++)
        this.post({ kind: 'sound', name, take });
  }

  private post(job: Job): void {
    this.worker!.postMessage(job);
  }

  /** The impulse response of a place, when it is ready. Only the latest request is answered. */
  space(space: SpaceName, ready: (buffer: AudioBuffer) => void): void {
    const rate = this.ctx.sampleRate;
    if (this.worker) {
      this.waiting = { space, ready };
      this.post({ kind: 'space', space, rate });
    } else
      ready(this.toBuffer(impulse(rate, 7, SPACES[space]) as Float32Array<ArrayBuffer>[], rate));
  }

  /** Build now (offline rendering). */
  buildAll(): void {
    for (const name of NAMES)
      for (let take = 0; take < RECIPES[name].takes; take++) this.build(name, take);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.waiting = null;
    this.built.clear();
  }
}
