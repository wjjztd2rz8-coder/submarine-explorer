import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_DESCENT } from '../../src/app/systems/descent.js';
import { AudioEngine, peakCurve } from '../../src/audio/AudioEngine.js';
import { AudioSystem } from '../../src/audio/AudioSystem.js';
import * as cues from '../../src/audio/Cues.js';
import { AmbientBeds, ThrusterLoop } from '../../src/audio/Loops.js';
import { AmbientScore } from '../../src/audio/Score.js';
import { MachineLoop, Soundscape, mechanicalCue } from '../../src/audio/Soundscape.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { EventBus } from '../../src/core/EventBus.js';
import { Save } from '../../src/core/Save.js';
import { CaptionBus, type AudioFrameInput } from '../../src/audio/events.js';
import { audioSystem } from '../../src/app/systems/audio.js';
import { shellSystem } from '../../src/app/systems/shell.js';
import type { GameContext } from '../../src/app/context.js';
import type { FrameState } from '../../src/app/System.js';

class Param {
  value = 1;
  setTargetAtTime = vi.fn((value: number) => {
    this.value = value;
  });
  setValueAtTime = vi.fn((value: number) => {
    this.value = value;
  });
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
}
class Node {
  type = '';
  gain = new Param();
  frequency = new Param();
  detune = new Param();
  Q = new Param();
  playbackRate = new Param();
  threshold = new Param();
  knee = new Param();
  ratio = new Param();
  attack = new Param();
  release = new Param();
  curve: Float32Array | null = null;
  onended: (() => void) | null = null;
  connections: Node[] = [];
  connect = vi.fn((node: Node) => {
    this.connections.push(node);
    return node;
  });
  disconnect = vi.fn(() => {
    this.connections = [];
  });
  start = vi.fn();
  stop = vi.fn();
  setPosition = vi.fn();
  constructor(readonly context: Context) {}
  end(): void {
    this.onended?.();
  }
}
class Context {
  static instances: Context[] = [];
  static resumeResult: (() => Promise<void>) | null = null;
  state = 'suspended';
  currentTime = 0;
  sampleRate = 100;
  nodes: Node[] = [];
  destination = new Node(this);
  listener = { setPosition: vi.fn(), setOrientation: vi.fn() };
  resume = vi.fn(async () => {
    if (Context.resumeResult) return Context.resumeResult();
    this.state = 'running';
  });
  suspend = vi.fn(async () => {
    this.state = 'suspended';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  constructor() {
    Context.instances.push(this);
  }
  private node(): Node {
    const node = new Node(this);
    this.nodes.push(node);
    return node;
  }
  decodeAudioData = vi.fn(async () => this.createBuffer(1, 100));
  createGain = () => this.node();
  createBiquadFilter = () => this.node();
  createOscillator = () => this.node();
  createBufferSource = () => this.node();
  createPanner = () => this.node();
  createDynamicsCompressor = () => this.node();
  createWaveShaper = () => this.node();
  createBuffer = (_channels: number, length: number) => ({
    getChannelData: () => new Float32Array(length),
  });
}
const config = DEFAULT_CONFIG.audio;
let doc: EventTarget & { hidden: boolean };
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const context = () => Context.instances.at(-1)!;
const system = (bus = new EventBus()) => new AudioSystem(config, bus);
const creakFrame = (depth = -7000, hullStress?: number): AudioFrameInput => ({
  depth,
  hullStress,
  throttle: 0,
  ballast: 0,
  speed: 0,
  position: { x: 0, y: depth, z: 0 },
  forward: { x: 0, y: 0, z: -1 },
});
function visibility(hidden: boolean): void {
  doc.hidden = hidden;
  doc.dispatchEvent(new Event('visibilitychange'));
}
beforeEach(() => {
  Context.instances = [];
  Context.resumeResult = null;
  doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { AudioContext: Context, setTimeout, clearTimeout });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Optional recording unavailable')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('audio lifecycle', () => {
  it.each(['settings', 'briefing', 'debrief'] as const)(
    'suspends the graph behind %s and restores saved gains after gestures and restart',
    async (overlay) => {
      // Modal freezes leave app.state at dive: idling thrusters alone must not
      // leave music playing or advance its clock behind the overlay.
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
      for (let run = 0; run < 2; run++) {
        const save = new Save({ config: DEFAULT_CONFIG, storage });
        const audio = system();
        audio.setSettings(save.get());
        const off = save.onChange((next) => audio.setSettings(next));
        const ctx = {
          audio,
          descent: NO_DESCENT,
          app: { state: 'dive' },
          settingsScreen: { isOpen: overlay === 'settings' },
          missionRouter: { frozen: overlay === 'briefing' },
          globe: { isOpen: false },
          discovery: { guide: { isOpen: false }, debrief: { isOpen: overlay === 'debrief' } },
          props: { placed: [] },
        } as unknown as GameContext;
        const f = {
          sub: { depth: -100, speed: 0 },
          state: { throttle: 0, ballast: 0 },
          pilotPosition: { x: 0, y: -100, z: 0 },
          pilotForward: { x: 0, y: 0, z: -1 },
        } as FrameState;
        const frame = () => {
          shellSystem.frame!['gate.shell']!(f, ctx);
          audioSystem.frame!['play.audio']!(f, ctx);
        };
        try {
          frame();
          // The first touch may be a briefing or Settings control.
          audio.unlock();
          await flush();
          expect(audio.diagnostics).toMatchObject({ state: 'suspended', masterGain: 0 });
          const suspends = context().suspend.mock.calls.length;
          frame();
          frame();
          expect(context().suspend).toHaveBeenCalledTimes(suspends);
          if (run === 0)
            save.save({ masterVolume: 0.43, sfxVolume: 0, musicVolume: 0.19, muted: true });
          audio.unlock(); // Press/release while paused must preserve the saved mix.
          await flush();
          expect(audio.diagnostics).toMatchObject({ state: 'suspended', masterGain: 0 });
          Object.assign(ctx.settingsScreen, { isOpen: false });
          Object.assign(ctx.missionRouter!, { frozen: false });
          Object.assign(ctx.discovery.debrief, { isOpen: false });
          ctx.app.state = 'pause';
          frame();
          audio.unlock();
          await flush();
          expect(audio.diagnostics).toMatchObject({ state: 'suspended', masterGain: 0 });
          ctx.app.state = 'dive';
          frame();
          await flush();
          expect(audio.diagnostics).toMatchObject({
            state: 'running',
            masterGain: 0,
            sfxGain: 0,
            musicGain: 0.19,
            muted: true,
          });
          save.save({ muted: false });
          expect(audio.diagnostics.masterGain).toBe(0.43);
          if (run === 0) save.save({ muted: true });
        } finally {
          off();
          audio.dispose();
        }
      }
      expect(Context.instances).toHaveLength(2);
    },
  );

  it('keeps the photo shutter available when only photo mode freezes physics', async () => {
    const audio = system();
    const ctx = {
      audio,
      discovery: { debrief: { isOpen: false } },
    } as unknown as GameContext;
    const captions = vi.fn();
    audio.captions.on(captions);
    try {
      audio.unlock();
      await flush();
      audioSystem.frame!['play.audio']!({ frozen: true, shellFrozen: false } as FrameState, ctx);
      audio.playShutter();
      expect(audio.diagnostics.state).toBe('running');
      expect(captions).toHaveBeenCalledExactlyOnceWith({
        id: 'shutter',
        text: 'Camera shutter',
        durationS: 1,
      });
    } finally {
      audio.dispose();
    }
  });

  it.each([false, true])(
    'restores live volume edits and mute=%s in a new audio graph after reload',
    async (muted) => {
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
      const first = new Save({ config: DEFAULT_CONFIG, storage });
      const audio = system();
      audio.setSettings(first.get());
      const off = first.onChange((next) => audio.setSettings(next));
      try {
        first.save({ masterVolume: 0, sfxVolume: 0.27, musicVolume: 0 });
        audio.unlock();
        await flush();
        expect(audio.diagnostics).toMatchObject({ masterGain: 0, sfxGain: 0.27, musicGain: 0 });
        audio.setPaused(true);
        first.save({ masterVolume: 0.43, sfxVolume: 0, musicVolume: 0.19, muted });
        expect(audio.diagnostics.masterGain).toBe(0);
        audio.setPaused(false);
        await flush();
        const expected = { masterGain: muted ? 0 : 0.43, sfxGain: 0, musicGain: 0.19, muted };
        expect(audio.diagnostics).toMatchObject(expected);
        off();
        audio.dispose();
        const restored = new Save({ config: DEFAULT_CONFIG, storage });
        expect(restored.get()).toEqual(first.get());
        const next = system();
        try {
          next.setSettings(restored.get());
          next.unlock();
          await flush();
          expect(next.diagnostics).toMatchObject(expected);
          expect(Context.instances).toHaveLength(2);
        } finally {
          next.dispose();
        }
      } finally {
        off();
        audio.dispose();
      }
    },
  );

  it.each([false, true])(
    'keeps edits made during the first gesture resume through visibility with mute=%s',
    async (muted) => {
      let finish!: () => void;
      Context.resumeResult = () =>
        new Promise<void>((resolve) => {
          finish = () => {
            context().state = 'running';
            resolve();
          };
        });
      const audio = system();
      try {
        audio.unlock();
        const ctx = context();
        const nodes = [...ctx.nodes];
        // The gesture's async completion must use the latest mix, including zero.
        audio.setSettings({ masterVolume: 0, sfxVolume: 0, musicVolume: 0, muted });
        visibility(true);
        Context.resumeResult = null;
        finish();
        await vi.waitFor(() => expect(ctx.suspend).toHaveBeenCalledTimes(2));
        expect(audio.diagnostics).toMatchObject({
          state: 'suspended',
          masterGain: 0,
          sfxGain: 0,
          musicGain: 0,
          muted,
        });
        visibility(false);
        await flush();
        expect(audio.diagnostics).toMatchObject({
          state: 'running',
          masterGain: 0,
          sfxGain: 0,
          musicGain: 0,
          muted,
        });
        audio.setSettings({ masterVolume: 0.43 });
        expect(audio.diagnostics.masterGain).toBe(muted ? 0 : 0.43);
        expect(ctx.nodes).toEqual(nodes);
      } finally {
        audio.dispose();
      }
      for (const node of context().nodes) expect(node.connections).toEqual([]);
    },
  );

  it('stays locked when context construction throws and retries with the latest saved gains', async () => {
    const construct = vi.fn(function () {
      throw new Error('Audio device unavailable');
    });
    vi.stubGlobal('window', { AudioContext: construct, setTimeout, clearTimeout });
    const bus = new EventBus();
    const audio = system(bus);
    audio.setSettings({ muted: true, masterVolume: 0.7 });
    expect(() => audio.unlock()).not.toThrow();
    expect(construct).toHaveBeenCalledOnce();
    expect(audio.isReady).toBe(false);
    expect(audio.diagnostics.state).toBe('locked');
    expect(Context.instances).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    bus.emit('scan:started', { poiId: 'bow' });
    audio.update(creakFrame());

    audio.setSettings({ masterVolume: 0.4, sfxVolume: 0.2, musicVolume: 0.1 });
    vi.stubGlobal('window', { AudioContext: Context, setTimeout, clearTimeout });
    audio.unlock();
    await flush();
    expect(audio.isReady).toBe(true);
    expect(audio.diagnostics).toMatchObject({ masterGain: 0, sfxGain: 0.2, musicGain: 0.1 });
    audio.setSettings({ muted: false });
    expect(audio.diagnostics.masterGain).toBe(0.4);
    const caption = vi.fn();
    audio.captions.on(caption);
    bus.emit('scan:started', { poiId: 'bow' });
    expect(caption.mock.calls.map(([event]) => event.id)).toEqual(['servo', 'scan-hum']);
    audio.dispose();
    for (const node of context().nodes) expect(node.connections).toEqual([]);
  });

  it.each(['suspended', 'interrupted'])(
    'recovers a browser-%s context on a gesture without rebuilding loops or losing mute',
    async (state) => {
      const audio = system();
      audio.setSettings({ muted: true });
      audio.unlock();
      await flush();
      const ctx = context();
      const nodes = [...ctx.nodes];
      const resumes = ctx.resume.mock.calls.length;
      ctx.state = state;
      audio.unlock();
      const warmup = ctx.nodes.slice(nodes.length);
      expect(warmup).toHaveLength(1);
      expect(warmup[0].start).toHaveBeenCalledOnce();
      await flush();
      expect(ctx.state).toBe('running');
      expect(ctx.resume.mock.calls.length).toBeGreaterThan(resumes);
      expect(Context.instances).toHaveLength(1);
      expect(audio.diagnostics.masterGain).toBe(0);
      warmup[0].end();
      expect(warmup[0].connections).toEqual([]);
      audio.unlock();
      await flush();
      expect(ctx.nodes).toEqual([...nodes, ...warmup]);
      audio.dispose();
      for (const node of ctx.nodes) expect(node.connections).toEqual([]);
    },
  );

  it.each(['thruster', 'vent', 'shrimp', 'hull-creak'])(
    'releases every node when a %s caption changes the scene during a frame',
    async (trigger) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
      );
      const bus = new EventBus();
      const audio = system(bus);
      audio.unlock();
      for (let i = 0; i < 8; i++) await flush();
      const ctx = context();
      ctx.currentTime = 12;
      const depth = trigger === 'shrimp' ? -100 : -7000;
      const captions: string[] = [];
      audio.captions.on(({ id }) => {
        captions.push(id);
        if (id === trigger) audio.dispose();
      });
      audio.update({
        ...creakFrame(depth),
        throttle: trigger === 'thruster' ? 1 : 0,
        ballast: 1,
        whaleHabitat: true,
        soundSites: [
          { id: 'vent', kind: 'vent', position: { x: 0, y: trigger === 'vent' ? depth : 0, z: 0 } },
          { id: 'reef', kind: 'reef', position: { x: 0, y: depth, z: 0 } },
        ],
      });
      expect(captions).toContain(trigger);
      expect(ctx.close).toHaveBeenCalledOnce();
      for (const node of ctx.nodes) expect(node.connections).toHaveLength(0);
      expect(captions.at(-1)).toBe(trigger);
      const count = ctx.nodes.length;
      audio.update(creakFrame());
      bus.emit('scan:started', { poiId: 'bow' });
      audio.unlock();
      expect(ctx.nodes).toHaveLength(count);
    },
  );

  it('isolates scene re-entry from a pending unlock and late optional sample load', async () => {
    const response = { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
    let finishFetch!: (value: typeof response) => void;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (finishFetch = resolve)))
        .mockResolvedValue(response),
    );
    const bus = new EventBus();
    const old = system(bus);
    old.unlock();
    const oldContext = context();
    old.dispose();
    const oldNodeCount = oldContext.nodes.length;

    const next = system(bus);
    const captions = vi.fn();
    next.captions.on(captions);
    next.unlock();
    finishFetch(response);
    for (let i = 0; i < 8; i++) await flush();
    expect(old.diagnostics.sampleReady).toBe(false);
    expect(next.diagnostics.sampleReady).toBe(true);
    expect(oldContext.close).toHaveBeenCalledOnce();
    expect(oldContext.suspend).not.toHaveBeenCalled();
    expect(oldContext.nodes).toHaveLength(oldNodeCount);
    for (const node of oldContext.nodes) expect(node.connections).toHaveLength(0);

    context().currentTime = 12;
    const frame = { ...creakFrame(-100), whaleHabitat: true };
    const beforeCall = context().nodes.length;
    next.update(frame);
    expect(context().nodes).toHaveLength(beforeCall + 2);
    next.update(frame);
    expect(context().nodes).toHaveLength(beforeCall + 2);
    bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: true });
    expect(captions.mock.calls.map(([event]) => event.id)).toEqual(['whale', 'discovery']);
    next.setPaused(true);
    next.dispose();
    expect(Context.instances).toHaveLength(2);
    for (const ctx of Context.instances) {
      expect(ctx.close).toHaveBeenCalledOnce();
      for (const node of ctx.nodes) {
        expect(node.connections).toHaveLength(0);
        if (node.start.mock.calls.length) expect(node.stop).toHaveBeenCalled();
      }
    }
  });

  it.each([
    {
      name: 'new player',
      saved: {},
      expected: { masterVolume: 0.6, sfxVolume: 0.8, musicVolume: 0.5, muted: false },
    },
    {
      name: 'custom volumes',
      saved: { masterVolume: 0.43, sfxVolume: 0.27, musicVolume: 0.19 },
      expected: { masterVolume: 0.43, sfxVolume: 0.27, musicVolume: 0.19, muted: false },
    },
    {
      name: 'master zero',
      saved: { masterVolume: 0 },
      expected: { masterVolume: 0, sfxVolume: 0.8, musicVolume: 0.5, muted: false },
    },
    {
      name: 'effects zero',
      saved: { sfxVolume: 0 },
      expected: { masterVolume: 0.6, sfxVolume: 0, musicVolume: 0.5, muted: false },
    },
    {
      name: 'music zero',
      saved: { musicVolume: 0 },
      expected: { masterVolume: 0.6, sfxVolume: 0.8, musicVolume: 0, muted: false },
    },
    {
      name: 'mute',
      saved: { masterVolume: 0.43, muted: true },
      expected: { masterVolume: 0.43, sfxVolume: 0.8, musicVolume: 0.5, muted: true },
    },
  ])(
    'keeps $name gains through saved settings, first gesture and resume',
    async ({ saved, expected }) => {
      const save = new Save({ config: DEFAULT_CONFIG, storage: null });
      save.save(saved);
      const settings = save.get();
      expect(settings).toMatchObject(expected);
      const gains = {
        masterGain: expected.muted ? 0 : expected.masterVolume,
        sfxGain: expected.sfxVolume,
        musicGain: expected.musicVolume,
      };
      const unlock = AudioEngine.prototype.unlock;
      vi.spyOn(AudioEngine.prototype, 'unlock').mockImplementation(function (this: AudioEngine) {
        // Saved gains must apply before even the first gesture's warmup source starts.
        expect(this.master.gain.value).toBe(gains.masterGain);
        expect(this.effects.gain.value).toBe(gains.sfxGain);
        expect(this.bus('music').gain.value).toBe(gains.musicGain);
        return unlock.call(this);
      });
      const audio = system();
      audio.setSettings(settings);
      audio.unlock();
      await flush();
      expect(audio.diagnostics).toMatchObject(gains);
      const nodes = [...context().nodes];
      audio.setPaused(true);
      visibility(true);
      audio.setPaused(false);
      expect(audio.diagnostics.masterGain).toBe(0);
      visibility(false);
      await flush();
      expect(audio.diagnostics).toMatchObject(gains);
      expect(context().nodes).toEqual(nodes);
      expect(save.get()).toEqual(settings);
      audio.dispose();
    },
  );

  it('three dive-to-Home lifetimes silence audio and release voices, timers and visibility listeners', async () => {
    vi.useFakeTimers();
    const remove = vi.spyOn(doc, 'removeEventListener');
    for (let i = 0; i < 3; i++) {
      const audio = system();
      audio.unlock();
      await flush();
      const ctx = context();
      audio.update(creakFrame());
      audio.setPaused(true);
      await flush();
      expect(audio.diagnostics.masterGain).toBe(0);
      expect(ctx.state).toBe('suspended');
      audio.dispose();
      audio.dispose();
      expect(ctx.close).toHaveBeenCalledOnce();
      expect(ctx.state).toBe('closed');
      for (const node of ctx.nodes) expect(node.connections).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      const suspends = ctx.suspend.mock.calls.length;
      visibility(true);
      visibility(false);
      audio.unlock();
      expect(ctx.suspend).toHaveBeenCalledTimes(suspends);
      expect(Context.instances).toHaveLength(i + 1);
    }
    expect(remove.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(3);
  });

  it('unlocks on the first gesture while paused and warms a source synchronously', async () => {
    const audio = system();
    audio.setPaused(true);
    audio.unlock();
    const ctx = context();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    const warmup = ctx.nodes.find((node) => node.start.mock.calls.length)!;
    expect(warmup.start).toHaveBeenCalledTimes(1);
    expect(audio.diagnostics.masterGain).toBe(0);
    warmup.end();
    expect(warmup.disconnect).toHaveBeenCalledTimes(1);
    await flush();
    expect(ctx.state).toBe('suspended');
    audio.setPaused(false);
    expect(ctx.state).toBe('running');
    expect(audio.diagnostics.masterGain).toBe(config.masterVolume);
    audio.dispose();
  });

  it('retries a rejected first touch while paused and releases its warmup source', async () => {
    Context.resumeResult = () => Promise.reject(new Error('Gesture not accepted'));
    const audio = system();
    audio.setPaused(true);
    audio.setSettings({ muted: true, masterVolume: 0.8, musicVolume: 0.2, sfxVolume: 0.3 });
    audio.unlock();
    const ctx = context();
    const warmup = ctx.nodes.find((node) => node.start.mock.calls.length)!;
    await flush();
    expect(warmup.disconnect).toHaveBeenCalledTimes(1);
    expect(warmup.stop).toHaveBeenCalledTimes(1);
    Context.resumeResult = null;
    audio.unlock();
    await flush();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    expect(ctx.state).toBe('suspended');
    audio.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    audio.setPaused(false);
    expect(audio.diagnostics).toMatchObject({ masterGain: 0, musicGain: 0.2, sfxGain: 0.3 });
    audio.dispose();
  });

  it.each([
    ['pause', false],
    ['pause', true],
    ['hidden', false],
    ['hidden', true],
  ] as const)(
    'warms an interrupted context on a gesture during %s with mute=%s without unpausing it',
    async (blocked, muted) => {
      const audio = system();
      audio.unlock();
      await flush();
      if (blocked === 'pause') audio.setPaused(true);
      else visibility(true);
      audio.setSettings({ masterVolume: 0.43, musicVolume: 0.19, sfxVolume: 0, muted });
      const ctx = context();
      const nodes = [...ctx.nodes];
      ctx.state = 'interrupted';
      audio.unlock();
      // Recovery must start its warmup in the gesture, even behind a modal.
      const warmup = ctx.nodes.slice(nodes.length);
      expect(warmup).toHaveLength(1);
      expect(warmup[0].start).toHaveBeenCalledOnce();
      expect(audio.diagnostics.masterGain).toBe(0);
      await flush();
      expect(ctx.state).toBe('suspended');
      audio.unlock();
      expect(ctx.nodes).toHaveLength(nodes.length + 1);
      if (blocked === 'pause') audio.setPaused(false);
      else visibility(false);
      await flush();
      expect(audio.diagnostics).toMatchObject({
        state: 'running',
        masterGain: muted ? 0 : 0.43,
        musicGain: 0.19,
        sfxGain: 0,
      });
      expect(Context.instances).toHaveLength(1);
      audio.dispose();
      for (const node of ctx.nodes) expect(node.connections).toEqual([]);
    },
  );

  it('keeps hidden and paused states independent and does not recreate voices on mode changes', async () => {
    const audio = system();
    audio.unlock();
    await flush();
    const ctx = context();
    const count = ctx.nodes.length;
    for (let i = 0; i < 10; i++) {
      audio.setPaused(true);
      visibility(true);
      audio.setPaused(false);
      expect(ctx.state).toBe('suspended');
      expect(audio.diagnostics.masterGain).toBe(0);
      audio.setSettings({ masterVolume: 0.8, muted: false });
      expect(audio.diagnostics.masterGain).toBe(0);
      visibility(false);
      expect(ctx.state).toBe('running');
      expect(audio.diagnostics.masterGain).toBe(0.8);
    }
    expect(ctx.nodes).toHaveLength(count);
    audio.setSettings({ muted: true });
    visibility(true);
    visibility(false);
    expect(audio.diagnostics.masterGain).toBe(0);
    audio.dispose();
    audio.dispose();
    for (const node of ctx.nodes) expect(node.connections).toEqual([]);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    visibility(true);
    audio.unlock();
    expect(Context.instances).toHaveLength(1);
  });

  it('reconciles a late gesture resume with pause and disposal', async () => {
    const audio = system();
    audio.unlock();
    await flush();
    const ctx = context();
    ctx.state = 'interrupted';
    let resolveResume!: () => void;
    ctx.resume.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveResume = () => {
            ctx.state = 'running';
            resolve();
          };
        }),
    );
    audio.unlock();
    audio.setPaused(true);
    expect(audio.diagnostics.masterGain).toBe(0);
    resolveResume();
    await flush();
    expect(ctx.state).toBe('suspended');
    audio.setPaused(false);
    audio.dispose();
    resolveResume();
    await flush();
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('suspends a visibility resume that finishes after the tab hides again', async () => {
    const audio = system();
    audio.unlock();
    await flush();
    const ctx = context();
    visibility(true);
    let finish!: () => void;
    ctx.resume.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            ctx.state = 'running';
            resolve();
          };
        }),
    );
    visibility(false);
    visibility(true);
    finish();
    await flush();
    expect(ctx.state).toBe('suspended');
    expect(audio.diagnostics.masterGain).toBe(0);
    visibility(false);
    await flush();
    expect(ctx.state).toBe('running');
    audio.dispose();
  });

  it('resumes a late hide suspension after returning to a muted dive', async () => {
    const audio = system();
    audio.setSettings({ muted: true });
    audio.unlock();
    await flush();
    const ctx = context();
    let finish!: () => void;
    ctx.suspend.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            ctx.state = 'suspended';
            resolve();
          };
        }),
    );
    visibility(true);
    visibility(false);
    finish();
    await flush();
    expect(ctx.state).toBe('running');
    expect(audio.diagnostics.masterGain).toBe(0);
    audio.dispose();
  });

  it('has no player ping or echo path and preserves the quiet environment sensor cue', async () => {
    vi.useFakeTimers();
    const audio = system();
    audio.unlock();
    await flush();
    const captions: string[] = [];
    audio.captions.on((event) => captions.push(event.id));
    const before = context().nodes.length;
    audio.update({
      depth: -10,
      throttle: 0,
      ballast: 0,
      speed: 0,
      position: { x: 0, y: -10, z: 0 },
      forward: { x: 0, y: -1, z: 0 },
    });
    expect(context().nodes).toHaveLength(before);
    expect(audio).not.toHaveProperty('ping');
    expect(cues).not.toHaveProperty('playPing');
    audio.playExploreCue();
    const [osc, gain] = context().nodes.slice(before);
    expect(osc!.frequency.setValueAtTime).toHaveBeenCalledWith(780, 0);
    expect(osc!.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(270, 0.35);
    expect(gain!.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.025, 0.01);
    expect(vi.getTimerCount()).toBe(0);
    expect(captions).not.toContain('sonar-ping');
    expect(captions).not.toContain('sonar-echo');
    audio.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('suppresses every discrete cue while paused or hidden without echo timers', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    const bus = new EventBus();
    const audio = system(bus);
    audio.unlock();
    await flush();
    audio.update({
      depth: -10,
      throttle: 0,
      ballast: 0,
      speed: 0,
      position: { x: 0, y: -10, z: 0 },
      forward: { x: 0, y: -1, z: 0 },
    });
    audio.playExploreCue();
    expect(vi.getTimerCount()).toBe(0);
    for (const blocked of ['pause', 'hidden']) {
      if (blocked === 'pause') audio.setPaused(true);
      else visibility(true);
      const count = context().nodes.length;
      audio.playDiscoveryChime();
      audio.playScanTick();
      audio.playManipulator();
      audio.playShutter();
      audio.playExploreCue();
      bus.emit('env:trench', { depth: -7000 });
      bus.emit('sub:collided', { speed: 10, depth: -10 });
      bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: true });
      expect(context().nodes).toHaveLength(count);
      audio.setPaused(false);
    }
    expect(vi.getTimerCount()).toBe(0);
    visibility(false);
    vi.runAllTimers();
    audio.dispose();
  });

  it.each(['pause', 'hidden'])(
    'ignores scan starts during %s without leaving captions or a scan hum on resume',
    async (blocked) => {
      const bus = new EventBus();
      const audio = system(bus);
      audio.unlock();
      await flush();
      const caption = vi.fn();
      audio.captions.on(caption);
      const loop = vi.spyOn(MachineLoop.prototype, 'update');
      try {
        if (blocked === 'pause') audio.setPaused(true);
        else visibility(true);
        bus.emit('scan:started', { poiId: 'bow' });
        expect(caption).not.toHaveBeenCalled();
        if (blocked === 'pause') audio.setPaused(false);
        else visibility(false);
        audio.update(creakFrame(-100));
        expect(loop).toHaveBeenLastCalledWith(0);
        bus.emit('scan:started', { poiId: 'bow' });
        expect(caption.mock.calls.map(([event]) => event.id)).toEqual(['servo', 'scan-hum']);
        audio.update(creakFrame(-100));
        expect(loop).toHaveBeenLastCalledWith(0.06);
        bus.emit('scan:aborted', { poiId: 'bow', reason: 'released' });
        expect(loop).toHaveBeenLastCalledWith(0);
      } finally {
        audio.dispose();
      }
    },
  );

  it.each(['earlier bus listener', 'servo caption listener'])(
    'does not emit a scan hum when disposed by the %s',
    async (source) => {
      const bus = new EventBus();
      let audio: AudioSystem;
      const off =
        source === 'earlier bus listener'
          ? bus.on('scan:started', () => audio.dispose())
          : () => {};
      audio = system(bus);
      const caption = vi.fn((event: { id: string }) => {
        if (source === 'servo caption listener' && event.id === 'servo') audio.dispose();
      });
      audio.captions.on(caption);
      audio.unlock();
      await flush();
      try {
        bus.emit('scan:started', { poiId: 'bow' });
        expect(caption.mock.calls.map(([event]) => event.id)).toEqual(
          source === 'earlier bus listener' ? [] : ['servo'],
        );
        expect(context().close).toHaveBeenCalledOnce();
        for (const node of context().nodes) expect(node.connections).toEqual([]);
      } finally {
        audio.dispose();
        off();
      }
    },
  );
});

describe('hull creak dispatch', () => {
  it.each([0, 0.5, 1])(
    'keeps pressure stress %s and its configured boundary gap',
    async (stress) => {
      const bus = new EventBus();
      const custom = { ...config, hullCreakMinGapS: 1, hullCreakMaxGapS: 5 };
      const audio = new AudioSystem(custom, bus);
      const creak = vi.spyOn(cues, 'playHullCreak');
      const caption = vi.fn();
      audio.captions.on(caption);
      audio.unlock();
      await flush();
      const emit = () => bus.emit('sub:hullStress', { stress, cause: 'pressure', depth: -100 });
      emit();
      expect(creak).toHaveBeenCalledWith(expect.any(AudioEngine), custom, stress);
      expect(caption).toHaveBeenLastCalledWith({
        id: 'hull-creak',
        text: 'Hull creaks under pressure',
        durationS: 1.2,
      });
      const gap = 5 - stress * 4;
      context().currentTime = gap - 0.001;
      emit();
      expect(creak).toHaveBeenCalledTimes(1);
      expect(caption).toHaveBeenCalledTimes(1);
      context().currentTime = gap;
      emit();
      expect(creak).toHaveBeenCalledTimes(2);
      expect(caption).toHaveBeenCalledTimes(2);
      audio.dispose();
    },
  );

  it.each([
    [0, 0],
    [-6000, 0],
    [-9000, 0.5],
    [-12000, 1],
    [-18000, 1],
  ])('keeps trench depth %s at stress %s and the minimum boundary gap', async (depth, stress) => {
    const bus = new EventBus();
    const audio = system(bus);
    const creak = vi.spyOn(cues, 'playHullCreak');
    const caption = vi.fn();
    audio.captions.on(caption);
    audio.unlock();
    await flush();
    const emit = () => bus.emit('env:trench', { depth });
    emit();
    expect(creak).toHaveBeenCalledWith(expect.any(AudioEngine), config, stress);
    expect(caption).toHaveBeenLastCalledWith({
      id: 'trench-creak',
      text: 'Hull creaks under deep pressure',
      durationS: 1.2,
    });
    context().currentTime = config.hullCreakMinGapS - 0.001;
    emit();
    expect(creak).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenCalledTimes(1);
    context().currentTime = config.hullCreakMinGapS;
    emit();
    expect(creak).toHaveBeenCalledTimes(2);
    expect(caption).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it.each([
    [-201, undefined, 0.01005, 20],
    [-4000, undefined, 0.2, 20],
    [-10000, undefined, 0.3, 20],
    [-8000, 0.5, 0.5, 11.5],
    [-8000, 1.5, 1.5, 3],
  ])(
    'keeps frame depth %s, stress %s, cue ratio %s and gap %s',
    async (depth, stress, ratio, gap) => {
      const audio = system();
      const creak = vi.spyOn(cues, 'playHullCreak');
      const caption = vi.fn();
      audio.captions.on(caption);
      audio.unlock();
      await flush();
      audio.update(creakFrame(-200, stress));
      expect(creak).not.toHaveBeenCalled();
      const frame = creakFrame(depth, stress);
      audio.update(frame);
      expect(creak).toHaveBeenCalledWith(expect.any(AudioEngine), config, ratio);
      expect(caption).toHaveBeenLastCalledWith({
        id: 'hull-creak',
        text: 'Hull creaks under pressure',
        durationS: 1.5,
      });
      context().currentTime = gap - 0.001;
      audio.update(frame);
      expect(creak).toHaveBeenCalledTimes(1);
      expect(caption).toHaveBeenCalledTimes(1);
      context().currentTime = gap;
      audio.update(frame);
      expect(creak).toHaveBeenCalledTimes(2);
      expect(caption).toHaveBeenCalledTimes(2);
      audio.dispose();
    },
  );

  it('ignores impact stress while collision thuds stay independent of creak cooldown', async () => {
    const bus = new EventBus();
    const audio = system(bus);
    const creak = vi.spyOn(cues, 'playHullCreak');
    const thud = vi.spyOn(cues, 'playCollisionThud');
    const caption = vi.fn();
    audio.captions.on(caption);
    audio.unlock();
    await flush();
    bus.emit('sub:hullStress', { stress: 1, cause: 'impact', depth: -7000 });
    expect(creak).not.toHaveBeenCalled();
    expect(thud).not.toHaveBeenCalled();
    expect(caption).not.toHaveBeenCalled();
    bus.emit('sub:collided', { speed: 10, depth: -7000 });
    bus.emit('sub:hullStress', { stress: 1, cause: 'pressure', depth: -7000 });
    bus.emit('sub:collided', { speed: 20, depth: -7000 });
    expect(creak).toHaveBeenCalledTimes(1);
    expect(thud).toHaveBeenCalledTimes(2);
    expect(thud).toHaveBeenLastCalledWith(expect.any(AudioEngine), config, 20);
    expect(caption.mock.calls.map(([event]) => event.id)).toEqual([
      'collision',
      'hull-creak',
      'collision',
    ]);
    expect(caption).toHaveBeenLastCalledWith({
      id: 'collision',
      text: 'Hull scrapes bottom',
      durationS: 1.5,
    });
    audio.dispose();
  });

  it.each([
    ['pressure', 'trench', 'frame'],
    ['pressure', 'frame', 'trench'],
    ['trench', 'pressure', 'frame'],
    ['trench', 'frame', 'pressure'],
    ['frame', 'pressure', 'trench'],
    ['frame', 'trench', 'pressure'],
  ])('shares cooldown for coincident %s, %s, %s inputs and caption re-entry', async (...order) => {
    const bus = new EventBus();
    const audio = system(bus);
    const creak = vi.spyOn(cues, 'playHullCreak');
    const caption = vi.fn(() => bus.emit('env:trench', { depth: -9000 }));
    audio.captions.on(caption);
    audio.unlock();
    await flush();
    const inputs: Record<string, () => void> = {
      pressure: () => bus.emit('sub:hullStress', { stress: 1, cause: 'pressure', depth: -9000 }),
      trench: () => bus.emit('env:trench', { depth: -9000 }),
      frame: () => audio.update(creakFrame(-9000, 1)),
    };
    for (const source of order) inputs[source]();
    expect(creak).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenLastCalledWith({
      id: order[0] === 'trench' ? 'trench-creak' : 'hull-creak',
      text:
        order[0] === 'trench' ? 'Hull creaks under deep pressure' : 'Hull creaks under pressure',
      durationS: order[0] === 'frame' ? 1.5 : 1.2,
    });
    context().currentTime = config.hullCreakMinGapS - 0.001;
    for (const source of order) inputs[source]();
    expect(creak).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenCalledTimes(1);
    // The incoming frame still uses its longer gap after a trench/pressure cue.
    context().currentTime = config.hullCreakMinGapS;
    inputs.frame();
    expect(creak).toHaveBeenCalledTimes(1);
    inputs.trench();
    inputs.pressure();
    expect(creak).toHaveBeenCalledTimes(2);
    expect(caption).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it.each(['pause', 'hidden'])(
    'blocks all inputs during %s without consuming cooldown on return',
    async (blocked) => {
      const bus = new EventBus();
      const audio = system(bus);
      const creak = vi.spyOn(cues, 'playHullCreak');
      const caption = vi.fn();
      audio.captions.on(caption);
      const inputs = () => {
        bus.emit('sub:hullStress', { stress: 1, cause: 'pressure', depth: -9000 });
        bus.emit('env:trench', { depth: -9000 });
        audio.update(creakFrame(-9000, 1));
      };
      inputs();
      expect(Context.instances).toHaveLength(0);
      expect(creak).not.toHaveBeenCalled();
      expect(caption).not.toHaveBeenCalled();
      audio.unlock();
      await flush();
      inputs();
      if (blocked === 'pause') audio.setPaused(true);
      else visibility(true);
      context().currentTime = 3;
      inputs();
      expect(creak).toHaveBeenCalledTimes(1);
      expect(caption).toHaveBeenCalledTimes(1);
      if (blocked === 'pause') audio.setPaused(false);
      else visibility(false);
      inputs();
      expect(creak).toHaveBeenCalledTimes(2);
      expect(caption).toHaveBeenCalledTimes(2);
      audio.dispose();
    },
  );

  it.each(['pressure', 'trench'] as const)(
    'ignores a queued %s callback when an earlier event listener disposes audio',
    async (source) => {
      const bus = new EventBus();
      let audio: AudioSystem;
      const off = bus.on(source === 'pressure' ? 'sub:hullStress' : 'env:trench', () =>
        audio.dispose(),
      );
      audio = system(bus);
      const creak = vi.spyOn(cues, 'playHullCreak');
      const caption = vi.fn();
      audio.captions.on(caption);
      audio.unlock();
      await flush();
      // EventBus snapshots listeners, so unsubscription alone cannot cancel this callback.
      if (source === 'pressure')
        bus.emit('sub:hullStress', { stress: 1, cause: 'pressure', depth: -9000 });
      else bus.emit('env:trench', { depth: -9000 });
      expect(creak).not.toHaveBeenCalled();
      expect(caption).not.toHaveBeenCalled();
      expect(context().close).toHaveBeenCalledTimes(1);
      off();
    },
  );

  it('keeps captions and sound gains when muted, cleans up, and starts a fresh system on re-entry', async () => {
    const bus = new EventBus();
    const audio = system(bus);
    const creak = vi.spyOn(cues, 'playHullCreak');
    const caption = vi.fn();
    const off = audio.captions.on(caption);
    const removed = vi.spyOn(doc, 'removeEventListener');
    audio.setSettings({ muted: true, masterVolume: 0.8, sfxVolume: 0.3, musicVolume: 0.2 });
    audio.unlock();
    audio.unlock();
    await flush();
    bus.emit('env:trench', { depth: -9000 });
    expect(Context.instances).toHaveLength(1);
    expect(creak).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenCalledTimes(1);
    expect(audio.diagnostics).toMatchObject({
      muted: true,
      masterGain: 0,
      sfxGain: 0.3,
      musicGain: 0.2,
    });
    const ctx = context();
    audio.dispose();
    audio.dispose();
    ctx.currentTime = 100;
    audio.unlock();
    audio.setPaused(false);
    visibility(true);
    bus.emit('sub:hullStress', { stress: 1, cause: 'pressure', depth: -9000 });
    bus.emit('env:trench', { depth: -9000 });
    audio.update(creakFrame(-9000, 1));
    expect(creak).toHaveBeenCalledTimes(1);
    expect(caption).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    for (const node of ctx.nodes) expect(node.connections).toEqual([]);
    off();
    visibility(false);
    const next = system(bus);
    const nextCaption = vi.fn();
    next.captions.on(nextCaption);
    next.unlock();
    await flush();
    bus.emit('env:trench', { depth: -9000 });
    expect(Context.instances).toHaveLength(2);
    expect(creak).toHaveBeenCalledTimes(2);
    expect(caption).toHaveBeenCalledTimes(1);
    expect(nextCaption).toHaveBeenCalledTimes(1);
    next.dispose();
  });
});

const cueCases = [
  () => (e: AudioEngine) => cues.playSensorCue(e),
  () => (e: AudioEngine) => cues.playCollisionThud(e, config, 20),
  () => (e: AudioEngine) => cues.playHullCreak(e, config, 1),
  () => (e: AudioEngine) => cues.playBallastHiss(e, config),
  () => (e: AudioEngine) => cues.playEmergencyAlarm(e, config),
  () => (e: AudioEngine) => cues.playDiscoveryChime(e, config),
  () => (e: AudioEngine) => cues.playScanTick(e, config),
  () => (e: AudioEngine) => mechanicalCue(e, 'servo'),
];
describe('audio graph ownership and peaks', () => {
  it('softens only bed noise and crossfaded gain, retaining routing and suspended cleanup', () => {
    expect(config.ambientBedGain).toBe(0.025);
    expect(config.ambientNoiseLowpassHz).toBe(220);
    const engine = new AudioEngine(config);
    const ctx = context();
    const initial = ctx.nodes.length;
    const bed = new AmbientBeds(engine, config);
    const nodes = ctx.nodes.slice(initial);
    const drones = nodes.filter((node) => node.type === 'sine');
    const noises = nodes.filter((node) => node.start.mock.calls.length && node.type !== 'sine');
    expect(drones).toHaveLength(config.ambientBands.length);
    expect(noises).toHaveLength(config.ambientBands.length);
    const gains = drones.map((drone, i) => {
      const gain = drone.connections[0];
      const filter = noises[i].connections[0];
      const noiseGain = filter.connections[0];
      expect(drone.frequency.value).toBe(config.ambientBands[i].droneHz);
      expect(filter.type).toBe('lowpass');
      expect(filter.frequency.value).toBe(220);
      expect(noiseGain.gain.value).toBe(config.ambientBands[i].noiseMix);
      expect(noiseGain.connections).toEqual([gain]);
      expect(gain.connections).toEqual([engine.bus('ambient')]);
      expect(gain.gain.value).toBe(0);
      return gain;
    });
    ctx.currentTime = 7;
    for (const [depth, weights] of [
      [0, [1, 0, 0, 0]],
      [-10, [0.5, 0.5, 0, 0]],
      [-110, [0, 0.5, 0.5, 0]],
      [-600, [0, 0, 0.5, 0.5]],
      [-5000, [0, 0, 0, 1]],
    ] as const) {
      bed.update(depth);
      gains.forEach((gain, i) => {
        expect(gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(weights[i] * 0.025, 7, 1.5);
      });
      expect(gains.reduce((sum, gain) => sum + gain.gain.value, 0)).toBeCloseTo(0.025);
    }
    expect(ctx.state).toBe('suspended');
    bed.stop();
    bed.stop();
    engine.dispose();
    for (const node of nodes) expect(node.disconnect).toHaveBeenCalledOnce();
    for (const source of [...drones, ...noises]) {
      expect(source.start).toHaveBeenCalledOnce();
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.onended).toBeNull();
    }
  });

  it('keeps master, effects, music and shared depth filtering independent of bed tuning', () => {
    const engine = new AudioEngine(config);
    const effects = engine.effects as unknown as Node;
    const depth = engine.depthFilter as unknown as Node;
    expect(engine.master.gain.value).toBe(0.6);
    expect(engine.effects.gain.value).toBe(0.8);
    expect(engine.bus('music').gain.value).toBe(0.5);
    expect((engine.bus('music') as unknown as Node).connections).toEqual([engine.master]);
    for (const name of ['ambient', 'sub', 'ui', 'sonar'] as const) {
      expect(engine.bus(name).gain.value).toBe(1);
      expect((engine.bus(name) as unknown as Node).connections).toEqual([engine.effects]);
    }
    expect(effects.connections).toEqual([engine.depthFilter]);
    expect(depth.connections).toEqual([engine.master]);
    expect(depth.frequency.value).toBe(18000);
    engine.setDepth(-1000);
    expect(depth.frequency.value).toBe(350);
    expect(config.scoreGain).toBe(0.055);
    engine.dispose();
  });

  it.each(cueCases)('disconnects every cue node after its last source ends (%#)', (makeCue) => {
    const engine = new AudioEngine(config);
    const ctx = context();
    const initial = ctx.nodes.length;
    makeCue()(engine);
    const nodes = ctx.nodes.slice(initial);
    const sources = nodes.filter((node) => node.start.mock.calls.length);
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) source.end();
    for (const node of nodes) expect(node.disconnect).toHaveBeenCalledTimes(1);
    engine.dispose();
    for (const node of nodes) expect(node.disconnect).toHaveBeenCalledTimes(1);
  });

  it('releases overlapping stingers independently when voices end out of order or the site closes', () => {
    const engine = new AudioEngine(config);
    const ctx = context();
    const initial = ctx.nodes.length;
    cues.playDiscoveryChime(engine, config);
    const first = ctx.nodes.slice(initial);
    cues.playDiscoveryChime(engine, config);
    const second = ctx.nodes.slice(initial + first.length);
    cues.playCollisionThud(engine, config, 20);
    const collision = ctx.nodes.slice(initial + first.length + second.length);
    const firstVoices = first.filter((node) => node.start.mock.calls.length);
    const secondVoices = second.filter((node) => node.start.mock.calls.length);
    const collisionVoices = collision.filter((node) => node.start.mock.calls.length);
    expect(firstVoices).toHaveLength(3);
    expect(secondVoices).toHaveLength(3);
    expect(collisionVoices).toHaveLength(2);
    // A later stinger can finish first; shared buses and earlier voices stay live.
    for (const voice of [...secondVoices].reverse()) voice.end();
    for (const node of second) expect(node.disconnect).toHaveBeenCalledOnce();
    for (const node of [...first, ...collision]) expect(node.disconnect).not.toHaveBeenCalled();
    firstVoices[2].end();
    collisionVoices[1].end();
    for (const node of collision) expect(node.disconnect).not.toHaveBeenCalled();
    expect(firstVoices[0].connections).toHaveLength(1);
    expect(firstVoices[1].connections).toHaveLength(1);
    expect((engine.bus('ui') as unknown as Node).connections).toEqual([engine.effects]);
    // Suspended teardown must release unfinished notes without waiting for onended.
    expect(ctx.state).toBe('suspended');
    engine.dispose();
    for (const voice of [...firstVoices, ...secondVoices, ...collisionVoices]) voice.end();
    engine.dispose();
    for (const node of ctx.nodes) {
      expect(node.connections).toEqual([]);
      expect(node.disconnect).toHaveBeenCalledOnce();
    }
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it('stops and disconnects loops idempotently and releases suspended one-shots on teardown', () => {
    const engine = new AudioEngine(config);
    const ctx = context();
    const initial = ctx.nodes.length;
    const loops = [
      new ThrusterLoop(engine, config),
      new AmbientBeds(engine, config),
      new AmbientScore(engine, config),
      new MachineLoop(engine, 380),
    ];
    const loopNodes = ctx.nodes.slice(initial);
    for (const loop of loops) {
      loop.stop();
      loop.stop();
    }
    for (const node of loopNodes) expect(node.disconnect).toHaveBeenCalledTimes(1);
    for (const node of loopNodes.filter((node) => node.start.mock.calls.length))
      expect(node.stop).toHaveBeenCalledTimes(1);
    cues.playDiscoveryChime(engine, config);
    cues.playCollisionThud(engine, config, 50);
    engine.dispose();
    for (const node of ctx.nodes) expect(node.connections).toEqual([]);
    for (const node of ctx.nodes.filter((node) => node.start.mock.calls.length))
      expect(node.stop).toHaveBeenCalledTimes(loopNodes.includes(node) ? 1 : 2);
  });

  it('disconnects a whale call on habitat exit without leaving its gain connected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
    );
    const engine = new AudioEngine(config);
    const ctx = context();
    const soundscape = new Soundscape(engine, config, new CaptionBus());
    for (let i = 0; i < 8; i++) await flush();
    expect(soundscape.sampleReady).toBe(true);
    ctx.currentTime = 12;
    const initial = ctx.nodes.length;
    const position = { x: 0, y: -100, z: 0 };
    const forward = { x: 0, y: 0, z: -1 };
    soundscape.update(position, forward, [], false, true);
    const call = ctx.nodes.slice(initial);
    expect(call).toHaveLength(2);
    soundscape.update(position, forward, [], false, false);
    for (const node of call) expect(node.disconnect).toHaveBeenCalledTimes(1);
    ctx.currentTime += config.wildlifeGapS;
    soundscape.update(position, forward, [], false, true);
    const nextCall = ctx.nodes.slice(initial + 2);
    nextCall[0].end();
    for (const node of nextCall) expect(node.disconnect).toHaveBeenCalledTimes(1);
    soundscape.stop();
    soundscape.stop();
    engine.dispose();
    for (const node of ctx.nodes) expect(node.connections).toEqual([]);
  });

  it('routes the entire music and effects mix through compression and a bounded unity peak guard', () => {
    const engine = new AudioEngine(config);
    const ctx = context();
    const master = engine.master as unknown as Node;
    const compressor = master.connections[0];
    const limiter = compressor.connections[0];
    expect(limiter.connections).toEqual([ctx.destination]);
    expect(compressor.ratio.value).toBeGreaterThan(1);
    const curve = peakCurve(config.outputCeiling);
    expect(limiter.curve).toEqual(curve);
    expect(Math.max(...curve)).toBeLessThan(1);
    expect(Math.min(...curve)).toBeGreaterThan(-1);
    expect(curve[1536]).toBe(0.5);
    expect(curve[1024]).toBe(0);
    // WebAudio clamps out-of-range inputs to the end points of the curve.
    expect(curve[0]).toBeCloseTo(-config.outputCeiling);
    expect(curve.at(-1)).toBeCloseTo(config.outputCeiling);
    engine.dispose();
  });
});
