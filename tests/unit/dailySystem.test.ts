import { Submarine } from '../../src/sub/Submarine.js';
import { Power } from '../../src/game/Power.js';
import { resolveEffective } from '../../src/game/EffectiveSettings.js';
import { modesSystem } from '../../src/app/systems/modes.js';
import { afterEach, expect, it, vi } from 'vitest';
import { makeConfig } from '../../src/core/Config.js';
import { ProgressSave, Save } from '../../src/core/Save.js';
import { createDailySystem } from '../../src/app/systems/daily.js';
import type { GameContext } from '../../src/app/context.js';
import { dailyDive, dailyRatingKey } from '../../src/game/Daily.js';
import { DailySave } from '../../src/game/DailySave.js';
import { Progress } from '../../src/game/Progress.js';
import { EventBus } from '../../src/core/EventBus.js';
import { createProgressSystem } from '../../src/app/systems/progress.js';
import { Scene, Vector3 } from 'three';
import { shellUrl } from '../../src/util/navigation.js';

vi.mock('../../src/game/Mission.js', async (original) => ({
  ...(await original<typeof import('../../src/game/Mission.js')>()),
  loadMissionSummaries: async () => [
    { id: 'shallow', tile: 'shallow', title: 'Shallow', depthM: 125 },
    { id: 'deep', tile: 'deep', title: 'Deep', depthM: 3800 },
  ],
}));

const missionsLoaded = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
/** Press the Daily entry as last offered; the address it asks for. */
const launchDaily = (ctx: GameContext): URL => {
  const [label, go] = vi.mocked(ctx.line!.setDaily).mock.calls.at(-1)!;
  expect(label).toBeTruthy();
  go!();
  return new URL(vi.mocked(ctx.launch).mock.calls.at(-1)![0]);
};

function setup(lowLight = false, href = 'http://localhost/', includeDeep = false) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-01T23:59:59Z'));
  vi.stubGlobal('window', {
    setInterval,
    clearInterval,
    location: { href },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const config = makeConfig();
  const save = new Save({ config, storage: null });
  const progress = new Progress(new ProgressSave(null));
  progress.award('primary', 'funding');
  progress.award('primary', 'more-funding');
  progress.award('rating', 'funding/1');
  const setPreset = vi.fn();
  const ctx = {
    config,
    save,
    progress,
    settings: save.get(),
    route: null,
    bus: new EventBus(),
    sub: { setConfig: vi.fn() },
    power: { setConfig: vi.fn(), setEnabled: vi.fn() },
    waypoints: { setVisualHints: vi.fn() },
    sonar: { setSensorRange: vi.fn() },
    discovery: { pois: [], ready: Promise.resolve(), scanner: { setConfig: vi.fn() } },
    baseScanRadii: new Map(),
    index: [{ id: 'shallow' }, ...(includeDeep ? [{ id: 'deep' }] : [])],
    daily: lowLight ? { ...dailyDive('2026-10-01', ['shallow'])!, modifier: 'low-light' } : null,
    dailySave: new DailySave(null),
    line: { setDaily: vi.fn() },
    launch: vi.fn(),
    presets: { setCurrentMode: vi.fn() },
    hud: { setCurrentMode: vi.fn(), root: { querySelector: () => null } },
    headlights: { setPreset },
    terrain: {
      widthM: 10000,
      depthM: 10000,
      sampleHeight: () => -500,
      getNormal: (_x: number, _z: number, out = new Vector3()) => out.set(0, 1, 0),
    },
    scene: new Scene(),
    tier: 'low',
    rig: { chaseRadius: 100, setConfig: vi.fn() },
    shellBaseHref: () => shellUrl(window.location.href),
    expose: vi.fn(),
  } as unknown as GameContext;
  ctx.effective = resolveEffective(ctx.settings, ctx.settings.gameplayMode, ctx.daily, config);
  modesSystem.init?.(ctx);
  modesSystem.start?.(ctx);
  const purchases = createProgressSystem();
  purchases.init?.(ctx);
  const offPurchase = () => {
    purchases.dispose?.();
    modesSystem.dispose?.();
  };
  const system = createDailySystem();
  system.start?.(ctx);
  return { ctx, system, offPurchase, setPreset };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('offers the Daily on the Line and keeps touch and quality when it launches', async () => {
  const { ctx, system, offPurchase } = setup(
    false,
    'http://localhost/submarine-explorer/?touch=1&tier=low&tile=old&poi=bow',
  );
  try {
    await missionsLoaded();
    const url = launchDaily(ctx);
    expect(url.pathname).toBe('/submarine-explorer/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      mission: 'shallow',
      tier: 'low',
      touch: '1',
      daily: '2026-10-01',
    });
  } finally {
    system.dispose?.();
    offPurchase();
  }
});
it('rolls the Daily over at midnight without mutating the active dive, and disposes its refresh', async () => {
  const { ctx, system, offPurchase } = setup(true);
  try {
    await missionsLoaded();
    const original = structuredClone(ctx.daily);
    const offer = vi.mocked(ctx.line!.setDaily);
    const before = offer.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    expect(offer).toHaveBeenCalledTimes(before + 1);
    expect(launchDaily(ctx).searchParams.get('daily')).toBe('2026-10-02');
    expect(ctx.daily).toEqual(original);
    system.dispose?.();
    expect(vi.getTimerCount()).toBe(0);
    offer.mockClear();
    expect(ctx.progress.selectCosmetic('paint', 'stock')).toBe(true);
    ctx.save.setGameplayMode('realistic');
    expect(offer).not.toHaveBeenCalled();
  } finally {
    system.dispose?.();
    offPurchase();
  }
});
it('keeps the Daily selection through mode changes', async () => {
  const { ctx, system, offPurchase } = setup(true, 'http://localhost/', true);
  try {
    await missionsLoaded();
    const active = structuredClone(ctx.daily);
    const offer = vi.mocked(ctx.line!.setDaily);
    expect(launchDaily(ctx).searchParams.get('mission')).toBe('deep');
    offer.mockClear();
    ctx.save.setGameplayMode('realistic');
    ctx.save.setGameplayMode('arcade');
    expect(offer).not.toHaveBeenCalled();
    // The clock, not the mode, chooses tomorrow's site.
    vi.advanceTimersByTime(30_000);
    expect(launchDaily(ctx).searchParams.get('mission')).toBe('shallow');
    expect(ctx.daily).toEqual(active);
  } finally {
    system.dispose?.();
    offPurchase();
  }
});
it('preserves Daily Low light after live settings and cosmetic choices and unsubscribes enforcement', () => {
  const { ctx, system, offPurchase, setPreset } = setup(true);
  try {
    ctx.save.setGameplayMode('realistic');
    ctx.save.setGameplayMode('arcade');
    expect(setPreset).toHaveBeenLastCalledWith(ctx.effective.light);
    expect(ctx.effective.light.intensity).toBe(ctx.config.lightPresets.realistic.intensity);
    expect(ctx.progress.selectCosmetic('paint', 'stock')).toBe(true);
    expect(setPreset).toHaveBeenLastCalledWith(ctx.effective.light);
    expect(ctx.effective.light.intensity).toBe(ctx.config.lightPresets.realistic.intensity);
    expect(ctx.save.get().gameplayBaseMode).toBe('arcade');
    system.dispose?.();
    modesSystem.dispose?.();
    setPreset.mockClear();
    ctx.save.setGameplayMode('realistic');
    expect(setPreset).not.toHaveBeenCalled();
    ctx.save.setGameplayMode('arcade');
    expect(ctx.progress.selectCosmetic('paint', 'stock')).toBe(true);
    expect(setPreset).not.toHaveBeenCalled();
  } finally {
    system.dispose?.();
    offPurchase();
  }
});

it('awards one dated Daily primary reward and preserves ordinary mission rewards through mode edits', () => {
  const { ctx, system, offPurchase } = setup(true);
  try {
    const key = dailyRatingKey(ctx.daily!);
    const initial = ctx.progress.points;
    ctx.bus.emit('mission:started', { missionId: 'shallow', tileId: 'shallow' });
    ctx.save.setGameplayMode('realistic');
    ctx.bus.emit('mission:primaryComplete', { missionId: 'shallow', completed: 1, total: 1 });
    expect(ctx.progress.snapshot().awarded).toContain(`primary:${key}`);
    expect(ctx.progress.snapshot().awarded).not.toContain('primary:shallow');
    ctx.save.setGameplayMode('arcade');
    const rating = ctx.progress.finish(key, [{ primary: true, complete: true }]);
    expect(rating).toEqual({ stars: 3, best: 3, points: 0 });
    expect(ctx.progress.points - initial).toBe(0);
    ctx.bus.emit('mission:restart', { missionId: 'shallow' });
    ctx.bus.emit('mission:primaryComplete', { missionId: 'shallow', completed: 1, total: 1 });
    ctx.progress.finish(key, [{ primary: true, complete: true }]);
    expect(ctx.progress.points - initial).toBe(0);
    ctx.daily = null;
    ctx.bus.emit('mission:primaryComplete', { missionId: 'shallow', completed: 2, total: 2 });
    expect(ctx.progress.points - initial).toBe(0);
    expect(ctx.progress.snapshot().awarded).toContain('primary:shallow');
  } finally {
    system.dispose?.();
    offPurchase();
  }
});

it('imports an existing earned Daily streak on startup without granting new cosmetics or losing it after reset', () => {
  const { ctx, system, offPurchase } = setup();
  try {
    system.dispose?.();
    for (const date of ['2026-09-29', '2026-09-30', '2026-10-01']) ctx.dailySave.complete(date);
    const points = ctx.progress.points;
    system.start?.(ctx);
    expect(ctx.progress.selectCosmetic('paint', 'silver')).toBe(false);
    expect(ctx.progress.selectCosmetic('trim', 'blue')).toBe(false);
    expect(ctx.progress.points).toBe(points);
    expect(ctx.progress.snapshot().dailyBestStreak).toBe(3);
    ctx.dailySave.complete('2026-10-03');
    ctx.progress.recordDailyStreak(ctx.dailySave.get().streak);
    expect(ctx.progress.snapshot().dailyBestStreak).toBe(3);
  } finally {
    system.dispose?.();
    offPurchase();
  }
});

it.each(['calm', 'strong-currents', 'low-light'] as const)(
  '%s: live settings and cosmetic choices preserve the loaded hull, pose, supplies and T speed without compounding',
  (modifier) => {
    const { ctx, system, offPurchase, setPreset } = setup(true);
    try {
      ctx.daily!.modifier = modifier;
      ctx.effective = resolveEffective(ctx.save.get(), 'arcade', ctx.daily, ctx.config);
      const pristine = structuredClone(ctx.config);
      const sub = new Submarine(ctx.effective.submarine, {
        sampleHeight: () => -1000,
        getNormal: (_x, _z, out = new Vector3()) => out.set(0, 1, 0),
      });
      ctx.sub = sub;
      sub.setHullClass('A');
      sub.reset(10, -120, 20, 0.7);
      sub.setSimSpeed(3);
      const power = new Power(ctx.effective.power, true);
      power.setLevels(0.7, 0.6);
      ctx.power = power;
      ctx.discovery.pois = [{ id: 'target', radius: 100 }] as GameContext['discovery']['pois'];
      ctx.baseScanRadii.set('target', 100);
      for (let i = 0; i < 10; i++) {
        ctx.save.setGameplayMode('realistic');
        ctx.save.setGameplayOption('currents', 'realistic');
        ctx.save.setGameplayMode('arcade');
        ctx.save.setGameplayOption('batteryOxygen', true);
        expect(ctx.effective.currentMode).toBe(modifier === 'strong-currents' ? 'strong' : 'off');
        expect(ctx.discovery.pois[0].radius).toBe(120);
        expect(sub.position.toArray()).toEqual([10, -120, 20]);
        expect(sub.yaw).toBe(0.7);
        expect(sub.getState().hullClass).toBe('A');
        expect(sub.getState().ratedDepth).toBe(ctx.config.submarine.hullClasses.A.ratedDepth);
        expect(sub.simSpeed).toBe(3);
        expect(power.state.battery).toBe(0.7);
        expect(power.state.oxygen).toBe(0.6);
      }
      expect(ctx.progress.selectCosmetic('paint', 'stock')).toBe(true);
      const expectedLight =
        ctx.config.lightPresets[modifier === 'low-light' ? 'realistic' : 'enhanced'];
      expect(setPreset).toHaveBeenLastCalledWith({
        ...expectedLight,
        distance: expectedLight.distance * 1.3,
        angleDeg: expectedLight.angleDeg + 8,
      });
      ctx.save.setGameplayMode('realistic');
      ctx.save.setGameplayMode('arcade');
      expect(ctx.effective.light.distance).toBeCloseTo(expectedLight.distance * 1.3);
      expect(ctx.config).toEqual(pristine);
      expect(sub.simSpeed).toBe(3);
      expect(sub.getState().hullClass).toBe('A');
      expect(ctx.save.get().gameplay.currents).toBe('off');
      expect(ctx.save.get().gameplayBaseMode).toBe('arcade');
    } finally {
      system.dispose?.();
      offPurchase();
    }
  },
);
