import { describe, expect, it } from 'vitest';
import { suggestedSite } from '../../src/app/systems/line.js';
import { pacer } from '../../src/util/pace.js';
import { placeCaptions, placeLabels } from '../../src/descent/lineLayout.js';
import { LineScroll } from '../../src/descent/LineScroll.js';
import { LINE_SITES } from '../../src/descent/sites.js';
import { SEA_FLOOR_M } from '../../src/descent/OceanView.js';
import { siteComplete, TOUR_ORDER, type TourProgress } from '../../src/game/Tour.js';

describe('sites on the Line', () => {
  it('hangs all thirteen, each with a name, a hook and a depth the sea has', () => {
    expect(LINE_SITES.map((s) => s.id).sort()).toEqual([...TOUR_ORDER].sort());
    for (const s of LINE_SITES) {
      expect(s.name).toBeTruthy();
      expect(s.hook).toBeTruthy();
      expect(s.depthM).toBeGreaterThan(50);
      expect(s.depthM).toBeLessThanOrEqual(SEA_FLOOR_M);
      // The fall ends just above, or in the Blue Hole part way down, the place on the Line.
      expect(s.opensM[0]).toBeLessThan(s.depthM);
    }
  });

  it.each([
    [1.5, 150],
    [1.23, 176],
  ])('keeps every label readable at %f px per metre', (pxPerM, heightPx) => {
    const depths = LINE_SITES.map((s) => s.depthM);
    const placed = placeLabels(depths, pxPerM, heightPx);
    for (const side of ['left', 'right']) {
      const tops = placed
        .map((p, i) => ({ ...p, top: depths[i]! * pxPerM + p.shift }))
        .filter((p) => p.side === side)
        .map((p) => p.top)
        .sort((a, b) => a - b);
      tops
        .slice(1)
        .forEach((top, i) => expect(top - tops[i]!).toBeGreaterThanOrEqual(heightPx - 1e-6));
    }
    // Moved, but still beside its own mark.
    for (const p of placed) expect(Math.abs(p.shift)).toBeLessThan(heightPx * 1.6);
  });

  it('leaves out a caption when both sides are taken', () => {
    const wall = { top: 0, bottom: 1000 };
    expect(placeCaptions([{ y: 500 }], [{ side: 'left', ...wall }], 80, 10)).toEqual(['right']);
    expect(
      placeCaptions(
        [{ y: 500 }],
        [
          { side: 'left', ...wall },
          { side: 'right', ...wall },
        ],
        80,
        10,
      ),
    ).toEqual([null]);
  });
});

describe('moving along the Line', () => {
  const run = (s: LineScroll, seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) s.update(1 / 60);
  };

  it('stays inside the sea and eases to where it was sent', () => {
    const s = new LineScroll(60, 10900);
    expect(s.atTop).toBe(true);
    s.push(-500);
    run(s, 1);
    expect(s.depth).toBe(60);
    s.to(3800);
    run(s, 2.4);
    expect(s.depth).toBeCloseTo(3800, 3);
    expect(s.atTop).toBe(false);
    s.push(1e6);
    run(s, 3);
    expect(s.depth).toBeCloseTo(10900, 1);
  });

  it('carries on after a flick, then stops', () => {
    const s = new LineScroll(0, 10900, 1000);
    s.drag(20);
    s.release(2000);
    run(s, 0.5);
    expect(s.depth).toBeGreaterThan(1500);
    run(s, 6);
    const rest = s.depth;
    run(s, 0.5);
    expect(s.depth).toBeCloseTo(rest, 1);
  });

  it('keeps the opening screen in place when the window changes', () => {
    const s = new LineScroll(60, 10900);
    s.setRange(90, 10800);
    expect(s.depth).toBe(90);
  });
});

describe('the dive on offer', () => {
  const none = { rating: () => 0, has: () => false } as unknown as TourProgress;
  it('is Titanic for a new player', () => {
    expect(suggestedSite(none, null)).toBe('titanic');
  });
  it('is the dive left unfinished', () => {
    expect(siteComplete('lost-city', none)).toBe(false);
    expect(suggestedSite(none, 'lost-city')).toBe('lost-city');
    expect(suggestedSite(none, 'no-such-place')).toBe('titanic');
  });
});

it('a pacer resolves at once until its share of the frame is spent', () => {
  expect(pacer(1000)()).toBeUndefined();
  expect(pacer(-1, () => true)()).toBeUndefined();
});
