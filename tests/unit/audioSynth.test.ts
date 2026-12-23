import { describe, expect, it } from 'vitest';
import { ceilingCurve } from '../../src/audio/AudioEngine.js';
import { chordAt, lineShare } from '../../src/audio/Descent.js';
import {
  bubbles,
  groan,
  iceChirp,
  impulse,
  knock,
  noiseLoop,
  seeded,
  shrimp,
  slap,
  whaleClick,
} from '../../src/audio/dsp.js';
import { bearing, echoDelay } from '../../src/audio/Ping.js';
import { phrase, bandAt } from '../../src/audio/Score.js';
import { SPACES } from '../../src/audio/sites.js';
import { castSonarRay } from '../../src/audio/Sonar.js';

const RATE = 16000;
const peak = (x: Float32Array): number => x.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const energy = (x: Float32Array): number => x.reduce((sum, v) => sum + v * v, 0);

describe('computed sounds', () => {
  const made: Record<string, Float32Array[]> = {
    bubbles: bubbles(RATE, 1, 1, () => 40),
    slap: slap(RATE, 1),
    shrimp: shrimp(RATE, 1, 1, 60),
    groan: [groan(RATE, 1, { slip: [30, 60, 40], seconds: 1.5, body: 90, ring: 0.3 })],
    knock: [knock(RATE, 1, { body: 110, ring: 0.4, thump: 0.4, seconds: 0.8 })],
    whaleClick: [whaleClick(RATE, 1)],
    iceChirp: [iceChirp(RATE, 1)],
  };
  it.each(Object.keys(made))(
    '%s is finite, loud enough, unclipped, and starts and ends at zero',
    (name) => {
      for (const x of made[name]!) {
        expect(x.every(Number.isFinite)).toBe(true);
        expect(peak(x)).toBeGreaterThan(0.5);
        expect(peak(x)).toBeLessThanOrEqual(0.901);
        expect(Math.abs(x[0]!)).toBeLessThan(1e-6);
        expect(Math.abs(x.at(-1)!)).toBeLessThan(1e-6);
      }
    },
  );
  it('noise loops join end to start without a step', () => {
    for (const tilt of [0, 1] as const) {
      const x = noiseLoop(RATE, 1, tilt, 3);
      let largest = 0;
      for (let i = 1; i < x.length; i++) largest = Math.max(largest, Math.abs(x[i]! - x[i - 1]!));
      expect(Math.abs(x[0]! - x.at(-1)!)).toBeLessThanOrEqual(largest);
    }
  });
  it('every place rings equally loudly and dies away', () => {
    for (const space of Object.values(SPACES)) {
      const [l, r] = impulse(8000, 1, space);
      expect((energy(l) + energy(r)) / 2).toBeCloseTo(1, 3);
      const tenth = Math.floor(l.length / 10);
      expect(energy(l.slice(-tenth))).toBeLessThan(energy(l.slice(0, tenth)) * 0.01);
    }
  });
  it('the ceiling leaves normal levels alone and never passes its limit', () => {
    const curve = ceilingCurve(0.95);
    expect(curve[2048 + 1024]).toBeCloseTo(0.5, 5);
    expect(peak(curve)).toBeLessThanOrEqual(0.95);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
  });
});

describe('the way down', () => {
  it('starts warm, loses voices from the top, and ends on one low tone, then none', () => {
    const sounding = (p: number): number => chordAt(p).filter((v) => v > 0.02).length;
    expect(sounding(0.05)).toBeGreaterThan(6);
    expect(sounding(0.5)).toBeLessThan(sounding(0.05));
    expect(sounding(0.92)).toBe(1);
    expect(chordAt(0.92).findIndex((v) => v > 0.02)).toBe(chordAt(0).length - 1);
    expect(sounding(1)).toBe(0);
  });
  it('the Line keeps its last tone at the very bottom', () => {
    expect(lineShare(0)).toBe(0);
    expect(Math.max(...chordAt(lineShare(10935)))).toBeGreaterThan(0.3);
  });
});

describe('the score', () => {
  it('stays in its scale and range, thins with depth, and does not repeat itself', () => {
    const random = seeded(5);
    const counts: number[] = [];
    for (const depth of [50, 600, 3000, 5000, 9000]) {
      const band = bandAt(depth);
      const seen = new Set<string>();
      let notes = 0;
      let last = 20;
      for (let i = 0; i < 40; i++) {
        const next = phrase(depth, last, random);
        for (const { semitone } of next) {
          expect(band.scale).toContain(semitone % 12);
          expect(semitone).toBeGreaterThanOrEqual(band.range[0]);
          expect(semitone).toBeLessThanOrEqual(band.range[1]);
        }
        last = next.at(-1)!.semitone;
        notes += next.length;
        seen.add(JSON.stringify(next));
      }
      // Below that a phrase may be one note, and then it is the silence that varies.
      if (depth < 4000) expect(seen.size).toBeGreaterThan(35);
      counts.push(notes);
    }
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });
});

describe('echoes', () => {
  it('take longer from further away, up to a limit', () => {
    expect(echoDelay(0)).toBe(0);
    expect(echoDelay(300)).toBeCloseTo(2 * echoDelay(150));
    expect(echoDelay(1e6)).toBe(4);
  });
  it('come from the side the object is on, whichever way the boat faces', () => {
    const here = { x: 10, y: 0, z: 10 };
    const north = { x: 0, y: 0, z: -1 };
    const east = { x: 1, y: 0, z: 0 };
    const object = { x: 60, y: -20, z: 10 };
    expect(bearing(here, north, object).pan).toBeCloseTo(0.85);
    expect(bearing(here, east, object).pan).toBeCloseTo(0);
    expect(bearing(here, { x: 0, y: 0, z: 1 }, object).pan).toBeCloseTo(-0.85);
    expect(bearing(here, { x: -1, y: 0, z: 0 }, object).behind).toBe(true);
    expect(bearing(here, north, here).pan).toBe(0);
  });
});

describe('audio: sonar echo maths', () => {
  const speedOfSoundMps = 1500;

  it('computes echo delay as 2*range/speed for a flat seabed straight ahead', () => {
    // Flat seabed at -100 m; sub sits at y=0 aiming along -z with a slight
    // downward tilt so the beam eventually dips below the floor.
    const flatFloor = { sampleHeight: () => -100 };
    const origin = { x: 0, y: 0, z: 0 };
    const dir = { x: 0, y: -0.1, z: -1 }; // mostly forward, slightly down

    const hit = castSonarRay(origin, dir, flatFloor, {
      maxRangeM: 5000,
      stepM: 1,
      speedOfSoundMps,
    });

    expect(hit).not.toBeNull();
    const expectedDelay = (2 * hit!.rangeM) / speedOfSoundMps;
    expect(hit!.delayS).toBeCloseTo(expectedDelay, 9);
    // The direction descends 0.1 m per 1 m forward-ish; range to reach 100 m
    // of descent should be roughly consistent (within the 1 m step size).
    expect(
      Math.abs(hit!.rangeM - 100 / Math.abs(dir.y / Math.hypot(dir.x, dir.y, dir.z))),
    ).toBeLessThan(2);
  });

  it('returns null when nothing is within range', () => {
    const bottomlessPit = { sampleHeight: () => -1e9 };
    const hit = castSonarRay({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, bottomlessPit, {
      maxRangeM: 100,
      stepM: 5,
      speedOfSoundMps,
    });
    expect(hit).toBeNull();
  });

  it('delay stays within 5% of the textbook 2d/1500 formula at a known range', () => {
    // Sampler that is a perfect downward-facing plane at y = -500, so a
    // straight-down ray hits at exactly range 500.
    const sampler = { sampleHeight: () => -500 };
    const hit = castSonarRay({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, sampler, {
      maxRangeM: 1000,
      stepM: 0.5,
      speedOfSoundMps,
    });
    expect(hit).not.toBeNull();
    const textbook = (2 * 500) / speedOfSoundMps;
    expect(Math.abs(hit!.delayS - textbook) / textbook).toBeLessThan(0.05);
  });
});
