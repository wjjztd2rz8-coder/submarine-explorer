/**
 * Runs the game's real sound code inside an OfflineAudioContext and hands back the samples.
 * Driven by render.mjs. Scenes are scripts of bus events and per-frame state, so what is measured is what
 * players hear, at the default volume settings.
 */
import { AudioEngine } from '../../src/audio/AudioEngine.js';
import { SoundWorld } from '../../src/audio/SoundWorld.js';
import { CaptionBus, type AudioFrameInput } from '../../src/audio/events.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { EventBus } from '../../src/core/EventBus.js';

const RATE = 48000;
const STEP = 1 / 20;

interface Stage {
  bus: EventBus;
  world: SoundWorld;
}
interface Scene {
  seconds: number;
  /** At fixed times. */
  at?: Array<[number, (s: Stage) => void]>;
  /** At every step. */
  each?: (t: number, s: Stage) => void;
  /** Hear one side of the mix alone. */
  volumes?: { effects: number; music: number };
}

const at0 = { x: 0, y: 0, z: 0 };
const north = { x: 0, y: 0, z: -1 };
const dive = (
  site: string | null,
  depth: number,
  patch: Partial<AudioFrameInput> = {},
): AudioFrameInput => ({
  site,
  depth: -depth,
  throttle: 0,
  ballast: 0,
  speed: 0,
  position: at0,
  forward: north,
  ...patch,
});
const ping = (s: Stage): void => s.bus.emit('sonar:ping', { origin: at0 });
const returns = (
  s: Stage,
  kind: 'wreck' | 'rock' | 'vent' | 'creature',
  x: number,
  z: number,
): void =>
  s.bus.emit('sonar:return', {
    id: kind,
    position: { x, y: 0, z },
    distanceM: Math.hypot(x, z),
    kind,
  });
const ease = (t: number): number => t * t * (3 - 2 * t);
const cue = (seconds: number, play: (s: Stage) => void): Scene => ({ seconds, at: [[0.1, play]] });

/** A fall the way the game does it: slow start, long run, soft landing, then the site. */
function fall(site: string, toDepthM: number, seconds: number, after: number): Scene {
  const start = 2;
  let last = 0;
  let passed = 0;
  let landed = false;
  return {
    seconds: start + seconds + after,
    at: [[start, (s) => s.bus.emit('descent:start', { site, toDepthM })]],
    each(t, s) {
      if (t < start) return s.bus.emit('line:depth', { depthM: 0 });
      const p = Math.min(1, (t - start) / seconds);
      if (p >= 1) {
        if (!landed) s.bus.emit('descent:arrive', { site });
        landed = true;
        return s.world.update(dive(site, toDepthM));
      }
      const depthM = toDepthM * ease(p);
      const speed01 = Math.min(1, ((depthM - last) / STEP / toDepthM) * seconds * 0.6);
      last = depthM;
      s.bus.emit('descent:depth', { depthM, speed01 });
      const marks = [0.03, 0.09, 0.2, 0.36, 0.55, 0.74];
      if (passed < marks.length && depthM / toDepthM >= marks[passed]!)
        s.bus.emit('descent:milestone', { id: `m${passed++}`, depthM });
    },
  };
}

const vents = [{ id: 'v', kind: 'vent' as const, position: { x: 0, y: 0, z: 0 } }];
const wrecks = [{ id: 'w', kind: 'wreck' as const, position: { x: 30, y: 0, z: -40 } }];
/** Sit at a site; if it has a vent, drive up to it and away again. */
function stay(
  site: string,
  depth: number,
  seconds: number,
  patch: Partial<AudioFrameInput> = {},
): Scene {
  return {
    seconds,
    each: (t, s) => {
      const z = patch.soundSites === vents ? 6 + 150 * Math.abs(1 - (2 * t) / seconds) : 0;
      s.world.update(
        dive(site, depth, {
          ...patch,
          position: { x: patch.soundSites === vents ? 5 : 0, y: 0, z },
        }),
      );
    },
  };
}

function moment(site: string, depth: number): Scene {
  return {
    seconds: 40,
    at: [
      [4, (s) => s.bus.emit('moment:start', { site, id: 'm' })],
      [28, (s) => s.bus.emit('moment:end', { site, id: 'm' })],
    ],
    each(t, s) {
      if (t > 4 && t < 28) s.bus.emit('moment:tension', { value: Math.min(1, (t - 4) / 18) });
      s.world.update(dive(site, depth));
    },
  };
}

const scenes: Record<string, () => Scene> = {
  'cue-ping': () => cue(8, ping),
  'cue-ping-returns': () =>
    cue(9, (s) => {
      ping(s);
      returns(s, 'rock', -90, -60);
      returns(s, 'wreck', 160, -170);
      returns(s, 'creature', -260, -300);
    }),
  'cue-return-wreck': () => cue(6, (s) => returns(s, 'wreck', 30, -40)),
  'cue-return-rock': () => cue(5, (s) => returns(s, 'rock', 30, -40)),
  'cue-return-vent': () => cue(5, (s) => returns(s, 'vent', 30, -40)),
  'cue-return-creature': () => cue(5, (s) => returns(s, 'creature', 30, -40)),
  'cue-return-whale': () =>
    cue(6, (s) => {
      s.world.startFall('hudson-canyon', 700, true);
      s.bus.emit('descent:arrive', { site: 'hudson-canyon' });
      returns(s, 'creature', 90, -160);
    }),
  'cue-find': () =>
    cue(9, (s) => s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: true })),
  'cue-find-wreck': () => ({
    seconds: 14,
    at: [[4, (s) => s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: true })]],
    each: (_t, s) => s.world.update(dive('titanic', 3800)),
  }),
  'cue-find-repeat': () =>
    cue(4, (s) => s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: false })),
  'cue-contact-soft': () => cue(3, (s) => s.bus.emit('sub:collided', { depth: -100, speed: 0.5 })),
  'cue-contact-hard': () => cue(5, (s) => s.bus.emit('sub:collided', { depth: -100, speed: 5 })),
  'cue-emergency': () =>
    cue(6, (s) => s.bus.emit('sub:emergencyBlow', { depth: -100, lockSeconds: 5 })),
  'cue-hull': () => ({
    seconds: 24,
    at: [0, 4, 8, 12, 16, 20].map((t, i): [number, (s: Stage) => void] => [
      t + 0.1,
      (s) => s.bus.emit('sub:hullStress', { stress: i / 5, cause: 'pressure', depth: -3000 }),
    ]),
  }),
  'cue-boat': () => ({
    // Lamps on and off, up on the tanks, down on the tanks, full ahead, stop.
    seconds: 24,
    each: (t, s) =>
      s.world.update(
        dive('blake-plateau-corals', 750, {
          lampsOn: t > 1.5 && t < 4,
          ballast: t > 6 && t < 8 ? 1 : t > 9 && t < 11 ? -1 : 0,
          throttle: t > 13 && t < 19 ? 1 : 0,
          speed: t > 13 && t < 21 ? 9 : 0,
        }),
      ),
  }),
  'cue-recording': () => ({
    seconds: 13,
    at: [
      [2, (s) => s.bus.emit('scan:started', { poiId: '' })],
      [5.5, (s) => s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: true })],
    ],
    each(t, s) {
      if (t > 2 && t < 5.5) s.bus.emit('scan:progress', { poiId: '', progress: (t - 2) / 3.5 });
      s.world.update(dive('lost-city', 750));
    },
  }),
  'cue-small': () => ({
    seconds: 7,
    at: [
      [0.1, (s) => s.world.shutter()],
      [1.5, (s) => s.world.manipulator()],
      [3.5, (s) => s.world.notice()],
    ],
  }),
  'line-scroll': () => ({
    seconds: 46,
    // Rest at the surface, go down the whole ocean, rest at the bottom, come back up quickly.
    each: (t, s) => {
      const down = ease(Math.min(1, Math.max(0, (t - 10) / 22)));
      const up = ease(Math.min(1, Math.max(0, (t - 38) / 5)));
      s.bus.emit('line:depth', { depthM: 10935 * down ** 2 * (1 - up) });
    },
  }),
  'fall-titanic': () => fall('titanic', 3800, 36, 12),
  'fall-titanic-score-only': () => ({
    ...fall('titanic', 3800, 36, 12),
    volumes: { effects: 0, music: 0.5 },
  }),
  'fall-titanic-effects-only': () => ({
    ...fall('titanic', 3800, 36, 12),
    volumes: { effects: 0.8, music: 0 },
  }),
  'fall-blue-hole': () => fall('great-blue-hole', 120, 25, 10),
  'fall-challenger': () => fall('challenger-deep', 10935, 45, 12),
  'site-titanic': () => stay('titanic', 3800, 50, { soundSites: wrecks }),
  'site-bismarck': () => stay('bismarck', 4790, 40, { soundSites: wrecks }),
  'site-endurance': () => stay('endurance', 3008, 50, { soundSites: wrecks }),
  'site-lost-city': () => stay('lost-city', 750, 40, { soundSites: vents }),
  'site-beebe': () => stay('beebe-vent-field', 4960, 40, { soundSites: vents }),
  'site-axial': () => stay('axial-seamount-ashes', 1540, 40, { soundSites: vents }),
  'site-kamaehuakanaloa': () => stay('kamaehuakanaloa', 1000, 40, { soundSites: vents }),
  'site-hunga': () => stay('hunga-tonga-caldera', 150, 40, { soundSites: vents }),
  'site-blue-hole': () => stay('great-blue-hole', 30, 40),
  'site-hudson': () => stay('hudson-canyon', 700, 50),
  'site-monterey': () => stay('monterey-canyon', 890, 40),
  'site-blake': () => stay('blake-plateau-corals', 750, 40),
  'site-challenger': () => stay('challenger-deep', 10920, 40),
  'moment-monterey': () => moment('monterey-canyon', 890),
  'moment-kamaehuakanaloa': () => moment('kamaehuakanaloa', 1000),
  'moment-axial': () => moment('axial-seamount-ashes', 1540),
  'moment-titanic': () => moment('titanic', 3800),
  // Three minutes as played: the fall, drive in, ping, find, ping again, leave the lamps on the wreck.
  'dive-titanic': () => {
    const down = fall('titanic', 3800, 34, 0);
    const land = 36;
    const on = [...(down.at ?? [])];
    for (const t of [44, 58, 63, 90, 118]) {
      on.push([
        t,
        (s) => {
          ping(s);
          returns(s, 'wreck', 40, -120 + (t - 44));
          returns(s, 'rock', -130, 40);
          if (t === 90) returns(s, 'creature', -60, -20);
        },
      ]);
    }
    on.push(
      [74, (s) => s.bus.emit('scan:started', { poiId: '' })],
      [77.5, (s) => s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: true })],
    );
    return {
      seconds: 130,
      at: on,
      each(t, s) {
        if (t < land + 0.1) return down.each!(t, s);
        if (t > 74 && t < 77.5)
          s.bus.emit('scan:progress', { poiId: '', progress: (t - 74) / 3.5 });
        const going = (t > 48 && t < 56) || (t > 66 && t < 72) || (t > 96 && t < 104);
        s.world.update(
          dive('titanic', 3800, {
            throttle: going ? 1 : 0,
            speed: going ? 8 : 0,
            lampsOn: t > 40,
            soundSites: wrecks,
          }),
        );
      },
    };
  },
  'stack-worst': () => ({
    // Everything at once: does the master chain hold?
    seconds: 8,
    at: [0.1, 0.4, 0.7, 1, 1.3].map((t): [number, (s: Stage) => void] => [
      t,
      (s) => {
        ping(s);
        for (let i = 0; i < 6; i++) returns(s, 'wreck', 20 + i * 5, -20);
        s.bus.emit('scan:complete', { poiId: '', landmarkId: '', firstTime: true });
        s.bus.emit('sub:emergencyBlow', { depth: -100, lockSeconds: 5 });
      },
    ]),
  }),
};

function seedRandom(seed: number): void {
  let a = seed;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function render(name: string, seed: number) {
  seedRandom(seed);
  const scene = scenes[name]!();
  const ctx = new OfflineAudioContext(2, Math.ceil(scene.seconds * RATE), RATE);
  const engine = new AudioEngine(DEFAULT_CONFIG.audio, ctx);
  const { sfxVolume, musicVolume } = DEFAULT_CONFIG.audio;
  engine.setVolumes(scene.volumes ?? { effects: sfxVolume, music: musicVolume }, true);
  const bus = new EventBus();
  const captions: Array<[number, string]> = [];
  const captionBus = new CaptionBus();
  captionBus.on((c) => captions.push([Math.round(ctx.currentTime * 10) / 10, c.text]));
  const world = new SoundWorld(engine, bus, captionBus);
  // Gently rolling ground 25 m below, with a wall to the east.
  world.setTerrain({
    sampleHeight: (x, z) =>
      -25 + 6 * Math.sin(x / 60) * Math.cos(z / 80) + Math.max(0, x - 180) * 0.8,
  });
  const built = performance.now();
  world.bank.buildAll();
  const bankMs = performance.now() - built;
  world.bank.space('abyss', (buffer) => engine.setSpace(buffer));
  const stage: Stage = { bus, world };
  let scriptMs = 0;
  let maxStepMs = 0;
  let maxStepAt = 0;
  let maxVoices = 0;
  let steps = 0;
  const pending = [...(scene.at ?? [])].sort((a, b) => a[0] - b[0]);
  const step = (t: number): void => {
    const begun = performance.now();
    while (pending.length && pending[0]![0] <= t) pending.shift()![1](stage);
    scene.each?.(t, stage);
    const ms = performance.now() - begun;
    scriptMs += ms;
    steps++;
    if (ms > maxStepMs) {
      maxStepMs = ms;
      maxStepAt = t;
    }
    maxVoices = Math.max(maxVoices, engine.voices);
  };
  for (let t = STEP; t < scene.seconds - 0.05; t += STEP)
    void ctx.suspend(t).then(() => {
      step(t);
      void ctx.resume();
    });
  const begun = performance.now();
  const buffer = await ctx.startRendering();
  const wallMs = performance.now() - begun;
  const interleaved = new Float32Array(buffer.length * 2);
  const [l, r] = [buffer.getChannelData(0), buffer.getChannelData(1)];
  for (let i = 0; i < buffer.length; i++) {
    interleaved[i * 2] = l[i]!;
    interleaved[i * 2 + 1] = r[i]!;
  }
  const blob = new Blob([interleaved.buffer]);
  const samples = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]!);
    reader.readAsDataURL(blob);
  });
  return {
    samples,
    captions,
    cpu: {
      bankMs,
      audioShare: (wallMs - scriptMs) / (scene.seconds * 1000),
      stepMs: scriptMs / Math.max(1, steps),
      maxStepMs,
      maxStepAt,
      maxVoices,
    },
  };
}

Object.assign(window, { audioScenes: Object.keys(scenes), renderAudio: render });
