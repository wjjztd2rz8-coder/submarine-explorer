import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_DESCENT } from '../../src/app/systems/descent.js';
import type { GameContext } from '../../src/app/context.js';
import type { GameSystem, FrameState } from '../../src/app/System.js';
import { createControlsSystem } from '../../src/app/systems/controls.js';
import { createOnboardSystem } from '../../src/app/systems/onboard.js';
import { EventBus } from '../../src/core/EventBus.js';
import type { HintId } from '../../src/game/Hints.js';
import { TUTORIAL_STEPS } from '../../src/game/Tutorial.js';
import type { Tutorial } from '../../src/game/Tutorial.js';
import type { TutorialSave } from '../../src/game/TutorialSave.js';

// Keep real tutorial, hint engine, save and system frame logic. Replace the
// guidance slot with a recorder: these tests verify what the system offers it
// and how the Skip button reaches the tutorial.
const views = vi.hoisted(() => {
  const state = {
    skip: null as (() => void) | null,
    skipAll: () => {
      for (let i = 0; i < 4; i += 1) state.skip?.();
    },
    /** Every hint or note text, with its lifetime when timed. */
    chip: { show: vi.fn() },
    offers: [] as Array<{ source: string; message: Record<string, unknown> | null }>,
    guidance: {
      visible: false,
      kind: null as string | null,
      setSkipHandler: (handler: (() => void) | null) => {
        state.skip = handler;
      },
      notice: (text: string) => state.chip.show(text),
      flash: (_source: string, _kind: string, message: { text: string }, seconds: number) =>
        state.chip.show(message.text, seconds),
      offer: (source: string, _kind: string, message: Record<string, unknown> | null) => {
        state.offers.push({ source, message });
      },
    },
  };
  return state;
});
/** The latest tutorial message offered to the slot, or null when it was withdrawn. */
const lastTutorial = () =>
  views.offers.filter((o) => o.source === 'tutorial').at(-1)?.message ?? null;

vi.mock('../../src/ui/ControlsCard.js', () => ({
  ControlsCard: class {
    device = 'keyboard';
    isOpen = false;
    setDevice(device: string) {
      this.device = device;
    }
    dispose() {}
  },
}));

afterEach(() => vi.unstubAllGlobals());

function setup(seenHints: HintId[] = ['creature']) {
  vi.clearAllMocks();
  views.offers.length = 0;
  views.guidance.visible = false;
  const data = new Map([
    ['subexplorer.onboard.v1', JSON.stringify({ version: 1, tutorialDone: false, seenHints })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  const exposed: { onboard?: { tutorial: Tutorial; store: TutorialSave } } = {};
  const ctx = {
    input: { actions: [], primaryKeyLabel: () => 'G', touchActive: false, gamepadActive: false },
    bus: new EventBus(),
    params: new URLSearchParams('tutorial=1'),
    settings: { reduceMotion: true },
    save: { onChange: () => () => {} },
    guidance: views.guidance,
    discovery: {
      loaded: true,
      guide: { isOpen: false },
      scanner: { view: { nearestId: null, objectiveDistance: Infinity, objectiveRadius: 0 } },
    },
    props: { loaded: true },
    descent: NO_DESCENT,
    app: { state: 'dive' },
    photoMode: { active: false },
    power: { state: { enabled: false } },
    cameraTips: { moved: false },
    life: { targets: [{}] },
    expose: (fields: object) => Object.assign(exposed, fields),
  } as unknown as GameContext;
  const onboardSystem = createOnboardSystem();
  const controlsSystem = createControlsSystem();
  const system = {
    ...onboardSystem,
    init: (ctx: GameContext) => {
      controlsSystem.init?.(ctx);
      onboardSystem.init?.(ctx);
    },
    dispose: () => {
      onboardSystem.dispose?.();
      controlsSystem.dispose?.();
    },
  };
  system.init(ctx);
  const tick = (
    state = { throttle: 0, yaw: 0, ballast: 0 },
    dt = 0.1,
    activeSystem: GameSystem = system,
    extra: object = {},
  ) => {
    controlsSystem.frame!['hud.draw']!({}, ctx);
    activeSystem.frame!['hud.draw']!(
      {
        state,
        dt,
        elapsed: 1,
        frozen: ctx.app.state !== 'dive',
        sub: { ratedRatio: 0.01, depth: -110, ratedDepth: -11000 },
        ...extra,
      } as FrameState,
      ctx,
    );
  };
  return { ctx, system, tick, onboard: exposed.onboard!, exposed, data };
}

const idle = { throttle: 0, yaw: 0, ballast: 0 };
const DONE = 'Nice work. The Controls guide is always in the Pause menu.';

describe('first-dive lines through the system', () => {
  it('teaches move, depth, ping and record in turn, and a find finishes it once', () => {
    const { ctx, system, tick, onboard } = setup();
    try {
      tick();
      expect(lastTutorial()?.step).toBe('move');
      tick({ ...idle, throttle: 1 }, 1);
      expect(lastTutorial()?.step).toBe('depth');
      tick({ ...idle, ballast: 1 }, 1);
      expect(lastTutorial()?.step).toBe('ping');
      const origin = { x: 0, y: -100, z: 0 };
      ctx.bus.emit('sonar:ping', { origin, auto: true } as never);
      tick();
      expect(lastTutorial()?.step).toBe('ping'); // The arrival ping is a demonstration.
      ctx.bus.emit('sonar:ping', { origin, auto: false } as never);
      tick();
      expect(lastTutorial()?.step).toBe('record');
      expect(onboard.store.get().tutorialDone).toBe(false);
      ctx.bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: true });
      tick();
      expect(lastTutorial()).toBeNull();
      expect(onboard.store.get().tutorialDone).toBe(true);
      expect(views.chip.show).toHaveBeenCalledExactlyOnceWith(DONE);
      ctx.bus.emit('scan:complete', { poiId: 'stern', landmarkId: 'titanic', firstTime: true });
      expect(views.chip.show).toHaveBeenCalledTimes(1);
    } finally {
      system.dispose?.();
    }
  });

  it('lets a player who finds something at once go free', () => {
    const { ctx, system, tick, onboard } = setup();
    try {
      tick();
      ctx.bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: true });
      tick();
      expect(lastTutorial()).toBeNull();
      expect(onboard.store.get().tutorialDone).toBe(true);
    } finally {
      system.dispose?.();
    }
  });

  it('skips the ping line for a player who has already pinged, until the next dive', () => {
    for (const newDive of [false, true]) {
      const { ctx, system, tick } = setup();
      try {
        tick();
        ctx.bus.emit('sonar:ping', { origin: { x: 0, y: 0, z: 0 }, auto: false } as never);
        if (newDive) ctx.bus.emit('mission:started', { missionId: 'reef', tileId: 'reef' });
        tick({ ...idle, yaw: 1 }, 1);
        tick({ ...idle, ballast: -1 }, 1);
        expect(lastTutorial()?.step).toBe(newDive ? 'ping' : 'record');
      } finally {
        system.dispose?.();
      }
    }
  });

  it('skips the depth line when the first find is already near the boat’s depth', () => {
    const { ctx, system, tick } = setup();
    Object.assign(ctx.discovery.scanner, {
      getTargets: () => [{ id: 'bow', position: { y: -120 } }],
    });
    try {
      tick({ ...idle, throttle: 1 }, 1, undefined, { nextScanObjective: { poiId: 'bow' } });
      tick(idle, 0.1, undefined, { nextScanObjective: { poiId: 'bow' } });
      expect(lastTutorial()?.step).toBe('ping');
    } finally {
      system.dispose?.();
    }
  });

  it('withdraws the line while the dive is paused', () => {
    const { ctx, system, tick } = setup();
    try {
      tick();
      expect(lastTutorial()).not.toBeNull();
      ctx.app.state = 'pause';
      tick();
      expect(lastTutorial()).toBeNull();
    } finally {
      system.dispose?.();
    }
  });

  it('Skip walks the lines and only the last one completes the lesson', () => {
    const { system, tick, onboard, data } = setup();
    try {
      for (let i = 0; i < TUTORIAL_STEPS.length; i++) {
        expect(onboard.store.get().tutorialDone).toBe(false);
        expect(views.chip.show).not.toHaveBeenCalled();
        views.skip!();
        tick();
      }
      expect(JSON.parse(data.get('subexplorer.onboard.v1')!).tutorialDone).toBe(true);
      expect(views.chip.show).toHaveBeenCalledExactlyOnceWith(DONE);
    } finally {
      system.dispose?.();
    }
  });

  it('a disposed dive leaves the next dive’s handlers alone', () => {
    const first = setup();
    first.system.dispose?.();
    const next = setup();
    first.system.dispose?.();
    try {
      next.tick();
      views.skip!();
      expect(next.onboard.tutorial.index).toBe(1);
    } finally {
      next.system.dispose?.();
    }
  });

  it.each(['keyboard', 'touch', 'gamepad'] as const)('names %s controls only', (device) => {
    const { ctx, system, tick } = setup();
    ctx.input.touchActive = device === 'touch';
    ctx.input.gamepadActive = device === 'gamepad';
    try {
      tick();
      const text = String(lastTutorial()?.text);
      expect(text).toContain(
        { keyboard: 'G to move', touch: 'left pad', gamepad: 'Left stick' }[device],
      );
      if (device !== 'keyboard') expect(text).not.toMatch(/\bG\b/);
    } finally {
      system.dispose?.();
    }
  });
});

describe('contextual hints through the system', () => {
  it('waits for the lesson to end, then points out an animal once', () => {
    const { system, tick, onboard } = setup([]);
    try {
      tick();
      expect(views.chip.show).not.toHaveBeenCalled();
      views.skipAll();
      tick();
      expect(views.chip.show).toHaveBeenLastCalledWith(
        'Animal nearby. Hold your lamps on it, or use G for a photo.',
        12,
      );
      expect(onboard.store.get().seenHints).toEqual(['creature']);
      tick();
      expect(views.chip.show).toHaveBeenCalledTimes(2);
    } finally {
      system.dispose?.();
    }
  });

  it('keeps the animal hint unspent while a find is being recorded, but not a battery warning', () => {
    const { ctx, system, tick, onboard } = setup([]);
    try {
      views.skipAll();
      views.chip.show.mockClear();
      views.guidance.visible = true;
      views.guidance.kind = 'scan';
      tick(idle, 9);
      expect(onboard.store.get().seenHints).toEqual([]);
      Object.assign(ctx.power.state, { enabled: true, battery: 0.2 });
      tick();
      expect(views.chip.show.mock.lastCall?.[0]).toContain('Battery low');
    } finally {
      views.guidance.kind = null;
      system.dispose?.();
    }
  });

  it('uses visible button labels on touch', () => {
    const { ctx, system, tick } = setup(['creature']);
    ctx.input.touchActive = true;
    try {
      views.skipAll();
      Object.assign(ctx.power.state, { enabled: true, battery: 0.2 });
      tick();
      expect(views.chip.show.mock.lastCall?.[0]).toContain('LIGHTS');
      expect(views.chip.show.mock.lastCall?.[0]).not.toMatch(/\b(E|G|Space|Shift)\b/);
    } finally {
      system.dispose?.();
    }
  });
});
