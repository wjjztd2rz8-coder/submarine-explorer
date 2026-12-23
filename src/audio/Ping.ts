/**
 * The ping and what comes back.
 *
 * Outgoing: a clean A with its fifth above it, a soft edge so it can be pressed all day, and a breath of
 * noise that falls away with the wave of light. The tail is the place itself (AudioEngine space).
 * Coming back: first the ground, found by marching rays over the real terrain, then every object that
 * answers, each after its own journey and from its own side.
 */
import type { AudioEngine } from './AudioEngine.js';
import type { Bank } from './Bank.js';
import { castSonarRay } from './Sonar.js';
import type { TerrainSampler } from './events.js';
import { playTake, playTone } from './voices.js';

export type ReturnKind = 'wreck' | 'rock' | 'vent' | 'creature';
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Sound crosses seawater at about 1500 m/s, so an echo from 100 m is back in 0.13 s: too quick for the ear
 * to place. Echoes here travel at a fifth of that, and distance becomes something you can hear.
 */
export const ECHO_MPS = 300;
const MAX_DELAY_S = 4;
export const echoDelay = (distanceM: number): number =>
  Math.min(MAX_DELAY_S, (2 * Math.max(0, distanceM)) / ECHO_MPS);

const PING_HZ = 880;

/** Left/right position of a point for a listener facing `forward`, and whether it is behind. */
export function bearing(from: Vec3, forward: Vec3, to: Vec3): { pan: number; behind: boolean } {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const flat = Math.hypot(dx, dz);
  const facing = Math.hypot(forward.x, forward.z);
  if (flat < 1e-3 || facing < 1e-3) return { pan: 0, behind: false };
  const side = (dx * -forward.z + dz * forward.x) / (flat * facing);
  return { pan: side * 0.85, behind: dx * forward.x + dz * forward.z < 0 };
}

export class Ping {
  private sentAt = -Infinity;

  constructor(
    private readonly engine: AudioEngine,
    private readonly bank: Bank,
  ) {}

  /** `terrain` lets the seabed itself answer; without it only the space around the boat rings. */
  send(origin: Vec3, forward: Vec3, terrain: TerrainSampler | null): void {
    const { engine } = this;
    this.sentAt = engine.now;
    engine.duck('outside', 0.4, 1.1, 2.4);
    engine.duck('music', 0.45, 1.4, 3);
    // The body: a hair of downward glide is what makes a tone read as sonar rather than as a bell.
    playTone(engine, {
      bus: 'sonar',
      hz: PING_HZ * 1.012,
      toHz: PING_HZ,
      glideS: 0.09,
      partials: [
        [1, 1],
        [1.0016, 0.35],
        [1.4983, 0.2],
        [2, 0.075],
        [3, 0.02],
      ],
      attack: 0.007,
      hold: 0.05,
      decay: 2.9,
      gain: 0.32,
      send: 0.95,
    });
    // The transducer pushing on the water.
    playTone(engine, {
      bus: 'sonar',
      hz: 220,
      toHz: 176,
      attack: 0.004,
      decay: 0.28,
      gain: 0.16,
      send: 0.1,
    });
    // The wave going out.
    const { ctx } = engine;
    const at = ctx.currentTime;
    const air = ctx.createBufferSource();
    air.buffer = this.bank.get('white');
    air.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.6;
    band.frequency.setValueAtTime(2600, at);
    band.frequency.exponentialRampToValueAtTime(320, at + 2.6);
    const level = ctx.createGain();
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(0.085, at + 0.16);
    level.gain.setTargetAtTime(0, at + 0.2, 0.62);
    const send = ctx.createGain();
    send.gain.value = 0.5;
    air.connect(band).connect(level).connect(engine.bus('sonar'));
    level.connect(send).connect(engine.send('sonar'));
    engine.manageSources([air], [band, level, send]);
    air.start(at, Math.random() * 4);
    air.stop(at + 4.2);
    if (terrain) this.ground(origin, forward, terrain);
  }

  private ground(origin: Vec3, forward: Vec3, terrain: TerrainSampler): void {
    const hits: Array<{ delayS: number; rangeM: number; x: number; z: number }> = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dir = i === 8 ? { x: 0, y: -1, z: 0 } : { x: Math.sin(a), y: -0.12, z: -Math.cos(a) };
      const hit = castSonarRay(origin, dir, terrain, {
        maxRangeM: 560,
        stepM: 14,
        speedOfSoundMps: ECHO_MPS,
      });
      if (hit) hits.push({ ...hit, x: origin.x + dir.x * 100, z: origin.z + dir.z * 100 });
    }
    hits.sort((a, b) => a.rangeM - b.rangeM);
    let last = -1;
    let count = 0;
    for (const hit of hits) {
      // Echoes closer together than this fuse into one anyway.
      if (hit.delayS - last < 0.09 || count >= 5) continue;
      last = hit.delayS;
      count++;
      const { pan } = bearing(origin, forward, { x: hit.x, y: 0, z: hit.z });
      playTone(this.engine, {
        bus: 'sonar',
        hz: PING_HZ,
        attack: 0.03,
        decay: 0.8,
        gain: 0.05 * Math.sqrt(40 / (40 + hit.rangeM)),
        pan,
        send: 0.8,
        delay: Math.max(0.12, hit.delayS),
        lowpass: 1500 - hit.rangeM * 1.4,
      });
    }
  }

  /** Something answers. Returns the seconds until it is heard. */
  answer(
    from: Vec3,
    forward: Vec3,
    position: Vec3,
    distanceM: number,
    kind: ReturnKind,
    whale: boolean,
  ): number {
    const { engine, bank } = this;
    // Timed from the ping, not from the event: a caller may report everything at once or as the wave lands.
    const sent = engine.now - this.sentAt < MAX_DELAY_S + 2 ? this.sentAt : engine.now;
    const delay = Math.max(0.01, sent + echoDelay(distanceM) - engine.now);
    const { pan, behind } = bearing(from, forward, position);
    const near = Math.sqrt(60 / (60 + Math.max(0, distanceM)));
    const place = {
      bus: 'sonar' as const,
      pan,
      delay,
      send: 0.55 + 0.35 * (1 - near),
      lowpass: (behind ? 2600 : 5200) * (0.5 + 0.5 * near),
    };
    // Everything carries a little of the ping home, so it is heard as an answer.
    const echo = (gain: number, lowpass: number): void =>
      playTone(engine, {
        ...place,
        hz: PING_HZ,
        attack: 0.02,
        decay: 0.7,
        gain: gain * near,
        lowpass,
      });
    if (kind === 'wreck') {
      // A free steel bar: overtones at 2.76 and 5.4 times the lowest. Two bars a little apart beat slowly.
      echo(0.1, 3000);
      for (const [hz, level] of [
        [293.7, 0.17],
        [297.2, 0.1],
      ] as const)
        playTone(engine, {
          ...place,
          hz,
          partials: [
            [1, 0.8],
            [2.756, 1],
            [5.404, 0.42],
            [8.933, 0.12],
          ],
          attack: 0.004,
          decay: 3.4,
          gain: level * near,
        });
      playTake(engine, bank.get('tick'), { ...place, gain: 0.12 * near, rate: 0.8 });
    } else if (kind === 'rock') {
      echo(0.08, 1100);
      playTone(engine, {
        ...place,
        hz: 330,
        toHz: 294,
        glideS: 0.12,
        partials: [
          [1, 1],
          [1.51, 0.3],
        ],
        attack: 0.012,
        decay: 0.42,
        gain: 0.2 * near,
        lowpass: 900,
      });
      playTake(engine, bank.get('rock'), { ...place, gain: 0.16 * near, lowpass: 800 });
    } else if (kind === 'vent') {
      echo(0.07, 1800);
      playTake(engine, bank.get('white'), {
        ...place,
        gain: 0.17 * near,
        attack: 0.18,
        seconds: 0.5,
        lowpass: 1300,
        highpass: 380,
      });
      playTake(engine, bank.get('bubbles'), { ...place, gain: 0.16 * near });
    } else if (whale) {
      // A sperm whale answers in its own clicks: a coda of five.
      [0, 0.26, 0.52, 0.72, 0.92].forEach((beat) =>
        playTake(engine, bank.get('whaleClick'), {
          ...place,
          delay: delay + beat,
          gain: 0.3 * near,
          lowpass: 6500,
        }),
      );
    } else {
      // Flesh hardly reflects at all: soft, round, slightly alive.
      echo(0.05, 1200);
      playTone(engine, {
        ...place,
        hz: 523.3,
        toHz: 587.3,
        glideS: 0.5,
        partials: [
          [1, 1],
          [2, 0.12],
        ],
        attack: 0.14,
        hold: 0.1,
        decay: 1.5,
        gain: 0.11 * near,
        vibrato: { hz: 4.6, cents: 14 },
        lowpass: 1800,
      });
    }
    return delay;
  }
}
