import { describe, expect, it, vi } from 'vitest';
import { NO_DESCENT } from '../../src/app/systems/descent.js';
import { Input } from '../../src/core/Input.js';
import { EventBus } from '../../src/core/EventBus.js';
import { createInputSystem } from '../../src/app/systems/input.js';
import { createQualitySystem, type PerfStats } from '../../src/app/systems/quality.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { inputGateSystem, startLoop } from '../../src/app/loop.js';
import { discoverySystem } from '../../src/app/systems/discovery.js';
import { shellSystem } from '../../src/app/systems/shell.js';
import { FROZEN_INPUT } from '../../src/game/MissionRouter.js';
import type { GameContext } from '../../src/app/context.js';
import {
  FRAME_STAGES,
  SystemRunner,
  type FrameState,
  type GameSystem,
} from '../../src/app/System.js';
import { createHomeSystems } from '../../src/app/homeStartup.js';
import { createSystems } from '../../src/app/systems.js';
import { Vector3 } from 'three';
import { Mission, parseMission } from '../../src/game/Mission.js';
import { SessionStats } from '../../src/game/Objectives.js';

it('withholds polled gamepad actions during hidden frames and restores visible play', () => {
  const doc = { hidden: false };
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ connected: true, index: 0, axes: [0, -1, 0, 0], buttons }],
  });
  const input = new Input({ storage: null });
  const guide = { isOpen: false, isTop: true };
  const ctx = {
    descent: NO_DESCENT,
    app: { state: 'dive' },
    globe: { isOpen: false },
    settingsScreen: { isOpen: false },
    discovery: {
      guide,
      debrief: { isOpen: false },
      scanner: { setObjective: vi.fn() },
      update: vi.fn(),
    },
    headlights: { on: true },
    rig: {},
  } as unknown as GameContext;
  const frame = () => {
    input.endFrame();
    const f = { sampled: input.sample(), realSteps: 1, dt: 0.1 } as FrameState;
    shellSystem.frame!['gate.shell']!(f, ctx);
    inputGateSystem.frame!['gate.input']!(f, ctx);
    return f;
  };
  try {
    expect(frame().state.throttle).toBe(1);
    doc.hidden = true;
    buttons[2] = { pressed: true, value: 1 };
    const hidden = frame();
    expect(hidden.sampled.toggleLights).toBe(false);
    expect(hidden.state).toBe(FROZEN_INPUT);
    expect(hidden).toMatchObject({
      shellFrozen: true,
      blocked: true,
      frozen: true,
      steps: 0,
      clockDt: 0,
    });
    doc.hidden = false;
    const resumed = frame();
    expect(resumed.state.throttle).toBe(1);
    expect(resumed.state.toggleLights).toBe(false);
    guide.isOpen = true;
    doc.hidden = true;
    buttons[14] = { pressed: true, value: 1 };
    const reading = frame();
    discoverySystem.frame!['scan.discovery']!(reading, ctx);
    expect(vi.mocked(ctx.discovery.update).mock.calls.at(-1)![4].toggleGuide).toBe(false);
  } finally {
    input.dispose();
    vi.unstubAllGlobals();
  }
});

it('resumes dive clocks and quality sampling without counting paused or hidden time and removes clock listeners', () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const listen = vi.spyOn(doc, 'addEventListener');
  const unlisten = vi.spyOn(doc, 'removeEventListener');
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal('document', doc);
  const win = new EventTarget();
  const addWindowListener = vi.spyOn(win, 'addEventListener');
  const removeWindowListener = vi.spyOn(win, 'removeEventListener');
  vi.stubGlobal('window', win);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    callbacks.set(++nextId, fn);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  const input = new Input({ storage: null });
  const bus = new EventBus();
  const mission = new Mission({
    def: parseMission(
      { spawn: { lat: 0, lon: 0 }, objectives: [{ id: 'first', poi: 'target' }] },
      'test',
    )!,
    bus,
  });
  mission.start('test');
  const stats = new SessionStats(100);
  let perf!: PerfStats;
  let pixelRatio = 2;
  const ctx = {
    descent: NO_DESCENT,
    app: { state: 'dive' },
    globe: { isOpen: false },
    settingsScreen: { isOpen: false },
    discovery: { guide: { isOpen: false }, debrief: { isOpen: false } },
    config: DEFAULT_CONFIG,
    quality: { source: 'auto' },
    params: new URLSearchParams(),
    renderer: {
      getPixelRatio: () => pixelRatio,
      setPixelRatio: (ratio: number) => {
        pixelRatio = ratio;
      },
    },
    resize: vi.fn(),
    expose: (values: { perf: PerfStats }) => {
      perf = values.perf;
    },
    input,
    bus,
    meta: { id: 'test' },
    sub: { getState: () => ({}), position: new Vector3(), velocity: new Vector3() },
  } as unknown as GameContext;
  const frames: { dt: number; steps: number; elapsed: number; clock: number }[] = [];
  const quality = createQualitySystem();
  quality.init!(ctx);
  const runner = {
    frame(f: FrameState) {
      shellSystem.frame!['gate.shell']!(f, ctx);
      quality.frame!['gate.shell']!(f, ctx);
      inputGateSystem.frame!['gate.input']!(f, ctx);
      mission.update(f.clockDt);
      stats.update(f.clockDt, ctx.sub.position);
      // Regression: the loop's actual resume flag must exclude even capped gaps from quality.
      const before = perf.frameMs;
      quality.frame!['late.perf']!(f, ctx);
      if (f.frozen || f.resumeFrame || doc.hidden) expect(perf.frameMs).toBe(before);
      frames.push({ dt: f.dt, steps: f.steps, elapsed: f.elapsed, clock: f.clockDt });
    },
  } as SystemRunner;
  const step = (now: number) => {
    const [id, fn] = callbacks.entries().next().value!;
    callbacks.delete(id);
    fn(now);
    return frames.at(-1)!;
  };
  const stop = startLoop(ctx, runner);
  try {
    step(0);
    expect(step(100).clock).toBeCloseTo(0.1);
    // Pause and resume can both occur while RAF is suspended.
    bus.emit('app:state', { state: 'pause' });
    bus.emit('app:state', { state: 'dive' });
    expect(step(60_100)).toMatchObject({ dt: 0.25, steps: 0, clock: 0 });
    expect(step(60_200).clock).toBeCloseTo(0.1);
    ctx.app.state = 'pause';
    expect(step(60_300)).toMatchObject({ dt: expect.closeTo(0.1), clock: 0 });
    expect(step(60_400)).toMatchObject({ dt: expect.closeTo(0.1), clock: 0 });
    ctx.app.state = 'dive';
    expect(step(90_300)).toMatchObject({ dt: 0.25, steps: 0, clock: 0 });
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(step(120_300)).toMatchObject({ dt: 0.25, steps: 0, clock: 0 });
    expect(step(120_400).clock).toBeCloseTo(0.1);
    // Hidden tabs can continue receiving throttled animation frames.
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    for (const now of [121_400, 122_400, 123_400])
      expect(step(now)).toMatchObject({ dt: 0.25, steps: 0, clock: 0 });
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(step(180_000)).toMatchObject({ steps: 0, clock: 0 });
    // Paused fractions cannot combine with the next interval into a physics step.
    expect(step(180_008)).toMatchObject({ steps: 0, clock: expect.closeTo(0.008) });
    bus.emit('app:state', { state: 'pause' });
    bus.emit('app:state', { state: 'dive' });
    expect(step(240_000)).toMatchObject({ steps: 0, clock: 0 });
    expect(step(240_008).steps).toBe(0);
    expect(step(240_017).steps).toBe(1);
    // Focus can return after RAF stalls without a visibility transition.
    win.dispatchEvent(new Event('blur'));
    win.dispatchEvent(new Event('focus'));
    expect(step(300_000)).toMatchObject({ dt: 0.25, steps: 0, clock: 0 });
    expect(step(300_008)).toMatchObject({ steps: 0, clock: expect.closeTo(0.008) });
    expect(step(300_017).steps).toBe(1);
    // A throttled frame after blur must not consume the later focus reset.
    win.dispatchEvent(new Event('blur'));
    expect(step(360_000)).toMatchObject({ steps: 0, clock: 0 });
    win.dispatchEvent(new Event('focus'));
    expect(step(420_000)).toMatchObject({ steps: 0, clock: 0 });
    expect(step(420_008)).toMatchObject({ steps: 0, clock: expect.closeTo(0.008) });
    expect(mission.elapsedS).toBeCloseTo(0.35);
    expect(stats.snapshot().elapsedS).toBeCloseTo(mission.elapsedS);
    expect(perf.pixelRatio).toBe(2);
    expect(ctx.resize).not.toHaveBeenCalled();
    // Repeated visible blur/focus pairs inside Pause or a debrief must not
    // leak resets into subsequent active intervals or change either clock.
    let now = 420_008;
    let active = mission.elapsedS;
    for (const modal of ['pause', 'debrief'] as const) {
      ctx.app.state = modal === 'pause' ? 'pause' : 'dive';
      Object.assign(ctx.discovery.debrief, { isOpen: modal === 'debrief' });
      for (let i = 0; i < 3; i++) {
        win.dispatchEvent(new Event('blur'));
        win.dispatchEvent(new Event('focus'));
        expect(step((now += 60_000))).toMatchObject({ steps: 0, clock: 0 });
        expect(mission.elapsedS).toBeCloseTo(active);
        expect(stats.snapshot().elapsedS).toBeCloseTo(active);
      }
      ctx.app.state = 'dive';
      Object.assign(ctx.discovery.debrief, { isOpen: false });
      expect(step((now += 60_000))).toMatchObject({ steps: 0, clock: 0 });
      expect(step((now += 16))).toMatchObject({ steps: 0, clock: expect.closeTo(0.016) });
      expect(step((now += 16))).toMatchObject({ steps: 1, clock: expect.closeTo(0.016) });
      active += 0.032;
      expect(mission.elapsedS).toBeCloseTo(active);
      expect(stats.snapshot().elapsedS).toBeCloseTo(active);
    }
    // Phone keyboard/share/address-bar interruptions need no visibility event.
    // Pairs before one RAF coalesce; active frames still reach quality sampling.
    ctx.input.touchActive = true;
    for (let i = 0; i < 130; i++) {
      const before = perf.frameMs;
      for (let pair = 0; pair < 3; pair++) {
        win.dispatchEvent(new Event('blur'));
        win.dispatchEvent(new Event('focus'));
      }
      expect(step((now += 5000))).toMatchObject({ steps: 0, clock: 0 });
      expect(perf.frameMs).toBe(before);
      expect(step((now += 50)).clock).toBeCloseTo(0.05);
      active += 0.05;
      expect(mission.elapsedS).toBeCloseTo(active);
      expect(stats.snapshot().elapsedS).toBeCloseTo(active);
    }
    expect(perf.frameMs).toBeGreaterThan(45);
    // Slow only where something was drawn: the machine's own doing, so the resolution goes down.
    for (let i = 0; i < 200; i++) {
      const drawn = frames.length;
      step(now);
      now += frames.length > drawn ? 50 : 17;
    }
    expect(perf.pixelRatio).toBeLessThan(2);
    expect(ctx.resize).toHaveBeenCalled();
    // Camera/UI animation time still advances during frozen frames.
    expect(frames.at(-1)!.elapsed).toBeGreaterThan(1);
  } finally {
    stop();
    mission.dispose();
    input.dispose();
    vi.unstubAllGlobals();
  }
  expect(callbacks.size).toBe(0);
  expect(unlisten).toHaveBeenCalledWith('visibilitychange', listen.mock.calls[0][1]);
  for (const event of ['blur', 'focus']) {
    const handler = addWindowListener.mock.calls.find(([type]) => type === event)![1];
    expect(removeWindowListener).toHaveBeenCalledWith(event, handler);
  }
});

describe('SystemRunner', () => {
  it('discards held keys across pause/Home and removes input listeners before re-entry', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const bus = new EventBus();
    const inputSystem = createInputSystem();
    const ctx = {
      bus,
      canvas: null,
      expose: vi.fn(),
      photoMode: { active: false },
    } as unknown as GameContext;
    try {
      inputSystem.init!(ctx);
      const old = ctx.input;
      old.injectKey('KeyW', true);
      expect(old.sample().throttle).toBe(1);
      bus.emit('app:state', { state: 'pause' });
      bus.emit('app:state', { state: 'dive' });
      expect(old.sample().throttle).toBe(0);
      old.injectKey('KeyW', true);
      inputSystem.frame!['late.input']!({ frozen: true } as FrameState, ctx);
      expect(old.sample().throttle).toBe(0);
      old.injectKey('KeyW', true);
      bus.emit('app:state', { state: 'home' });
      expect(old.sample().throttle).toBe(0);
      inputSystem.dispose!();
      inputSystem.init!(ctx);
      const event = Object.assign(new Event('keydown'), { code: 'KeyW' });
      Object.defineProperty(event, 'target', { value: { closest: () => null } });
      win.dispatchEvent(event);
      expect(old.sample().throttle).toBe(0);
      expect(ctx.input.sample().throttle).toBe(1);
    } finally {
      inputSystem.dispose!();
      vi.unstubAllGlobals();
    }
  });
  it('inits in list order, starts after every init, and runs hooks by stage then list order', () => {
    const log: string[] = [];
    const sys = (name: string, stages: (typeof FRAME_STAGES)[number][]): GameSystem => ({
      name,
      init: () => log.push(`init ${name}`),
      start: () => log.push(`start ${name}`),
      frame: Object.fromEntries(stages.map((s) => [s, () => log.push(`${s} ${name}`)])),
      dispose: () => log.push(`dispose ${name}`),
    });
    const runner = new SystemRunner({} as GameContext);
    runner.init([sys('a', ['render.draw', 'gate.shell']), sys('b', ['gate.shell'])]);
    expect(log.splice(0)).toEqual(['init a', 'init b', 'start a', 'start b']);
    runner.frame({} as FrameState);
    expect(log.splice(0)).toEqual(['gate.shell a', 'gate.shell b', 'render.draw a']);
    expect(runner.order).toEqual(['gate.shell: a', 'gate.shell: b', 'render.draw: a']);
    runner.dispose();
    expect(log).toEqual(['dispose b', 'dispose a']);
  });
});

describe('createSystems', () => {
  const systems = createSystems();
  const names = systems.map((s) => s.name);

  it('has unique names and fresh stateful systems per call', () => {
    expect(new Set(names).size).toBe(names.length);
    const again = createSystems();
    expect(again.find((s) => s.name === 'input')).not.toBe(systems.find((s) => s.name === 'input'));
    expect(again.find((s) => s.name === 'submarine')).not.toBe(
      systems.find((s) => s.name === 'submarine'),
    );
  });

  it('keeps the listener-order constraints from the old main.ts', () => {
    const at = (n: string): number => names.indexOf(n);
    // Power's capture-phase Escape guard before the shell's Escape handler.
    expect(at('power')).toBeLessThan(at('shellKeys'));
    // Settings' capture-phase key handler before the mission router's.
    expect(at('settings')).toBeLessThan(at('mission'));
    // app:state: journal and audio hear the initial `dive` emit; photo does not.
    expect(at('journal')).toBeLessThan(at('shellKeys'));
    expect(at('audio')).toBeLessThan(at('shellKeys'));
  });

  it('uses every frame stage and preserves simulation and HUD dependencies', () => {
    const runner = new SystemRunner({} as GameContext);
    runner.init(systems.map((s) => ({ name: s.name, frame: s.frame })));
    const stages = runner.order.map((e) => e.split(':')[0]);
    // The Line is home's own stage; a dive has every other one.
    expect(new Set([...stages, 'play.line'])).toEqual(new Set(FRAME_STAGES));
    expect(stages).not.toContain('play.line');
    expect(runner.order).toContain('gate.input: inputGate');
    expect(runner.order).toContain('sim.vehicles: submarine');
    expect(runner.order.filter((hook) => hook.startsWith('sim.vehicles:'))).toEqual([
      'sim.vehicles: submarine',
    ]);
    expect(runner.order.indexOf('sim.vehicles: submarine')).toBeLessThan(
      runner.order.indexOf('sim.power: power'),
    );
    expect(runner.order.filter((hook) => hook.startsWith('scan.discovery:'))).toEqual([
      'scan.discovery: discovery',
      'scan.discovery: explore',
    ]);
    expect(runner.order.indexOf('hud.feeds: power')).toBeLessThan(
      runner.order.indexOf('hud.feeds: currents'),
    );
    // Find marks step around the completed HUD, including scan rewards.
    for (const hook of ['hud.draw: hud', 'hud.draw: onboard', 'play.mission: mission'])
      expect(runner.order.indexOf(hook)).toBeLessThan(runner.order.indexOf('render.prepare: ping'));
    // The control cues and sonar still receive this frame's objective before drawing.
    expect(runner.order.indexOf('guide.waypoints: waypoints')).toBeLessThan(
      runner.order.indexOf('hud.draw: onboard'),
    );
    expect(runner.order.indexOf('render.prepare: ping')).toBeLessThan(
      runner.order.indexOf('render.draw: render'),
    );
  });
});

describe('Journal gamepad input through the freeze gate', () => {
  it('opens and closes once per press, preserves frozen piloting and cannot open behind another modal', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ connected: true, index: 0, axes: [0, -1, 0, 0], buttons }],
    });
    try {
      const input = new Input({ storage: null });
      const guide = { isOpen: false, isTop: true };
      const update = vi.fn();
      const ctx = {
        descent: NO_DESCENT,
        app: { state: 'dive' },
        discovery: {
          guide,
          update,
          scanner: { setObjective: vi.fn(), view: { candidateId: null } },
        },
        headlights: { on: true },
        rig: {},
      } as unknown as GameContext;
      const frame = (frozen: boolean): FrameState => {
        const f = {
          sampled: input.sample(),
          frozen,
          realSteps: 1,
          fixedDt: 1 / 60,
          dt: 1 / 60,
        } as FrameState;
        inputGateSystem.frame!['gate.input']!(f, ctx);
        discoverySystem.frame!['scan.discovery']!(f, ctx);
        return f;
      };
      const release = (): void => {
        input.endFrame();
        buttons[14] = { pressed: false, value: 0 };
        input.sample();
      };
      buttons[14] = { pressed: true, value: 1 };
      frame(false);
      expect(update.mock.calls.at(-1)![4]).toMatchObject({ toggleGuide: true, throttle: 1 });
      guide.isOpen = true;
      input.endFrame();
      frame(true);
      expect(update.mock.calls.at(-1)![4]).toBe(FROZEN_INPUT); // holding never closes
      release();
      buttons[14] = { pressed: true, value: 1 };
      const closing = frame(true);
      expect(closing.state).toBe(FROZEN_INPUT);
      expect(closing.steps).toBe(0);
      expect(update.mock.calls.at(-1)![4]).toEqual({ ...FROZEN_INPUT, toggleGuide: true });
      guide.isOpen = false;
      release();
      buttons[14] = { pressed: true, value: 1 };
      frame(true); // a different modal froze the dive
      expect(update.mock.calls.at(-1)![4]).toBe(FROZEN_INPUT);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Home startup capabilities', () => {
  it('keeps menus, Daily, Journal input, performance diagnostics and the Line without simulation stages', () => {
    const home = createHomeSystems();
    const names = home.map((system) => system.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'settings',
        'controls',
        'daily',
        'menuProgress',
        'line',
        'homeSize',
        'quality',
      ]),
    );
    const stages = home.flatMap((system) => Object.keys(system.frame ?? {}));
    expect(stages).toContain('render.draw');
    expect(stages).toContain('late.input');
    expect(
      stages.filter(
        (stage) =>
          stage.startsWith('sim.') || stage.startsWith('env.') || stage.startsWith('play.mission'),
      ),
    ).toEqual([]);
    const diveOnly = [
      'terrain',
      'submarine',
      'atmosphere',
      'landmarks',
      'discovery',
      'power',
      'props',
      'life',
      'mission',
      'photo',
      'audio',
      'explore',
    ];
    expect(names.filter((name) => diveOnly.includes(name))).toEqual([]);
  });
});
