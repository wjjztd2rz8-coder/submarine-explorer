/**
 * The score inside a dive: a few notes, then a long silence. Nothing repeats, because nothing is recorded:
 * each phrase is chosen from the scale the depth allows, moving by small steps from wherever the last one
 * ended. Deeper means lower, slower, fewer.
 */
import type { AudioEngine } from './AudioEngine.js';
import { NOTE } from './Cues.js';
import { Drone } from './Drone.js';
import type { Random } from './dsp.js';
import { playTone } from './voices.js';
import { clamp01, lerp } from '../util/math.js';

interface Band {
  toM: number;
  /** Semitones above D. */
  scale: readonly number[];
  /** Octave range above D2, in semitones. */
  range: [number, number];
  notes: [number, number];
  silenceS: [number, number];
}

const BANDS: readonly Band[] = [
  // Sunlit: open and major.
  { toM: 200, scale: [0, 2, 4, 7, 9], range: [12, 36], notes: [3, 5], silenceS: [16, 34] },
  // Twilight: the third goes dark, the sixth stays bright.
  { toM: 1000, scale: [0, 2, 3, 7, 9], range: [12, 33], notes: [2, 5], silenceS: [20, 42] },
  // Midnight.
  { toM: 4000, scale: [0, 3, 5, 7, 10], range: [7, 29], notes: [2, 4], silenceS: [26, 55] },
  // Abyss: only fourths, fifths and the note a half step above home.
  { toM: 6000, scale: [0, 1, 5, 7], range: [5, 24], notes: [1, 3], silenceS: [34, 70] },
  // Trench: single tones.
  { toM: Infinity, scale: [0, 7], range: [0, 19], notes: [1, 1], silenceS: [70, 150] },
];

export const bandAt = (depthM: number): Band => BANDS.find((b) => depthM < b.toM)!;

export interface PhraseNote {
  semitone: number;
  delayS: number;
}

/** The next phrase: a short walk through the scale, starting near where the last one stopped. */
export function phrase(depthM: number, from: number, random: Random): PhraseNote[] {
  const band = bandAt(depthM);
  const [low, high] = band.range;
  const ladder: number[] = [];
  for (let octave = 0; octave <= high; octave += 12)
    for (const step of band.scale)
      if (octave + step >= low && octave + step <= high) ladder.push(octave + step);
  let at = ladder.reduce(
    (best, s, i) => (Math.abs(s - from) < Math.abs(ladder[best]! - from) ? i : best),
    0,
  );
  const count = Math.round(lerp(band.notes[0], band.notes[1], random()));
  const out: PhraseNote[] = [];
  let delayS = 0;
  for (let i = 0; i < count; i++) {
    let step = random() < 0.62 ? -1 : 1;
    if (random() < 0.28) step *= 2;
    if (at + step < 0 || at + step >= ladder.length) step = -step;
    at = Math.min(ladder.length - 1, Math.max(0, at + step));
    out.push({ semitone: ladder[at]!, delayS });
    delayS += 1.1 + random() * 2.6 + depthM / 6000;
  }
  return out;
}

export class Score {
  private nextAt = Infinity;
  private last = 24;
  private unease: Drone | null = null;
  private calmSince = 0;

  constructor(
    private readonly engine: AudioEngine,
    private readonly random: Random = Math.random,
  ) {}

  /** Let `silence` seconds pass before the next phrase, whatever was planned. */
  rest(silence: number): void {
    this.nextAt = this.engine.now + silence;
  }

  /** `often` scales how much the site wants music at all. */
  update(depthM: number, tension: number, often: number): void {
    const now = this.engine.now;
    this.hold(tension, often, now);
    if (now < this.nextAt) return;
    const [low, high] = bandAt(depthM).silenceS;
    this.nextAt = now + lerp(low, high, this.random()) / Math.max(0.2, often);
    // A moment has its own sound; the score does not talk over it.
    if (tension > 0.15) return;
    this.speak(depthM);
  }

  private speak(depthM: number): void {
    const notes = phrase(depthM, this.last, this.random);
    const depth = clamp01(depthM / 6000);
    const bowed = this.random() < 0.4;
    notes.forEach(({ semitone, delayS }, i) => {
      const hz = NOTE.D2 * 2 ** (semitone / 12);
      const pan = (this.random() - 0.5) * 0.9;
      if (bowed)
        playTone(this.engine, {
          bus: 'music',
          hz,
          partials: [
            [1, 1],
            [2, 0.4],
            [3, 0.24],
            [4, 0.1],
          ],
          attack: 2.4 + this.random(),
          hold: 0.8,
          decay: 5.5,
          gain: lerp(0.07, 0.032, depth),
          pan,
          send: 0.8,
          delay: delayS * 1.8,
          lowpass: lerp(1700, 900, depth),
          vibrato: { hz: 3.7, cents: 5 },
        });
      else
        playTone(this.engine, {
          bus: 'music',
          hz,
          // Felt on a string: slightly stretched overtones, quickly gone.
          partials: [
            [1, 1],
            [2.002, 0.36],
            [3.008, 0.14],
            [4.02, 0.06],
          ],
          attack: 0.014,
          decay: lerp(3.4, 5.5, depth),
          gain: lerp(0.15, 0.07, depth) * (i ? 0.8 : 1),
          pan,
          send: 0.9,
          delay: delayS,
          lowpass: lerp(2600, 1300, depth),
        });
      this.last = semitone;
    });
  }

  /** Tension: two low notes a half step apart, and something thin and high that will not settle. */
  private hold(tension: number, often: number, now: number): void {
    if (tension > 0.01) this.calmSince = now;
    if (!this.unease) {
      if (tension <= 0.01) return;
      this.unease = new Drone(
        this.engine,
        [
          { hz: NOTE.D2, spread: 6, colour: [1, 0.6, 0.45, 0.35, 0.22, 0.14, 0.08] },
          { hz: 77.78, spread: 9, pan: 0.2, colour: [1, 0.5, 0.4, 0.3, 0.2, 0.1] },
          { hz: NOTE.A2 * 1.5, spread: 16, pan: -0.3 },
          { hz: NOTE.E6, spread: 22, pan: 0.5, colour: [1] },
          { hz: 1396.9, spread: 26, pan: -0.5, colour: [1] },
        ],
        { bus: 'music', lowpass: 500, send: 0.5 },
      );
    }
    const t = clamp01(tension);
    // It breathes faster as it tightens.
    const breath = 0.75 + 0.25 * Math.sin(now * (0.7 + 2.2 * t));
    this.unease.level.to(
      0.1 * t ** 1.2 * breath * Math.min(1, often + 0.3),
      tension > 0.01 ? 0.5 : 1.4,
    );
    this.unease.hz.to(260 + 2400 * t * t, 0.6);
    [1, t, 0.6 * t * t, 0.16 * t ** 3, 0.13 * t ** 4].forEach((v, i) =>
      this.unease!.voices[i]!.to(v, 0.5),
    );
    if (now - this.calmSince > 9) {
      this.unease.stop();
      this.unease = null;
    }
  }

  /** Release: the ground opens under the unease and there is a chord there after all. */
  awe(quiet: boolean): void {
    const chord = quiet
      ? [NOTE.D2, NOTE.A2, NOTE.D3]
      : [NOTE.D2, NOTE.A2, NOTE.D3, NOTE.A3, NOTE.E4, NOTE.Fs4, NOTE.Cs5];
    chord.forEach((hz, i) => {
      for (const side of [-1, 1] as const)
        playTone(this.engine, {
          bus: 'music',
          hz: hz * (1 + side * 0.0018),
          partials: [
            [1, 1],
            [2, 0.38],
            [3, 0.22],
            [4, 0.1],
          ],
          attack: 1.8 + i * 0.22,
          hold: 1.2,
          decay: 8,
          gain: (quiet ? 0.09 : 0.115) * 0.9 ** i,
          pan: side * (0.1 + i * 0.1),
          send: 0.6,
          delay: 0.35 + i * 0.24,
          lowpass: quiet ? 700 : 2200,
          vibrato: { hz: 4 + i * 0.17, cents: 4 },
        });
    });
    this.rest(30);
  }

  stop(): void {
    this.unease?.stop();
    this.unease = null;
  }
}
