import { describe, expect, it } from 'vitest';
import milestones from '../../data/milestones.json';
import { FallCurve, fallShape, shownSpeed } from '../../src/descent/fallCurve.js';
import { chooseMilestones, parseMilestones } from '../../src/descent/milestones.js';
import { LINE_SITES } from '../../src/descent/sites.js';

const FULL = { repeat: false, calm: false };
const curveFor = (depthM: number, kind = FULL) => new FallCurve(depthM, fallShape(depthM, kind));
const ends = LINE_SITES.map((s) => [s.id, s.opensM[0]] as const);

describe('the time curve of a fall', () => {
  it.each(ends)('%s: goes only down and ends at the opening pose', (_id, depthM) => {
    const curve = curveFor(depthM);
    let last = 0;
    for (let t = 0; t <= curve.seconds; t += 0.1) {
      const d = curve.depthAt(t);
      expect(d).toBeGreaterThanOrEqual(last - 1e-6);
      last = d;
    }
    expect(curve.depthAt(curve.seconds)).toBeCloseTo(depthM, 0);
    expect(curve.heightAt(curve.seconds)).toBeCloseTo(0);
  });

  it('takes 25 to 45 seconds, longer for deeper places, and is short for the Blue Hole', () => {
    for (const [id, depthM] of ends) {
      const { seconds } = curveFor(depthM);
      if (id === 'great-blue-hole') expect(seconds).toBeLessThan(18);
      else {
        expect(seconds).toBeGreaterThanOrEqual(25);
        expect(seconds).toBeLessThanOrEqual(45);
      }
    }
    expect(curveFor(10902).seconds).toBeGreaterThan(curveFor(3768).seconds + 5);
    // Deep feels deep: the top speed grows far more than the time does.
    expect(curveFor(10902).topSpeed).toBeGreaterThan(curveFor(753).topSpeed * 5);
  });

  it('is short on a repeat visit and calm with reduced motion', () => {
    for (const [, depthM] of ends) {
      const repeat = curveFor(depthM, { repeat: true, calm: false });
      expect(repeat.seconds).toBeLessThan(curveFor(depthM).seconds * 0.6);
      expect(curveFor(depthM, { repeat: false, calm: true }).seconds).toBeLessThanOrEqual(12);
    }
  });

  it('inverts depth to time, with no jump where the real site takes over', () => {
    const curve = curveFor(3768);
    for (const d of [5, 200, 1000, 2500, 3600])
      expect(curve.depthAt(curve.timeAt(d))).toBeCloseTo(d, 0);
    const speed = (t: number): number => (curve.depthAt(t + 0.05) - curve.depthAt(t - 0.05)) / 0.1;
    expect(speed(curve.approachAt + 0.2)).toBeLessThan(speed(curve.approachAt - 0.2) * 1.05);
    expect(speed(curve.approachAt - 0.2)).toBeLessThan(speed(curve.approachAt + 0.2) * 1.4);
    expect(speed(curve.seconds - 0.1)).toBeLessThan(8);
  });

  it.each(ends)(
    '%s: is still sinking in the last second, and the site shows only briefly',
    (_id, d) => {
      const curve = curveFor(d);
      expect(curve.shape.approachS).toBeLessThan(5);
      expect(curve.depthAt(curve.seconds) - curve.depthAt(curve.seconds - 1)).toBeGreaterThan(2);
    },
  );

  it('shows slow speeds as they are and softens fast ones', () => {
    expect(shownSpeed(12)).toBe(12);
    expect(shownSpeed(600)).toBeGreaterThan(shownSpeed(300));
    expect(shownSpeed(600)).toBeLessThan(200);
  });
});

describe('milestones', () => {
  const all = parseMilestones(milestones);

  it('reads every shipped entry and drops bad ones without throwing', () => {
    expect(all).toHaveLength(milestones.length);
    expect(parseMilestones(null)).toEqual([]);
    expect(parseMilestones({})).toEqual([]);
    const good = all[0]!;
    expect(
      parseMilestones([
        good,
        good,
        null,
        3,
        { ...good, id: 'x', depth_m: -4 },
        { ...good, id: 'y', kind: 'joke' },
        { ...good, id: 'z', source: '' },
      ]),
    ).toEqual([good]);
  });

  it.each([8, 20, 60])('spreads what it can show over a fall, from a list of %i', (count) => {
    const list = Array.from({ length: count }, (_, i) => ({
      ...all[0]!,
      id: `m${i}`,
      depth_m: 10 + (i / count) * 10800,
      kind: (['record', 'creature', 'physics'] as const)[i % 3]!,
    }));
    for (const depthM of [444, 3768, 10902]) {
      const curve = curveFor(depthM);
      const window = { startS: 4.6, endS: curve.approachAt - 1.4, maxDepthM: depthM - 20 };
      const chosen = chooseMilestones(list, (d) => curve.timeAt(d), window);
      expect(chosen.length).toBeLessThanOrEqual(9);
      chosen.forEach((c, i) => {
        expect(c.milestone.depth_m).toBeLessThan(depthM);
        expect(c.at).toBeGreaterThanOrEqual(window.startS);
        expect(c.at).toBeLessThanOrEqual(window.endS);
        // Never two at once.
        if (i) expect(c.at - chosen[i - 1]!.at).toBeGreaterThan(3);
      });
    }
  });

  it('tells a returning player something new', () => {
    const curve = curveFor(3768);
    const pick = (seen: ReadonlySet<string>) =>
      chooseMilestones(
        all,
        (d) => curve.timeAt(d),
        { startS: 4.6, endS: 25, maxDepthM: 3700 },
        3.7,
        seen,
      ).map((c) => c.milestone.id);
    const first = pick(new Set());
    expect(first.length).toBeGreaterThanOrEqual(4);
    expect(pick(new Set(first)).filter((id) => first.includes(id)).length).toBeLessThan(
      first.length / 2,
    );
  });
});
