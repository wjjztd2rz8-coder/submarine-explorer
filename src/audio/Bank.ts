/**
 * The library of computed sounds (dsp.ts), built a piece at a time while nothing is happening and shared by
 * every voice. Several takes of each, never the same one twice running, so nothing sounds like a sample.
 */
import { bubbles, groan, iceChirp, knock, noiseLoop, shrimp, slap, whaleClick } from './dsp.js';

/** Most of these have nothing above 10 kHz, so a lower rate halves their cost. */
const RATE = 24000;
type Take = (i: number) => Float32Array | [Float32Array, Float32Array];
interface Recipe {
  takes: number;
  rate?: number;
  make: Take;
}

const RECIPES = {
  white: { takes: 1, make: () => noiseLoop(RATE, 5.3, 0, 11) },
  brown: { takes: 1, make: () => noiseLoop(RATE, 9.7, 1, 12) },
  slap: { takes: 1, rate: 32000, make: () => slap(32000, 21) },
  /** The cloud of air the boat drags under with it. */
  plunge: {
    takes: 1,
    make: () =>
      bubbles(RATE, 8, 31, (t) => 130 * Math.exp(-t / 2.1) + 5 * Math.exp(-t / 5), [1.1, 16]),
  },
  /** A few bubbles getting away. */
  bubbles: {
    takes: 3,
    make: (i) => bubbles(RATE, 2.6, 41 + i, (t) => 22 * Math.exp(-t / 0.7), [1.6, 9]),
  },
  lapping: { takes: 1, make: () => bubbles(RATE, 9.1, 47, () => 5, [2.2, 11]) },
  /** Steel taking load: long and low. */
  groan: {
    takes: 5,
    make: (i) =>
      groan(16000, 61 + i * 7, {
        slip: [
          [31, 62, 38],
          [72, 46, 27],
          [27, 39, 52],
          [48, 71, 38],
          [22, 33, 24],
        ][i] as [number, number, number],
        seconds: 2.6 + i * 0.5,
        body: [96, 118, 74, 132, 62][i]!,
        ring: 0.32,
        modes: 11,
        grit: 0.09,
      }),
    rate: 16000,
  },
  /** Short, gritty: a seam or a frame. */
  creak: {
    takes: 4,
    rate: 16000,
    make: (i) =>
      groan(16000, 101 + i * 5, {
        slip: [
          [70, 130, 95],
          [150, 90, 60],
          [55, 105, 160],
          [110, 75, 120],
        ][i] as [number, number, number],
        seconds: 0.7 + i * 0.25,
        body: 210 + i * 45,
        ring: 0.16,
        grit: 0.75,
      }),
  },
  /** Oak under load: a dry body that hardly rings. */
  timber: {
    takes: 4,
    rate: 16000,
    make: (i) =>
      groan(16000, 131 + i * 5, {
        slip: [
          [38, 64, 90],
          [85, 60, 34],
          [46, 92, 58],
          [30, 48, 74],
        ][i] as [number, number, number],
        seconds: 1 + i * 0.35,
        body: 260 + i * 30,
        ring: 0.045,
        modes: 7,
        grit: 1,
      }),
  },
  ice: {
    takes: 4,
    rate: 16000,
    make: (i) =>
      groan(16000, 161 + i * 5, {
        slip: [
          [132, 84, 44],
          [64, 102, 50],
          [168, 120, 78],
          [58, 41, 33],
        ][i] as [number, number, number],
        seconds: 3.6 + i * 0.8,
        body: 150 + i * 22,
        ring: 0.12,
        modes: 8,
        grit: 0.07,
      }),
  },
  iceChirp: { takes: 3, make: (i) => iceChirp(RATE, 181 + i) },
  /** Hull plates ticking as they shrink. */
  tick: {
    takes: 5,
    make: (i) => knock(RATE, 201 + i, { body: 340 + i * 90, ring: 0.22, hard: 0.9, seconds: 0.6 }),
  },
  /** The same, from a heavier member. */
  thunk: {
    takes: 4,
    make: (i) =>
      knock(RATE, 221 + i, { body: 105 + i * 22, ring: 0.5, hard: 0.65, thump: 0.3, seconds: 1.4 }),
  },
  /** Relay and lamp housing. */
  relay: {
    takes: 2,
    make: (i) =>
      knock(RATE, 241 + i, {
        body: 620 - i * 140,
        ring: 0.05,
        hard: 0.8,
        thump: 0.12,
        seconds: 0.25,
      }),
  },
  rock: {
    takes: 5,
    make: (i) =>
      knock(RATE, 261 + i, {
        body: 170 + i * 60,
        ring: 0.05,
        modes: 7,
        hard: 0.5,
        thump: 0.5,
        seconds: 0.6,
      }),
  },
  shrimpNear: { takes: 1, rate: 32000, make: () => shrimp(32000, 5.9, 281, 26) },
  shrimpFar: { takes: 1, rate: 32000, make: () => shrimp(32000, 7.3, 283, 170) },
  whaleClick: { takes: 3, rate: 32000, make: (i) => whaleClick(32000, 301 + i) },
} satisfies Record<string, Recipe>;

export type SoundName = keyof typeof RECIPES;

export class Bank {
  private readonly built = new Map<string, AudioBuffer>();
  private readonly last = new Map<SoundName, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: BaseAudioContext) {}

  get(name: SoundName, random = Math.random): AudioBuffer {
    const { takes } = RECIPES[name];
    let take = Math.floor(random() * takes);
    if (takes > 1 && take === this.last.get(name)) take = (take + 1) % takes;
    this.last.set(name, take);
    return this.build(name, take);
  }

  private build(name: SoundName, take: number): AudioBuffer {
    const key = `${name}${take}`;
    const have = this.built.get(key);
    if (have) return have;
    const recipe: Recipe = RECIPES[name];
    const made = recipe.make(take);
    const channels = Array.isArray(made) ? made : [made];
    const buffer = this.ctx.createBuffer(channels.length, channels[0]!.length, recipe.rate ?? RATE);
    channels.forEach((data, i) => buffer.getChannelData(i).set(data));
    this.built.set(key, buffer);
    return buffer;
  }

  /** Build everything in small steps, a few milliseconds each, while the player is doing something else. */
  warm(): void {
    const todo = (Object.keys(RECIPES) as SoundName[]).flatMap((name) =>
      Array.from({ length: RECIPES[name].takes }, (_, take) => [name, take] as const),
    );
    const next = (): void => {
      const item = todo.shift();
      this.timer = null;
      if (!item) return;
      this.build(...item);
      this.timer = setTimeout(next, 30);
    };
    this.timer = setTimeout(next, 30);
  }

  /** Build now (offline rendering). */
  buildAll(): void {
    for (const name of Object.keys(RECIPES) as SoundName[])
      for (let take = 0; take < RECIPES[name].takes; take++) this.build(name, take);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.built.clear();
  }
}
