import { describe, expect, it } from 'vitest';
import { Input } from '../../src/core/Input.js';
import {
  HINT_TEXT,
  HintEngine,
  creatureHintAllowed,
  hullHintAllowed,
  type HintContext,
} from '../../src/game/Hints.js';
import { DEPTH_SKIP_M, TUTORIAL_STEPS, Tutorial, tutorialText } from '../../src/game/Tutorial.js';
import { ONBOARD_STORAGE_KEY, TutorialSave, migrateOnboard } from '../../src/game/TutorialSave.js';
import { controlGroups } from '../../src/ui/ControlsCard.js';
import type { SettingsStorage } from '../../src/core/Save.js';

const calm: HintContext = {
  battery: 1,
  ratedRatio: 0.1,
  hullHintEligible: true,
  creatureInView: false,
  canShow: true,
};
const labels = { photo: 'P', lights: 'L' };

describe('hint engine', () => {
  it('defers hull guidance for 20 dive seconds without consuming it', () => {
    const e = new HintEngine();
    const context = (diveS: number) => ({
      ...calm,
      ratedRatio: 0.9,
      hullHintEligible: hullHintAllowed(diveS, -9900, -100, -11000),
    });
    for (const diveS of [0, 1, 19.999]) {
      expect(e.update(diveS, context(diveS))).toBeNull();
      expect(e.hasSeen('near-hull')).toBe(false);
    }
    expect(e.update(20, context(20))).toBe('near-hull');
    expect(e.update(100, context(100))).toBeNull();
  });

  it('suppresses an authored near-rating opening until a new descent of 10 m', () => {
    const e = new HintEngine();
    const start = -10903;
    const context = (depth: number) => ({
      ...calm,
      ratedRatio: depth / -11000,
      hullHintEligible: hullHintAllowed(100, depth, start, -11000),
    });
    for (const depth of [start, start + 20, start - 0.001, start - 9.999]) {
      expect(e.update(100, context(depth))).toBeNull();
      expect(e.hasSeen('near-hull')).toBe(false);
    }
    expect(e.update(100, context(start - 10))).toBe('near-hull');
  });

  it('retains low-battery priority during the hull grace period', () => {
    expect(
      new HintEngine().update(0, {
        ...calm,
        ratedRatio: 0.99,
        hullHintEligible: false,
        battery: 0.1,
      }),
    ).toBe('battery-low');
  });
  it('defers animals while a scan card owns the first eight seconds, without consuming the hint', () => {
    const e = new HintEngine();
    const context = (diveS: number, visible: boolean) => ({
      ...calm,
      creatureInView: creatureHintAllowed(diveS, visible),
    });
    for (const diveS of [0, 1, 7.999]) {
      expect(e.update(100 + diveS, context(diveS, true))).toBeNull();
      expect(e.hasSeen('creature')).toBe(false);
    }
    expect(e.update(108, context(8, true))).toBe('creature');
    expect(e.update(200, context(100, true))).toBeNull();
  });

  it('allows early animal guidance when the scan card disappears and preserves safety hint priority', () => {
    expect(
      new HintEngine().update(0, {
        ...calm,
        creatureInView: creatureHintAllowed(0, false),
      }),
    ).toBe('creature');
    expect(
      new HintEngine().update(0, {
        ...calm,
        battery: 0.1,
        creatureInView: creatureHintAllowed(0, true),
      }),
    ).toBe('battery-low');
  });
  it('shows nothing when nothing is due', () => {
    expect(new HintEngine().update(100, calm)).toBeNull();
  });
  it('fires each hint once and saves it as seen', () => {
    const e = new HintEngine();
    expect(e.update(0, { ...calm, battery: 0.29 })).toBe('battery-low');
    expect(e.update(100, { ...calm, battery: 0.1 })).toBeNull();
    expect(e.seen).toEqual(['battery-low']);
  });
  it('rate limits to one hint per 20 s', () => {
    const e = new HintEngine();
    const busy = { ...calm, ratedRatio: 0.9, creatureInView: true };
    expect(e.update(10, busy)).toBe('near-hull');
    expect(e.update(29.9, busy)).toBeNull();
    expect(e.update(30, busy)).toBe('creature');
  });
  it('does not consume a hint while it cannot be shown', () => {
    const e = new HintEngine();
    expect(e.update(0, { ...calm, creatureInView: true, canShow: false })).toBeNull();
    expect(e.hasSeen('creature')).toBe(false);
    expect(e.update(1, { ...calm, creatureInView: true })).toBe('creature');
  });
  it('ignores the battery when supplies are off and honours previously seen hints', () => {
    const e = new HintEngine(['creature']);
    expect(e.update(0, { ...calm, battery: null })).toBeNull();
    expect(e.update(0, { ...calm, creatureInView: true })).toBeNull();
  });
  it('has a one-line, caveat-free text for every hint', () => {
    for (const make of Object.values(HINT_TEXT)) {
      const text = make(labels);
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toContain('\n');
    }
  });
});

describe('tutorial progression', () => {
  const hold = (
    t: Tutorial,
    s: Partial<{ throttle: number; yaw: number; ballast: number; targetGapM: number }>,
    n = 60,
  ) => {
    for (let i = 0; i < n; i += 1) t.update({ dt: 1 / 30, throttle: 0, yaw: 0, ballast: 0, ...s });
  };
  it.each(['throttle', 'yaw'] as const)('a sustained %s alone finishes the move step', (axis) => {
    const t = new Tutorial();
    hold(t, { [axis]: 1 }, 10);
    expect(t.step?.id).toBe('move');
    hold(t, {}, 1); // letting go starts the hold over
    hold(t, { [axis]: 1 }, 10);
    expect(t.step?.id).toBe('move');
    hold(t, { [axis]: 1 }, 20);
    expect(t.step?.id).toBe('depth');
  });
  it('ignores stick drift and zero-length frames', () => {
    const t = new Tutorial();
    hold(t, { throttle: 0.1, yaw: 0.1 }, 600);
    expect(t.index).toBe(0);
    expect(t.update({ dt: 0, throttle: 1, yaw: 1, ballast: 1 })).toBe(false);
  });
  it('skips the depth step when the first find is about level, and not otherwise', () => {
    const near = new Tutorial();
    near.skipStep();
    hold(near, { targetGapM: DEPTH_SKIP_M }, 1);
    expect(near.step?.id).toBe('ping');
    const far = new Tutorial();
    far.skipStep();
    hold(far, { targetGapM: DEPTH_SKIP_M + 1 }, 60);
    expect(far.step?.id).toBe('depth');
    hold(far, { ballast: -1 }, 30);
    expect(far.step?.id).toBe('ping');
  });
  it('a ping sent early counts when its step comes up', () => {
    const t = new Tutorial();
    expect(t.notify('ping')).toBe(false);
    expect(t.step?.id).toBe('move');
    t.skipStep();
    t.skipStep();
    expect(t.step?.id).toBe('record');
  });
  it('the first find ends the lesson, wherever it was', () => {
    const t = new Tutorial();
    expect(t.notify('scan:complete')).toBe(true);
    expect(t.finished).toBe(true);
    expect(t.active).toBe(false);
    expect(t.step).toBeNull();
  });
  it('skip step moves on; skip all ends it', () => {
    const t = new Tutorial();
    t.skipStep();
    expect(t.index).toBe(1);
    t.skipAll();
    expect(t.active).toBe(false);
    expect(t.notify('scan:complete')).toBe(false);
  });
  it('writes one short line for every step on every device', () => {
    const keys = { move: 'W', turn: 'A or D', rise: 'Space', sink: 'C', ping: 'E' };
    for (const step of TUTORIAL_STEPS)
      for (const device of ['keyboard', 'gamepad', 'touch'] as const) {
        const text = tutorialText(step.id, device, keys);
        expect(text.length).toBeGreaterThan(10);
        expect(text.length).toBeLessThanOrEqual(60);
      }
  });
});

describe('onboard save', () => {
  const memory = (initial?: string): SettingsStorage & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(ONBOARD_STORAGE_KEY, initial);
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
  };
  it('defaults a new or hostile record to a new player', () => {
    for (const raw of [undefined, 'nope', '[]', '{"version":9,"tutorialDone":true}'])
      expect(new TutorialSave(memory(raw)).get()).toEqual({
        version: 1,
        tutorialDone: false,
        seenHints: [],
      });
  });
  it('round-trips and drops unknown hint ids', () => {
    const storage = memory();
    new TutorialSave(storage).save({ tutorialDone: true, seenHints: ['battery-low'] });
    const back = new TutorialSave(storage).get();
    expect(back.tutorialDone).toBe(true);
    expect(back.seenHints).toEqual(['battery-low']);
    expect(
      migrateOnboard({ tutorialDone: true, seenHints: ['x', 'rov', 'battery-low'] }).seenHints,
    ).toEqual(['battery-low']);
  });
  it('never overwrites a newer version', () => {
    const storage = memory('{"version":2,"tutorialDone":true}');
    new TutorialSave(storage).save({ tutorialDone: true });
    expect(storage.data.get(ONBOARD_STORAGE_KEY)).toBe('{"version":2,"tutorialDone":true}');
  });
  it('works with no storage', () => {
    const s = new TutorialSave(null);
    s.save({ tutorialDone: true });
    expect(s.get().tutorialDone).toBe(true);
  });
});

describe('controls layouts', () => {
  const key = (id: string): string => ({ scan: 'F' })[id] ?? id;
  it('gives every device a non-empty layout', () => {
    for (const device of ['keyboard', 'gamepad', 'touch'] as const) {
      const groups = controlGroups(device, key as never);
      expect(JSON.stringify(groups)).not.toMatch(/boost|right trigger|Shift/i);
      expect(groups.length).toBeGreaterThan(1);
      for (const g of groups) expect(g.rows.length).toBeGreaterThan(0);
    }
  });
  it('documents the new gamepad bindings from the action map and without an Input instance', () => {
    const input = new Input({ storage: null });
    for (const source of [undefined, input]) {
      const rows = controlGroups('gamepad', key as never, source).flatMap((group) => group.rows);
      expect(rows).toContainEqual(['D-pad left', 'Journal']);
      expect(rows).toContainEqual(['D-pad down', 'Reset camera']);
      expect(rows).toContainEqual(['Left bumper', 'Ping; takes the picture in photo mode']);
      expect(rows).toContainEqual(['D-pad up', 'Sim speed']);
      expect(rows).toContainEqual(['Right bumper', 'Record at once (hold)']);
      expect(new Set(rows.map(([control]) => control)).size).toBe(rows.length);
    }
    expect(input.getAction('toggleJournal')?.pad).toBe('D-pad left');
    expect(input.getAction('resetCamera')?.pad).toBe('D-pad down');
    expect(input.getAction('capturePhoto')?.pad).toBe('Left bumper');
  });
  it('shows touch buttons and no keyboard keys on touch', () => {
    const text = JSON.stringify(controlGroups('touch', key as never));
    expect(text).toContain('PING');
    expect(text).not.toContain('Shift');
  });
});
