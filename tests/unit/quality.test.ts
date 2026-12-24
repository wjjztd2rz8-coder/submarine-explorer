import { describe, expect, it } from 'vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { DEFAULT_CONFIG, GRAPHICS_TIERS, resolveGraphicsTier } from '../../src/core/Config.js';
import {
  DynamicResolution,
  qualityPixelRatio,
  detectTier,
  readDeviceCaps,
  resolveQuality,
  type DeviceCaps,
} from '../../src/core/Quality.js';
import {
  createQualitySystem,
  dynamicResolutionEnabled,
  type PerfStats,
} from '../../src/app/systems/quality.js';
import { framePace } from '../../src/util/framePace.js';
import type { ShellContext } from '../../src/app/context.js';
import { Save, SETTINGS_STORAGE_KEY } from '../../src/core/Save.js';

const desktop: DeviceCaps = {
  renderer: 'ANGLE (Apple, Apple M2, OpenGL 4.1)',
  vendor: 'Google Inc. (Apple)',
  maxTextureSize: 16384,
  cores: 8,
  memoryGb: 8,
  mobileUa: false,
  touchPrimary: false,
  screenW: 1920,
  screenH: 1080,
  devicePixelRatio: 2,
};
const caps = (over: Partial<DeviceCaps>): DeviceCaps => ({ ...desktop, ...over });
afterEach(() => vi.unstubAllGlobals());

describe('detectTier', () => {
  it('keeps software renderers on low', () => {
    expect(detectTier(caps({ renderer: 'ANGLE (Google, SwiftShader Device)' })).tier).toBe('low');
    expect(detectTier(caps({ renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)' })).tier).toBe('low');
  });

  it('drops tiny GPUs and small machines to low', () => {
    expect(detectTier(caps({ maxTextureSize: 2048 })).tier).toBe('low');
    expect(detectTier(caps({ cores: 2 })).tier).toBe('low');
    expect(detectTier(caps({ memoryGb: 2 })).tier).toBe('low');
  });

  it('puts phones on low unless they have a flagship GPU and memory', () => {
    const phone = { mobileUa: true, touchPrimary: true, screenW: 390, screenH: 844 };
    expect(detectTier(caps({ ...phone, renderer: 'Mali-G52', memoryGb: 4 })).tier).toBe('low');
    expect(
      detectTier(caps({ ...phone, renderer: 'Adreno (TM) 740', memoryGb: 8, cores: 8 })).tier,
    ).toBe('medium');
    expect(
      detectTier(caps({ ...phone, renderer: 'Apple GPU', memoryGb: null, cores: 6 })).tier,
    ).toBe('low');
  });

  it('treats a coarse-pointer, no-hover device as handheld without a mobile UA', () => {
    const tablet = caps({ touchPrimary: true, screenW: 1024, screenH: 1366, cores: 8 });
    expect(detectTier(tablet)).toEqual({ tier: 'medium', reason: 'tablet' });
    expect(detectTier({ ...tablet, cores: 4 }).tier).toBe('low');
  });

  it('gives discrete desktop GPUs high and old Intel low', () => {
    for (const [renderer, tier] of [
      ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', 'low'],
      ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)', 'medium'],
      ['AMD Radeon(TM) RX Vega 10 Graphics', 'medium'],
      ['Radeon RX Vega 56', 'high'],
      ['NVIDIA GeForce MX150', 'medium'],
      ['NVIDIA GeForce 940M', 'medium'],
      ['NVIDIA GeForce GTX 980', 'high'],
      ['NVIDIA GeForce RTX 3070 Laptop GPU', 'high'],
    ])
      expect(detectTier(caps({ renderer, devicePixelRatio: 1 })).tier, renderer).toBe(tier);
    expect(
      detectTier(caps({ renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070)', devicePixelRatio: 1 }))
        .tier,
    ).toBe('high');
    expect(detectTier(caps({ renderer: 'AMD Radeon RX 6800 XT', devicePixelRatio: 1 })).tier).toBe(
      'high',
    );
    expect(detectTier(caps({ renderer: 'Intel(R) HD Graphics 620' })).tier).toBe('low');
    expect(detectTier(desktop).tier).toBe('medium');
    expect(detectTier(caps({ renderer: '', vendor: '' })).tier).toBe('medium');
  });

  it('keeps phone detection stable when the screen rotates', () => {
    for (const [screenW, screenH] of [
      [390, 844],
      [844, 390],
    ]) {
      expect(
        detectTier(caps({ renderer: 'Mali-G52', mobileUa: true, screenW, screenH })).tier,
      ).toBe('low');
    }
  });

  it.each([
    {
      name: 'masked phone GPU',
      renderer: 'WebKit WebGL',
      cores: null,
      memoryGb: null,
      tier: 'low',
    },
    {
      name: 'flagship without optional hints',
      renderer: 'Apple GPU',
      cores: null,
      memoryGb: null,
      tier: 'medium',
    },
    {
      name: 'flagship with little memory',
      renderer: 'Adreno (TM) 740',
      cores: 8,
      memoryGb: 4,
      tier: 'low',
    },
    { name: 'flagship with few cores', renderer: 'Mali-G715', cores: 4, memoryGb: 8, tier: 'low' },
    {
      name: 'desktop GPU on a handheld',
      renderer: 'NVIDIA GeForce RTX 3070',
      cores: 8,
      memoryGb: 8,
      tier: 'low',
    },
  ])('keeps $name on $tier in both phone orientations', ({ renderer, cores, memoryGb, tier }) => {
    for (const [screenW, screenH] of [
      [390, 844],
      [844, 390],
    ]) {
      expect(
        detectTier(caps({ renderer, cores, memoryGb, screenW, screenH, mobileUa: true })).tier,
      ).toBe(tier);
    }
  });
});

describe('resolveQuality', () => {
  const sw = caps({ renderer: 'SwiftShader' });

  it.each(['auto', 'low', 'medium', 'high'] as const)(
    'keeps saved %s separate from URL and device decisions across reloads',
    (setting) => {
      const records = new Map<string, string>();
      const storage = {
        getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => {
          records.set(key, value);
        },
        removeItem: (key: string) => {
          records.delete(key);
        },
      };
      new Save({ config: DEFAULT_CONFIG, storage }).save({ graphicsTier: setting });
      const original = records.get(SETTINGS_STORAGE_KEY);
      for (const device of [sw, caps({ renderer: 'NVIDIA GeForce RTX 4080' })]) {
        const detected = device === sw ? 'low' : 'medium';
        for (const url of [null, 'medium', 'auto', 'bogus']) {
          const restored = new Save({ config: DEFAULT_CONFIG, storage });
          const quality = resolveQuality(url, restored.get().graphicsTier, device);
          const auto = url === 'auto' || (url !== 'medium' && setting === 'auto');
          expect(quality).toMatchObject({
            tier: url === 'medium' ? 'medium' : auto ? detected : setting,
            setting,
            source: url === 'medium' ? 'url' : auto ? 'auto' : 'setting',
            detected: { tier: detected },
            urlForced: url === 'medium' || url === 'auto',
          });
          expect(dynamicResolutionEnabled(null, quality.source)).toBe(url !== 'medium');
          expect(records.get(SETTINGS_STORAGE_KEY)).toBe(original);
        }
      }
    },
  );

  it('uses detection for new players and preserves a saved fixed medium tier', () => {
    expect(DEFAULT_CONFIG.graphicsTier).toBe('auto');
    expect(resolveQuality(null, DEFAULT_CONFIG.graphicsTier, sw)).toMatchObject({
      tier: 'low',
      source: 'auto',
      detected: { tier: 'low' },
    });
    expect(resolveQuality(null, DEFAULT_CONFIG.graphicsTier, desktop)).toMatchObject({
      tier: 'medium',
      source: 'auto',
    });
    expect(resolveQuality(null, 'medium', sw)).toMatchObject({
      tier: 'medium',
      source: 'setting',
      detected: { tier: 'low' },
    });
  });

  it('lets ?tier= beat the setting, and ?tier=auto force detection', () => {
    expect(resolveQuality('high', 'low', sw)).toMatchObject({ tier: 'high', source: 'url' });
    // The removed Ultra tier is not a valid URL value any more.
    expect(resolveQuality('ultra', 'high', sw)).toMatchObject({ tier: 'high', source: 'setting' });
    expect(resolveQuality('auto', 'high', sw)).toMatchObject({ tier: 'low', source: 'auto' });
    // Both URL overrides make a saved-tier change unappliable by reloading.
    expect(resolveQuality('auto', 'high', sw).urlForced).toBe(true);
    expect(resolveQuality('high', 'low', sw).urlForced).toBe(true);
    expect(resolveQuality(null, 'high', sw).urlForced).toBe(false);
    expect(resolveQuality(null, 'auto', sw).urlForced).toBe(false);
    expect(resolveQuality('bogus', 'high', sw)).toMatchObject({ tier: 'high', source: 'setting' });
  });

  it.each(['low', 'medium', 'high', 'auto'] as const)(
    'ignores ?tier=ultra with saved %s, including reload availability',
    (setting) => {
      expect(resolveQuality('ultra', setting, sw)).toEqual(resolveQuality(null, setting, sw));
      expect(resolveQuality('ultra', setting, sw).urlForced).toBe(false);
    },
  );

  it('detects when the setting is auto', () => {
    expect(resolveQuality(null, 'auto', sw)).toMatchObject({
      tier: 'low',
      source: 'auto',
      reason: 'software renderer',
    });
  });

  it('starts one tier lower where the last one was too slow, unless the player chose', () => {
    const xe = caps({ renderer: 'Intel(R) Iris(R) Xe Graphics', devicePixelRatio: 1 });
    expect(resolveQuality(null, 'auto', xe, 'medium')).toMatchObject({
      tier: 'low',
      reason: 'medium was too slow here',
    });
    expect(resolveQuality(null, 'auto', xe, 'high').tier).toBe('medium');
    expect(resolveQuality(null, 'medium', xe, 'medium').tier).toBe('medium');
    expect(resolveQuality(null, 'auto', sw, 'low').tier).toBe('low');
  });

  it('keeps resolveGraphicsTier for the three fixed tiers', () => {
    for (const tier of GRAPHICS_TIERS) expect(resolveGraphicsTier(tier)).toBe(tier);
    expect(resolveGraphicsTier('auto')).toBe('medium');
    expect(resolveGraphicsTier(null, 'high')).toBe('high');
  });
});

describe('readDeviceCaps', () => {
  it.each(['ua', 'coarse-pointer', 'client-hints'])(
    'reads a low-end phone through %s hints without changing its tier on rotation',
    (source) => {
      vi.stubGlobal('navigator', {
        userAgent: source === 'ua' ? 'Mozilla/5.0 (Linux; Android 12) Mobile' : 'desktop',
        userAgentData: { mobile: source === 'client-hints' },
        maxTouchPoints: source === 'coarse-pointer' ? 5 : 0,
        hardwareConcurrency: 4,
        deviceMemory: 4,
      });
      const gl = {
        MAX_TEXTURE_SIZE: 1,
        RENDERER: 2,
        VENDOR: 3,
        getExtension: () => null,
        getParameter: (p: number) => ({ 1: 8192, 2: 'Mali-G52', 3: 'ARM' })[p],
      };
      for (const [width, height] of [
        [390, 844],
        [844, 390],
      ]) {
        vi.stubGlobal('window', {
          screen: { width, height },
          devicePixelRatio: 3,
          matchMedia: () => ({ matches: source === 'coarse-pointer' }),
        });
        const snapshot = readDeviceCaps(gl);
        expect(snapshot.renderer).toBe('Mali-G52');
        expect(snapshot.screenW).toBe(width);
        expect(snapshot.screenH).toBe(height);
        expect(resolveQuality(null, 'auto', snapshot)).toMatchObject({
          tier: 'low',
          source: 'auto',
        });
      }
    },
  );

  it('recognises desktop-UA iPadOS and falls back when GPU information is locked down', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit Safari',
      maxTouchPoints: 5,
      hardwareConcurrency: 4,
    });
    vi.stubGlobal('window', {
      screen: { width: 1024, height: 1366 },
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: true }),
    });
    const device = readDeviceCaps({
      MAX_TEXTURE_SIZE: 1,
      RENDERER: 2,
      VENDOR: 3,
      getExtension: () => {
        throw new Error('locked down');
      },
      getParameter: () => 0,
    });
    expect(device).toMatchObject({
      renderer: '',
      mobileUa: true,
      touchPrimary: true,
      memoryGb: null,
    });
    expect(detectTier(device)).toEqual({ tier: 'low', reason: 'small tablet' });
  });

  it('never throws without a context or a DOM', () => {
    const c = readDeviceCaps(null);
    expect(c.renderer).toBe('');
    expect(c.maxTextureSize).toBe(0);
    expect(typeof c.mobileUa).toBe('boolean');
  });

  it('prefers the unmasked renderer string', () => {
    const gl = {
      MAX_TEXTURE_SIZE: 1,
      RENDERER: 2,
      VENDOR: 3,
      getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' ? {} : null),
      getParameter: (p: number) =>
        ({ 1: 8192, 2: 'masked', 3: 'masked', 0x9245: 'NVIDIA', 0x9246: 'RTX 3060' })[p],
    };
    expect(readDeviceCaps(gl)).toMatchObject({
      renderer: 'RTX 3060',
      vendor: 'NVIDIA',
      maxTextureSize: 8192,
    });
  });
});

describe('DynamicResolution', () => {
  const cfg = DEFAULT_CONFIG.quality.dynamicResolution;
  const run = (dr: DynamicResolution, ms: number, seconds: number): number[] => {
    const changes: number[] = [];
    for (let t = 0; t < seconds * 1000; t += ms) {
      const r = dr.update(ms);
      if (r !== null) changes.push(r);
    }
    return changes;
  };

  it('holds the ratio while frames are on budget', () => {
    const dr = new DynamicResolution(cfg, 2);
    expect(run(dr, 16.7, 20)).toEqual([]);
    expect(dr.pixelRatio).toBe(2);
  });

  it('steps down under load, not below the floor, and back up with headroom', () => {
    const dr = new DynamicResolution(cfg, 2);
    const down = run(dr, 40, 30);
    // Far over budget: two steps at once.
    expect(down[0]).toBe(2 - 2 * cfg.step);
    expect(dr.pixelRatio).toBe(cfg.minPixelRatio);
    const up = run(dr, 8, 120);
    expect(up.length).toBeGreaterThan(0);
    expect(dr.pixelRatio).toBe(2);
  });

  it('climbs back to full resolution at a vsync-capped 60 fps after a load hitch', () => {
    // Regression guard (owner phone 2026-11-08): a 60 Hz phone never reported
    // the old 12.7 ms headroom, so one hitch left it blurry for the whole dive.
    const dr = new DynamicResolution(cfg, 2);
    run(dr, 35, 4);
    expect(dr.pixelRatio).toBeLessThan(2);
    run(dr, 1000 / 60, 60);
    expect(dr.pixelRatio).toBe(2);
  });

  it('does not take the end of the loading for the price of the dive', () => {
    const dr = new DynamicResolution(cfg, 2);
    dr.settle();
    run(dr, 35, 3.5);
    run(dr, 1000 / 60, 4);
    expect(dr.pixelRatio).toBe(2);
    run(dr, 35, 4);
    expect(dr.pixelRatio).toBeLessThan(2);
  });

  it('is not fooled by a stall now and then', () => {
    const dr = new DynamicResolution(cfg, 1.5);
    for (let i = 0; i < 60 * 60; i++)
      expect(dr.update(i % 180 === 90 ? 240 : 1000 / 60)).toBeNull();
  });

  it('draws three quarters where one pixel per CSS pixel is all there is, never less', () => {
    const dr = new DynamicResolution(cfg, 1);
    expect(run(dr, 1000 / 30, 5)).toEqual([0.75]);
    expect(run(dr, 1000 / 30, 60)).toEqual([]);
    const fast = new DynamicResolution(cfg, 1);
    run(fast, 1000 / 120, 5);
    expect(run(fast, 1000 / 90, 30)).toEqual([]);
  });

  it('never drops below one pixel per CSS pixel on a dense screen', () => {
    const dr = new DynamicResolution(cfg, 3);
    run(dr, 60, 60);
    expect(dr.pixelRatio).toBe(1);
  });

  // The hysteresis cases below need room under a ratio of 1, so they use a lower floor.
  const lowFloor = { ...cfg, minPixelRatio: 0.5 };

  it('settles on a stable ratio-dependent workload instead of cycling', () => {
    // 25 ms at ratio 1, 8.5 ms at 0.75: a stable, ratio-dependent workload.
    const dr = new DynamicResolution(lowFloor, 1);
    const cost = (r: number): number => 25 * (r > 0.9 ? 1 : 0.34);
    const changes: number[] = [];
    for (let t = 0; t < 3600 * 1000;) {
      const ms = cost(dr.pixelRatio);
      t += ms;
      const r = dr.update(ms);
      if (r !== null) changes.push(r);
    }
    expect(changes.length).toBeLessThanOrEqual(3);
    expect(dr.pixelRatio).toBeLessThan(1);
  });

  it('gives a ratio up after two failures, however the view swings', () => {
    // Regression (owner Mac 2026-12-24): a heavy wreck and open water by turns, for ever up and down.
    const dr = new DynamicResolution(cfg, 1.5);
    let changes = 0;
    for (let i = 0; i < 40 * 1800; i++) {
      const heavy = Math.floor(i / 1800) % 2 === 0 && dr.pixelRatio > 1.3;
      if (dr.update(heavy ? 25 : 1000 / 60) !== null) changes++;
    }
    expect(changes).toBe(3);
    expect(dr.pixelRatio).toBe(1.25);
  });

  /** A 120 Hz screen: frames end on its beat. `full` is the unsynced cost at the top ratio. */
  const at120 = (dr: DynamicResolution, full: number, seconds: number): number[] => {
    const changes: number[] = [];
    let done = 0;
    let shown = 0;
    for (let t = 0; t < seconds * 1000;) {
      done = Math.max(done, t) + full * (0.3 + 0.7 * (dr.pixelRatio / dr.maxRatio) ** 2);
      const next = Math.max(shown + 1, Math.ceil(done / (1000 / 120)));
      const ms = ((next - shown) * 1000) / 120;
      shown = next;
      t += ms;
      const r = dr.update(ms);
      if (r !== null) changes.push(r);
    }
    return changes;
  };

  it('spends a little resolution to reach 120 fps on a 120 Hz display, then settles', () => {
    const dr = new DynamicResolution(cfg, 1.5);
    at120(dr, 5, 5);
    const changes = at120(dr, 10.5, 1200);
    expect(changes[0]).toBe(1.25);
    expect(dr.pixelRatio).toBeGreaterThanOrEqual(1.2);
    expect(dr.frameMs).toBeLessThan(9);
    expect(changes.length).toBeLessThanOrEqual(4);
  });

  it('does not take a jittery 60 Hz clock for a fast screen', () => {
    const dr = new DynamicResolution(cfg, 1.5);
    const changes: number[] = [];
    // Safari: steady 60 fps, each timestamp up to 5 ms early or late.
    let last = 0;
    for (let i = 1; i < 60 * 120; i++) {
      const at = i * (1000 / 60) + 5 * Math.sin(i * 2.4) * Math.cos(i * 0.7);
      const next = dr.update(at - last);
      last = at;
      if (next !== null) changes.push(next);
    }
    expect(changes).toEqual([]);
  });

  it('keeps full resolution at 60 fps when 120 is out of reach', () => {
    const dr = new DynamicResolution(cfg, 1.5);
    at120(dr, 5, 5);
    const changes = at120(dr, 16, 1200);
    expect(dr.pixelRatio).toBe(1.5);
    expect(changes.length).toBeLessThanOrEqual(8);
  });

  it('ignores hidden-tab gaps', () => {
    const dr = new DynamicResolution(cfg, 1);
    expect(dr.update(5000)).toBeNull();
    expect(dr.frameMs).toBe(0);
  });

  it.each([
    [1.874, 0.504],
    [1.875, 0.505],
  ])('stays within DPR %f and floor %f after down/up steps', (ceiling, floor) => {
    const dr = new DynamicResolution({ ...cfg, minPixelRatio: floor }, ceiling);
    const down = run(dr, 40, 30);
    expect(down.every((r) => r >= floor && r <= ceiling)).toBe(true);
    expect(dr.pixelRatio).toBe(floor);
    const up = run(dr, 8, 120);
    expect(up.every((r) => r >= floor && r <= ceiling)).toBe(true);
    expect(dr.pixelRatio).toBe(ceiling);
  });

  it('is on for every player, and off for ?tier=, unless ?dynres= says otherwise', () => {
    expect(dynamicResolutionEnabled(null, 'setting')).toBe(true);
    expect(dynamicResolutionEnabled(null, 'url')).toBe(false);
    expect(dynamicResolutionEnabled(null, 'auto')).toBe(true);
    expect(dynamicResolutionEnabled('0', 'auto')).toBe(false);
    expect(dynamicResolutionEnabled('1', 'url')).toBe(true);
  });

  it('caps pixel ratio per tier', () => {
    const t = DEFAULT_CONFIG.quality.tiers;
    expect([t.low.maxPixelRatio, t.medium.maxPixelRatio, t.high.maxPixelRatio]).toEqual([
      1, 1.5, 1.75,
    ]);
  });
});

describe('frame quality sampling', () => {
  beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: remember }));
  const remember = vi.fn();

  function setup() {
    const doc = { hidden: false, hasFocus: () => true };
    vi.stubGlobal('document', doc);
    let perf!: PerfStats;
    const resize = vi.fn();
    const canvas = vi.fn();
    const ctx = {
      config: DEFAULT_CONFIG,
      quality: { source: 'auto' },
      params: new URLSearchParams(),
      renderer: {
        getPixelRatio: () => 2,
        setPixelRatio: canvas,
      },
      resize,
      expose: (values: { perf: PerfStats }) => {
        perf = values.perf;
      },
    } as unknown as ShellContext;
    const quality = createQualitySystem();
    quality.init!(ctx);
    const f = (nowMs: number, flags = {}) => ({ nowMs, frozen: false, ...flags });
    const early = (nowMs: number, flags = {}) =>
      quality.frame!['gate.shell']!(f(nowMs, flags), ctx);
    const late = (nowMs: number, flags = {}) => quality.frame!['late.perf']!(f(nowMs, flags), ctx);
    const frame = (nowMs: number, flags = {}) => {
      early(nowMs, flags);
      late(nowMs, flags);
    };
    frame(0);
    frame(16);
    return { doc, perf, resize, canvas, frame, early, late };
  }

  // Regression: the cutoff discarded phone stalls, while an unbounded sample would swamp the EMA.
  it.each([250, 300, 5000])('counts a %i ms stall as a bounded sample and recovers', (gap) => {
    const { perf, resize, frame } = setup();
    expect(perf.frameMs).toBe(16);
    frame(16 + gap);
    expect(perf.frameMs).toBeCloseTo(39.4);
    expect(resize).not.toHaveBeenCalled();
    frame(32 + gap);
    expect(perf.frameMs).toBeCloseTo(37.06);
  });

  // Regression: accepting stalls only in telemetry still leaves dynamic resolution blind to load.
  it('lowers resolution when active frames repeatedly stall above the old cutoff', () => {
    framePace.release();
    framePace.held.reset();
    const page = setup();
    const { perf, resize, canvas } = page;
    play(page, 16, 20, (at, drew) => at + (drew ? 500 : BEAT));
    expect(perf.frameMs).toBeGreaterThan(240);
    expect(perf.frameMs).toBeLessThanOrEqual(250);
    expect(perf.pixelRatio).toBeLessThan(perf.maxPixelRatio);
    expect(perf.pixelRatio).toBeGreaterThanOrEqual(
      DEFAULT_CONFIG.quality.dynamicResolution.minPixelRatio,
    );
    expect(resize).toHaveBeenCalled();
    // Resizing the canvas clears it: a black flash. Only the scene's own target may change.
    expect(canvas).not.toHaveBeenCalled();
  });

  /** The page at 60 Hz: `next` says when the refresh after one at `at` comes, `drew` or not. */
  function play(page: ReturnType<typeof setup>, from: number, s: number, next: Next) {
    const drawn: number[] = [];
    let at = from;
    while (at < from + s * 1000) {
      const drew = framePace.draws(at);
      if (drew) {
        drawn.push(at);
        page.frame(at);
      }
      at = next(at, drew);
    }
    return { at, drawn, gaps: drawn.slice(1).map((t, i) => t - drawn[i]!) };
  }
  type Next = (at: number, drew: boolean) => number;
  const BEAT = 1000 / 60;
  const every =
    (beats: number): Next =>
    (at) =>
      at + BEAT * beats;

  it('leaves everything as it is while the system holds the page at 30, 20 and 60 again', () => {
    remember.mockClear();
    framePace.release();
    framePace.held.reset();
    const page = setup();
    let { at } = play(page, 1000, 10, every(1));
    for (const beats of [2, 3]) {
      const spell = play(page, at, 40, every(beats));
      at = spell.at;
      expect(page.perf.heldBack).toBe(true);
      expect(page.perf.pixelRatio).toBe(2);
      // A few refreshes left out to find out, then none.
      expect(spell.gaps.filter((g) => g > BEAT * (beats + 0.5)).length).toBeLessThanOrEqual(6);
    }
    const after = play(page, at, 10, every(1));
    expect(Math.max(...after.gaps)).toBeLessThan(BEAT * 1.5);
    expect(page.perf).toMatchObject({ heldBack: false, pixelRatio: 2 });
    expect(remember).not.toHaveBeenCalled();
  });

  it('restores the picture and the rate when a slow machine turns out to be held back', () => {
    framePace.release();
    framePace.held.reset();
    const page = setup();
    let { at } = play(page, 1000, 10, every(1));
    at = play(page, at, 20, (t, drew) => t + (drew ? 2 : 1) * BEAT).at;
    expect(page.perf.pixelRatio).toBeLessThan(2);
    at = play(page, at, 30, every(2)).at;
    expect(page.perf).toMatchObject({ heldBack: true, pixelRatio: 2 });
    expect(framePace.every).toBe(1);
  });

  it('helps a truly weak machine at an uneven 35 to 40, and remembers it only when certain', () => {
    remember.mockClear();
    framePace.release();
    framePace.held.reset();
    const page = setup();
    let { at } = play(page, 1000, 10, every(1));
    let n = 0;
    /** Two or one refreshes for a drawn frame by turns, never late after an empty one. */
    const weak: Next = (t, drew) => t + (drew && n++ % 3 ? 2 : 1) * BEAT;
    page.doc.hasFocus = () => false;
    const slow = play(page, at, 40, weak);
    at = slow.at;
    expect(page.perf.heldBack).toBe(false);
    expect(page.perf.pixelRatio).toBe(1);
    expect(framePace.every).toBe(2);
    expect(remember).not.toHaveBeenCalled();
    page.doc.hasFocus = () => true;
    play(page, at, 30, weak);
    expect(remember).toHaveBeenCalled();
  });

  it('knows a very slow machine although its queued pictures delay the next refresh too', () => {
    framePace.release();
    framePace.held.reset();
    const page = setup();
    let queued = 0;
    play(page, 1000, 30, (t, drew) => {
      queued = drew ? Math.min(3, queued + 1) : queued - 1;
      return t + (queued > 0 ? 6 : 1) * BEAT;
    });
    expect(page.perf.heldBack).toBe(false);
    expect(page.perf.pixelRatio).toBe(1);
  });

  it('changes resolution only before a frame is drawn, never after', () => {
    const { resize, late, early } = setup();
    let now = 16;
    for (let i = 0; i < 400; i++) late((now += 40));
    expect(resize).not.toHaveBeenCalled();
    early(now);
    expect(resize).toHaveBeenCalledTimes(1);
  });

  // Regression: capped hidden/frozen/resume gaps must not pollute either average or lower resolution.
  it.each(['hidden', 'frozen', 'resumeFrame'])(
    'excludes %s intervals and starts timing from the last skipped frame',
    (interruption) => {
      const { doc, perf, resize, frame } = setup();
      let now = 16;
      doc.hidden = interruption === 'hidden';
      const flags = { [interruption]: true };
      for (const gap of [8, ...Array<number>(40).fill(5000)]) {
        frame((now += gap), flags);
        expect(perf.frameMs).toBe(16);
        expect(perf.resolutionScale).toBe(1);
      }
      doc.hidden = false;
      frame((now += 5000), { resumeFrame: true });
      expect(perf.frameMs).toBe(16);
      frame(now + 16);
      expect(perf.frameMs).toBe(16);
      expect(resize).not.toHaveBeenCalled();
    },
  );
});
it('caps desktop tiers independently while preserving every handheld tier', () => {
  for (const [tier, expected] of [
    ['low', 1],
    ['medium', 1.5],
    ['high', 1.75],
  ] as const) {
    expect(qualityPixelRatio(tier, desktop, DEFAULT_CONFIG.quality)).toBe(expected);
    for (const hints of [{ touchPrimary: true }, { mobileUa: true }]) {
      expect(
        qualityPixelRatio(tier, caps({ ...hints, devicePixelRatio: 3 }), DEFAULT_CONFIG.quality),
      ).toBe(2);
    }
    expect(qualityPixelRatio(tier, caps({ devicePixelRatio: 0.8 }), DEFAULT_CONFIG.quality)).toBe(
      0.8,
    );
    const dr = new DynamicResolution(DEFAULT_CONFIG.quality.dynamicResolution, expected);
    for (let i = 0; i < 10000; i++) dr.update(i < 1000 ? 40 : 8);
    expect(dr.pixelRatio).toBe(expected);
  }
});

it('defaults Retina discrete desktops to medium while respecting saved tiers and weaker detection', () => {
  const retina = caps({ renderer: 'Apple M4 Pro' });
  expect(resolveQuality(null, 'auto', retina).tier).toBe('medium');
  expect(resolveQuality(null, 'auto', { ...retina, renderer: 'Intel HD Graphics 620' }).tier).toBe(
    'low',
  );
  for (const tier of GRAPHICS_TIERS) expect(resolveQuality(null, tier, retina).tier).toBe(tier);
  expect(resolveQuality('high', 'auto', retina).tier).toBe('high');
});
