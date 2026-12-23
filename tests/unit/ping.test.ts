import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, PING, siteWater } from '../../src/core/Config.js';
import { defaultSettings } from '../../src/core/Save.js';
import { EventBus } from '../../src/core/EventBus.js';
import { resolveEffective } from '../../src/game/EffectiveSettings.js';
import { Helper, Ping, type Answer } from '../../src/game/Ping.js';
import { Scanner, type ScanTarget } from '../../src/game/Scanner.js';
import { sampleAtmosphere } from '../../src/render/Atmosphere.js';
import { locate } from '../../src/ui/FindMarks.js';

const DT = 1 / 30;
const at = (id: string, z: number, x = 0) => ({ id, position: new Vector3(x, 0, z) });

describe('Ping', () => {
  it('is answered in order of distance, each when the pulse gets there', () => {
    const ping = new Ping();
    const heard: [string, number][] = [];
    expect(ping.send(new Vector3(), [at('far', -375), at('near', -125)], null)).toBe(true);
    for (let t = 0; t < 4; t += DT) ping.tick(DT, (a) => heard.push([a.id, t]));
    expect(heard.map(([id]) => id)).toEqual(['near', 'far']);
    expect(heard[0]![1]).toBeCloseTo(125 / PING.speedMps, 1);
    expect(heard[1]![1]).toBeCloseTo(375 / PING.speedMps, 1);
  });
  it('hears the objective from any distance, and nothing else past its reach', () => {
    const ping = new Ping();
    const far = PING.reachM * 5;
    ping.send(new Vector3(), [at('goal', -far), at('other', -far)], 'goal');
    expect(ping.answers.map((a) => a.id)).toEqual(['goal']);
    // The player is not kept waiting for real sound to come back.
    expect(ping.answers[0]!.age).toBeGreaterThanOrEqual(-PING.maxDelayS);
  });
  it('has to recharge, goes quiet by itself and forgets what was recorded', () => {
    const ping = new Ping();
    const targets = [at('a', -50)];
    ping.send(new Vector3(), targets, null);
    expect(ping.send(new Vector3(), targets, null)).toBe(false);
    for (let t = 0; t < PING.rechargeS + DT; t += DT) ping.tick(DT, () => {});
    expect(ping.charge).toBe(1);
    expect(ping.send(new Vector3(), targets, null)).toBe(true);
    ping.forget('a');
    expect(ping.answers).toHaveLength(0);
    for (let t = 0; t < 60; t += DT) ping.tick(DT, () => {});
    expect(ping.age).toBe(-1);
  });
  it('keeps one glint per place when pinged again', () => {
    const ping = new Ping();
    const live = (): Answer[] => ping.answers.filter((a) => a.age >= 0);
    for (let n = 0; n < 3; n++) {
      ping.send(new Vector3(), [at('a', -100)], 'a');
      for (let t = 0; t < PING.rechargeS + DT; t += DT) {
        ping.tick(DT, () => {});
        expect(live().length).toBeLessThanOrEqual(1);
      }
    }
    expect(live()).toHaveLength(1);
  });
});

describe('Helper', () => {
  const run = (h: Helper, seconds: number, distance: (t: number) => number): number[] => {
    const pings: number[] = [];
    for (let t = 0; t < seconds; t += DT)
      if (h.tick(DT, { recording: false, objectiveId: 'goal', distanceM: distance(t) }))
        pings.push(t);
    return pings;
  };
  it('pings on arrival, then again and in words for a player who gets nowhere', () => {
    const h = new Helper();
    const pings = run(h, PING.helpWordsS + 1, () => 400);
    expect(pings[0]).toBeCloseTo(PING.arrivalS, 1);
    expect(pings[1]).toBeCloseTo(PING.helpPingS, 1);
    expect(h.words).toBe(true);
    // Getting closer is getting somewhere.
    run(h, 3, (t) => 380 - t * 15);
    expect(h.words).toBe(false);
  });
  it('leaves a player who is on the way alone', () => {
    const h = new Helper();
    h.playerPinged();
    expect(run(h, 60, (t) => 800 - t * 10)).toEqual([]);
    expect(h.words).toBe(false);
  });
});

describe('recording by lamplight', () => {
  const scan = resolveEffective(defaultSettings(DEFAULT_CONFIG), 'arcade', null).scan;
  const thing = (id: string, z: number): ScanTarget => ({
    id,
    name: id,
    landmarkId: 's',
    position: new Vector3(0, -100, z),
    radius: 60,
    scanSeconds: 2,
  });
  const north = new Vector3(0, 0, -1);
  const approach = (scanner: Scanner, seconds: number, speed = 6): Vector3 => {
    const p = new Vector3(0, -100, 60);
    for (let t = 0; t < seconds; t += DT) {
      scanner.update(DT, p, north, false);
      p.z -= speed * DT;
    }
    return p;
  };
  it('needs an approach, an aim and lit lamps, and then no button', () => {
    for (const { lit, speed, done } of [
      { lit: true, speed: 6, done: true },
      { lit: false, speed: 6, done: false },
      { lit: true, speed: 0, done: false },
    ]) {
      const bus = new EventBus();
      const complete = vi.fn();
      bus.on('scan:complete', complete);
      const scanner = new Scanner(scan, bus);
      scanner.setTargets([thing('goal', -30)]);
      scanner.setObjective('goal');
      scanner.lit = lit;
      approach(scanner, 10, speed);
      expect(complete, JSON.stringify({ lit, speed })).toHaveBeenCalledTimes(done ? 1 : 0);
    }
  });
  it('an animal in front never takes the lamps from the objective behind it', () => {
    const bus = new EventBus();
    const order: string[] = [];
    bus.on('scan:complete', ({ poiId }) => order.push(poiId));
    const scanner = new Scanner(scan, bus);
    scanner.setTargets([thing('goal', -30)]);
    scanner.setExtraTargets([thing('life:fish', 0)]);
    scanner.setObjective('goal');
    scanner.lit = true;
    approach(scanner, 9);
    expect(order[0]).toBe('goal');
  });
});

it('locates a point on screen, or the way to turn', () => {
  const camera = new PerspectiveCamera(60, 1);
  camera.updateMatrixWorld();
  expect(locate(camera, new Vector3(0, 0, -50))).toMatchObject({ onScreen: true, x: 0.5, y: 0.5 });
  const right = locate(camera, new Vector3(100, 0, -5));
  expect(right.onScreen).toBe(false);
  expect(Math.cos(right.angle)).toBeGreaterThan(0.95);
  const behindLeft = locate(camera, new Vector3(-50, 0, 60));
  expect(behindLeft.onScreen).toBe(false);
  expect(Math.cos(behindLeft.angle)).toBeLessThan(0);
});

it('grows steadily darker with depth, and clear water carries daylight deeper', () => {
  const light = (site: string, y: number): number => {
    const s = sampleAtmosphere(siteWater(site, DEFAULT_CONFIG.water), y);
    return s.ambientIntensity + s.sunIntensity;
  };
  for (const site of ['titanic', 'hunga-tonga-caldera']) {
    let last = Infinity;
    for (let y = 0; y >= -4000; y -= 20) {
      const now = light(site, y);
      expect(now).toBeLessThanOrEqual(last + 1e-6);
      last = now;
    }
  }
  expect(light('hunga-tonga-caldera', -150)).toBeGreaterThan(light('titanic', -150) * 1.5);
});
