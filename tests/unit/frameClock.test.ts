import { describe, expect, it } from 'vitest';
import { Time } from '../../src/core/Time.js';
import { tell } from '../../src/ui/fpsReadout.js';
import { FrameClock, ScreenRate } from '../../src/util/frameClock.js';
import { FramePace } from '../../src/util/framePace.js';
import { FrameSpread } from '../../src/util/frameSpread.js';

/** Runs a clock over timestamps; returns the steps it gave and how far they strayed from real time. */
function run(stamps: number[], screen = new ScreenRate()) {
  const clock = new FrameClock(screen);
  let given = 0;
  let worstDrift = 0;
  const steps = stamps.map((at) => {
    const step = clock.tick(at);
    given += step;
    worstDrift = Math.max(worstDrift, Math.abs(at - stamps[0]! - given));
    return step;
  });
  return { steps, worstDrift, screen };
}
/** Timestamps a constant beat apart, each off by up to `jitter` ms, rounded to whole ms as Safari does. */
const beats = (n: number, ms: number, jitter = 0, from = 1000): number[] =>
  Array.from({ length: n }, (_, i) => {
    const off = jitter * Math.sin(i * 2.4) * Math.cos(i * 0.7);
    return jitter ? Math.round(from + i * ms + off) : from + i * ms;
  });
const spreadOf = (steps: number[]): number => Math.max(...steps) - Math.min(...steps);
const HZ60 = 1000 / 60;

describe('FrameClock', () => {
  it('gives even steps from a jittery 60 Hz screen', () => {
    const { steps, worstDrift, screen } = run(beats(3600, HZ60, 5));
    expect(1000 / screen.intervalMs).toBeCloseTo(60);
    expect(spreadOf(steps.slice(100))).toBeLessThan(1.2);
    expect(worstDrift).toBeLessThan(HZ60);
  });

  it('leaves a clean 120 Hz screen as it is', () => {
    const { steps, worstDrift, screen } = run(beats(2400, 1000 / 120));
    expect(1000 / screen.intervalMs).toBeCloseTo(120);
    expect(spreadOf(steps.slice(1))).toBeLessThan(0.01);
    expect(worstDrift).toBeLessThan(0.01);
  });

  it('does not drift on a screen a little off its name', () => {
    const { steps, worstDrift } = run(beats(20000, 1000 / 59.94));
    expect(worstDrift).toBeLessThan(1);
    expect(spreadOf(steps.slice(100))).toBeLessThan(0.1);
  });

  it('takes a steady 30 fps for a slow machine on a 60 Hz screen', () => {
    for (const jitter of [0, 5]) {
      const { steps, screen } = run(beats(600, 2 * HZ60, jitter));
      expect(1000 / screen.intervalMs).toBeCloseTo(60);
      expect(spreadOf(steps.slice(100))).toBeLessThan(1.2);
    }
  });

  it('follows a change of screen within about a second, and never runs away from real time', () => {
    for (const [a, b] of [
      [60, 120],
      [120, 75],
      [75, 60],
    ] as const) {
      const first = beats(600, 1000 / a);
      const { steps, worstDrift, screen } = run([
        ...first,
        ...beats(600, 1000 / b, 0, first.at(-1)! + 1000 / b),
      ]);
      expect(1000 / screen.intervalMs).toBeCloseTo(b);
      expect(worstDrift).toBeLessThan(27);
      expect(spreadOf(steps.slice(720))).toBeLessThan(0.1);
    }
  });

  it('keeps a real stall long, and missed refreshes whole', () => {
    const before = beats(300, HZ60, 5);
    const at = before.at(-1)!;
    const { steps, worstDrift } = run([...before, ...beats(300, HZ60, 5, at + 400)]);
    expect(Math.max(...steps)).toBeGreaterThan(385);
    expect(worstDrift).toBeLessThan(HZ60);
    const missed = beats(600, HZ60).filter((_, i) => i !== 300);
    expect(Math.max(...run(missed).steps)).toBeCloseTo(2 * HZ60);
  });

  it('takes a late timestamp for what it is', () => {
    // WebKit: now and then a stamp 11 ms late, so gaps of 28 and 5 ms.
    const stamps = beats(3600, HZ60).map((at, i) => at + (i % 100 === 50 ? 11 : 0));
    const { steps, worstDrift } = run(stamps);
    expect(spreadOf(steps.slice(100))).toBeLessThan(0.8);
    expect(worstDrift).toBeLessThan(12);
  });

  it('stays near real time on a slow machine with an uneven rhythm', () => {
    let at = 1000;
    const { worstDrift, steps } = run(
      Array.from({ length: 2000 }, (_, i) => (at += HZ60 * (i % 5 < 2 ? 1 : i % 5 === 4 ? 3 : 2))),
    );
    expect(worstDrift).toBeLessThan(25);
    expect(Math.min(...steps.slice(1))).toBeGreaterThan(10);
  });

  it('stays near real time where no screen rate shows', () => {
    let at = 1000;
    const stamps = Array.from({ length: 600 }, (_, i) => (at += 40 + 37 * Math.sin(i * 1.7)));
    const { worstDrift } = run(stamps);
    expect(worstDrift).toBeLessThan(1.5 * HZ60);
  });

  it('keeps the clock of the game on real time', () => {
    const time = new Time(60);
    const stamps = beats(3600, HZ60, 5);
    for (const at of stamps) time.tick(at);
    expect(time.elapsed * 1000).toBeCloseTo(stamps.at(-1)! - stamps[0]!, -2);
  });
});

describe('FramePace', () => {
  /** Refreshes at `hz` for `s` seconds on a machine that needs `cost` ms; returns the gaps between pictures. */
  function play(pace: FramePace, hz: number, cost: number, s: number, spent = true): number[] {
    const beat = 1000 / hz;
    const gaps: number[] = [];
    const from = pace.drawnAt;
    let ready = 0;
    let last = from;
    for (let at = from + beat; at < from + s * 1000; at += beat) {
      if (at < ready - 0.01 || !pace.draws(at, beat)) continue;
      ready = Math.max(ready, at - beat) + cost;
      gaps.push(at - last);
      pace.learn(at - last, spent, beat);
      last = at;
    }
    return gaps;
  }

  it('leaves a machine that keeps up alone', () => {
    const pace = new FramePace();
    play(pace, 60, 16, 60);
    play(pace, 60, 30, 1);
    play(pace, 60, 16, 5);
    expect(pace.every).toBe(1);
  });

  it('turns an uneven 40 into an even 30, also on a 120 Hz screen', () => {
    for (const hz of [60, 120]) {
      const pace = new FramePace();
      const gaps = play(pace, hz, 25, 15).slice(-100);
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.1);
      expect(gaps.at(-1)).toBeCloseTo(1000 / 30);
    }
  });

  it('waits until the resolution has been lowered, and returns to full rate when it can', () => {
    const pace = new FramePace();
    play(pace, 60, 25, 30, false);
    expect(pace.every).toBe(1);
    play(pace, 60, 25, 10);
    expect(pace.every).toBe(2);
    expect(play(pace, 60, 10, 40).at(-1)).toBeCloseTo(1000 / 60);
  });
});

it('folds many hitches into runs, the long ones kept apart', () => {
  const hitch = (at: number, ms = 60) => ({ ms, at, where: 'dive', detail: ' · animals' });
  expect(tell([hitch(1000), hitch(1100)])).toHaveLength(2);
  const many = Array.from({ length: 60 }, (_, i) => hitch(1000 + i * 100, i === 40 ? 639 : 60));
  expect(tell(many)).toEqual([
    '1.0-4.9s 40 up to 60ms dive',
    '5.0s 639ms dive · animals',
    '5.1-6.9s 19 up to 60ms dive',
  ]);
});

it('puts the spread of frame times in one line', () => {
  const spread = new FrameSpread();
  expect(spread.line(HZ60)).toBe('no frames in a dive yet');
  for (let i = 0; i < 100; i++) spread.add(i < 90 ? 16.7 : i < 98 ? 33.3 : 60);
  expect(spread.line(HZ60)).toBe(
    '100 frames in the dive · median 16.8 ms · 95% within 33.3 ms · 10% over 20 ms · 2% over 33 ms · new picture on 88.2% of refreshes',
  );
});
