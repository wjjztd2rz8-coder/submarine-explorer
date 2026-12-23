/** The browser side of sound, against a stand-in WebAudio: unlock, pause, interruption, teardown, events. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioSystem } from '../../src/audio/AudioSystem.js';
import type { AudioFrameInput } from '../../src/audio/events.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { EventBus } from '../../src/core/EventBus.js';

class Param {
  value = 1;
  setTargetAtTime = vi.fn((value: number) => {
    this.value = value;
  });
  setValueAtTime = vi.fn((value: number) => {
    this.value = value;
  });
  linearRampToValueAtTime = vi.fn((value: number) => {
    this.value = value;
  });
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
  pan = new Param();
  offset = new Param();
  loop = false;
  normalize = true;
  buffer: unknown = null;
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
  setPeriodicWave = vi.fn();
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
  /** Low, so that building the library is quick. */
  sampleRate = 8000;
  onstatechange: (() => void) | null = null;
  nodes: Node[] = [];
  destination = new Node(this);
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
  createStereoPanner = () => this.node();
  createConvolver = () => this.node();
  createConstantSource = () => this.node();
  createPeriodicWave = () => ({});
  createDynamicsCompressor = () => this.node();
  createWaveShaper = () => this.node();
  createBuffer = (_channels: number, length: number) => ({
    duration: length / 8000,
    getChannelData: () => new Float32Array(length),
  });
}

let doc: EventTarget & { hidden: boolean };
const context = (): Context => Context.instances.at(-1)!;
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(200);
};
const frame = (patch: Partial<AudioFrameInput> = {}): AudioFrameInput => ({
  site: 'titanic',
  depth: -3800,
  throttle: 0,
  ballast: 0,
  speed: 0,
  position: { x: 0, y: -3800, z: 0 },
  forward: { x: 0, y: 0, z: -1 },
  ...patch,
});
function hide(hidden: boolean): void {
  doc.hidden = hidden;
  doc.dispatchEvent(new Event('visibilitychange'));
}
const systems: AudioSystem[] = [];
function start(bus = new EventBus()) {
  const audio = new AudioSystem(DEFAULT_CONFIG.audio, bus);
  systems.push(audio);
  const heard: string[] = [];
  audio.captions.on((c) => heard.push(c.id));
  return { audio, bus, heard };
}
/** Sources started and not yet stopped. */
const sounding = (): number =>
  context().nodes.filter((n) => n.start.mock.calls.length && !n.stop.mock.calls.length).length;

beforeEach(() => {
  vi.useFakeTimers();
  Context.instances = [];
  Context.resumeResult = null;
  doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { AudioContext: Context });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Optional recording unavailable')));
});
afterEach(() => {
  for (const audio of systems.splice(0)) audio.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('unlocking', () => {
  it('starts on the first gesture with the saved volumes, and only once', async () => {
    const { audio } = start();
    audio.setSettings({ masterVolume: 0.4, sfxVolume: 0.3, musicVolume: 0.2 });
    expect(Context.instances).toHaveLength(0);
    audio.unlock();
    // iOS: a source has to start inside the gesture itself.
    expect(context().nodes.some((n) => n.start.mock.calls.length > 0)).toBe(true);
    audio.unlock();
    await settle();
    expect(Context.instances).toHaveLength(1);
    expect(audio.diagnostics).toMatchObject({
      state: 'running',
      masterGain: 0.4,
      sfxGain: 0.3,
      musicGain: 0.2,
    });
  });
  it('opens silent when muted, and unmutes', async () => {
    const { audio } = start();
    audio.setSettings({ muted: true });
    audio.unlock();
    await settle();
    expect(audio.diagnostics.masterGain).toBe(0);
    audio.setSettings({ muted: false });
    expect(audio.diagnostics.masterGain).toBe(DEFAULT_CONFIG.audio.masterVolume);
  });
  it('survives a missing audio device and tries again on the next gesture', () => {
    const { audio, bus } = start();
    vi.stubGlobal('window', {
      AudioContext: class {
        constructor() {
          throw new Error('no device');
        }
      },
    });
    audio.unlock();
    expect(audio.isReady).toBe(false);
    expect(() => bus.emit('sonar:ping', { origin: { x: 0, y: 0, z: 0 } })).not.toThrow();
    vi.stubGlobal('window', { AudioContext: Context });
    audio.unlock();
    expect(audio.isReady).toBe(true);
  });
  it('tries again after a refused resume', async () => {
    const { audio } = start();
    Context.resumeResult = () => Promise.reject(new Error('not yet'));
    audio.unlock();
    await settle();
    expect(audio.diagnostics.state).toBe('suspended');
    Context.resumeResult = null;
    audio.unlock();
    await settle();
    expect(audio.diagnostics.state).toBe('running');
  });
});

describe('pausing and interruptions', () => {
  it('fades, then suspends; pause and a hidden tab are independent', async () => {
    const { audio } = start();
    audio.unlock();
    await settle();
    audio.setPaused(true);
    expect(audio.diagnostics.masterGain).toBe(0);
    await settle();
    expect(audio.diagnostics.state).toBe('suspended');
    hide(true);
    audio.setPaused(false);
    await settle();
    expect(audio.diagnostics.state).toBe('suspended');
    hide(false);
    await settle();
    expect(audio.diagnostics).toMatchObject({ state: 'running', masterGain: 0.6 });
  });
  it('ends in the last state asked for when pauses overlap', async () => {
    const { audio } = start();
    audio.unlock();
    await settle();
    for (const paused of [true, false, true, false]) audio.setPaused(paused);
    await settle();
    expect(audio.diagnostics.state).toBe('running');
    for (const paused of [true, false, true]) audio.setPaused(paused);
    await settle();
    expect(audio.diagnostics.state).toBe('suspended');
  });
  it('makes no sound and no captions for events while paused', async () => {
    const { audio, bus, heard } = start();
    audio.unlock();
    await settle();
    audio.setPaused(true);
    const before = context().nodes.length;
    bus.emit('sonar:ping', { origin: { x: 0, y: 0, z: 0 } });
    bus.emit('sub:collided', { depth: -10, speed: 3 });
    audio.playShutter();
    audio.update(frame());
    expect(context().nodes).toHaveLength(before);
    expect(heard).toEqual([]);
  });
  it('a gesture while paused does not wake a sleeping context', async () => {
    const { audio } = start();
    audio.unlock();
    await settle();
    audio.setPaused(true);
    await settle();
    audio.unlock();
    await settle();
    expect(audio.diagnostics.state).toBe('suspended');
  });
  it('comes back after iOS interrupts it, by itself or on the next touch', async () => {
    const { audio } = start();
    audio.unlock();
    await settle();
    const ctx = context();
    ctx.state = 'interrupted';
    ctx.onstatechange!();
    ctx.state = 'suspended';
    ctx.onstatechange!();
    await settle();
    expect(audio.diagnostics.state).toBe('running');
    ctx.state = 'interrupted';
    audio.unlock();
    await settle();
    expect(audio.diagnostics.state).toBe('running');
  });
  it('restarts a context that claims to run while its clock stands still', async () => {
    const { audio } = start();
    audio.unlock();
    await settle();
    const ctx = context();
    audio.idle();
    const suspends = ctx.suspend.mock.calls.length;
    vi.advanceTimersByTime(1000);
    audio.idle();
    expect(ctx.suspend).toHaveBeenCalledTimes(suspends);
    vi.advanceTimersByTime(1000);
    audio.idle();
    expect(ctx.suspend).toHaveBeenCalledTimes(suspends + 1);
    await settle();
    expect(ctx.state).toBe('running');
  });
});

describe('what is heard', () => {
  async function running() {
    const s = start();
    s.audio.unlock();
    await settle();
    return s;
  }
  const at = (t: number): void => {
    context().currentTime = t;
  };

  it('plays the fall from the surface to the site, and unpauses for it', async () => {
    const { audio, bus, heard } = await running();
    audio.setPaused(true);
    bus.emit('descent:start', { site: 'titanic', toDepthM: 3800 });
    expect(audio.isFalling).toBe(true);
    expect(audio.diagnostics.world?.phase).toBe('fall');
    for (let t = 1; t < 30; t++) {
      at(t);
      bus.emit('descent:depth', { depthM: t * 120, speed01: 0.8 });
    }
    // The dive's own frames may already be running underneath.
    audio.update(frame({ site: 'titanic' }));
    expect(audio.diagnostics.world?.phase).toBe('fall');
    at(31);
    bus.emit('descent:arrive', { site: 'titanic' });
    expect(audio.isFalling).toBe(false);
    expect(audio.diagnostics.world).toMatchObject({ phase: 'dive', site: 'titanic' });
    expect(heard).toEqual(['descent', 'arrive']);
  });
  it('joins a fall that began before the first gesture', () => {
    const { audio, bus } = start();
    bus.emit('descent:start', { site: 'bismarck', toDepthM: 4790 });
    audio.unlock();
    expect(audio.diagnostics.world).toMatchObject({ phase: 'fall', site: 'bismarck' });
  });
  it('gives up on a fall that nobody finishes', async () => {
    const { audio, bus } = await running();
    bus.emit('descent:start', { site: 'titanic', toDepthM: 3800 });
    at(10);
    audio.update(frame());
    expect(audio.diagnostics.world?.phase).toBe('dive');
  });
  it('sounds the line at home, at the depth scrolled to before the gesture', () => {
    const { audio, bus } = start();
    bus.emit('line:depth', { depthM: 2000 });
    audio.unlock();
    expect(audio.diagnostics.world?.phase).toBe('line');
  });
  it('answers a ping later for things further away, whenever the event arrives', async () => {
    const { bus } = await running();
    const ctx = context();
    const answer = (distanceM: number): number => {
      const from = ctx.nodes.length;
      bus.emit('sonar:return', {
        id: 'a',
        position: { x: distanceM, y: 0, z: 0 },
        distanceM,
        kind: 'wreck',
      });
      const starts = ctx.nodes
        .slice(from)
        .flatMap((n) => n.start.mock.calls.map((c) => c[0] as number));
      return Math.min(...starts.filter(Number.isFinite));
    };
    at(5);
    bus.emit('sonar:ping', { origin: { x: 0, y: 0, z: 0 } });
    expect(answer(150)).toBeCloseTo(6);
    expect(answer(300)).toBeCloseTo(7);
    // Reported as the light reaches it: still in time with the ping.
    at(5.8);
    expect(answer(150)).toBeCloseTo(6);
    at(6.5);
    expect(answer(150)).toBeCloseTo(6.5, 1);
  });
  it('captions what matters: echoes with a side, finds, lamps, contact', async () => {
    const { audio, bus } = await running();
    const text: string[] = [];
    audio.captions.on((c) => text.push(c.text));
    audio.update(frame({ lampsOn: false }));
    at(1);
    audio.update(frame({ lampsOn: true }));
    bus.emit('sonar:return', {
      id: 'w',
      position: { x: 90, y: -3800, z: 0 },
      distanceM: 90,
      kind: 'wreck',
    });
    bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: true });
    bus.emit('scan:complete', { poiId: 'bow', landmarkId: 'titanic', firstTime: false });
    bus.emit('sub:collided', { depth: -3800, speed: 3 });
    expect(text).toEqual([
      'Lamps on',
      'Echo: metal, right',
      'A low chord',
      'Already recorded',
      'Hull strikes the bottom',
    ]);
  });
  it('does not repeat a contact every frame', async () => {
    const { bus, heard } = await running();
    for (let i = 0; i < 10; i++) {
      at(1 + i / 60);
      bus.emit('sub:collided', { depth: -10, speed: 1 });
    }
    expect(heard).toEqual(['collision']);
  });
});

describe('teardown', () => {
  it('stops every source, closes the context and lets go of the page', async () => {
    const { audio, bus } = start();
    audio.unlock();
    await settle();
    bus.emit('descent:start', { site: 'monterey-canyon', toDepthM: 890 });
    bus.emit('descent:arrive', { site: 'monterey-canyon' });
    audio.update(frame({ site: 'monterey-canyon' }));
    bus.emit('moment:tension', { value: 0.8 });
    context().currentTime = 1;
    audio.update(frame({ site: 'monterey-canyon' }));
    expect(sounding()).toBeGreaterThan(10);
    audio.dispose();
    audio.dispose();
    expect(sounding()).toBe(0);
    expect(context().nodes.every((n) => n.connections.length === 0)).toBe(true);
    expect(context().close).toHaveBeenCalledOnce();
    const nodes = context().nodes.length;
    bus.emit('sonar:ping', { origin: { x: 0, y: 0, z: 0 } });
    audio.update(frame());
    audio.unlock();
    hide(true);
    expect(context().nodes).toHaveLength(nodes);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a caption handler may tear the scene down mid-sound', async () => {
    const { audio, bus } = start();
    audio.unlock();
    await settle();
    audio.captions.on(() => audio.dispose());
    expect(() => {
      bus.emit('sub:collided', { depth: -10, speed: 3 });
      audio.update(frame({ lampsOn: true }));
    }).not.toThrow();
    expect(sounding()).toBe(0);
  });
});
