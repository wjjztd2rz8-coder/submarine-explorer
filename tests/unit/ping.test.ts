import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, PING, siteWater } from '../../src/core/Config.js';
import { defaultSettings } from '../../src/core/Save.js';
import { EventBus } from '../../src/core/EventBus.js';
import { resolveEffective } from '../../src/game/EffectiveSettings.js';
import { ControlCues } from '../../src/game/ControlCues.js';
import { Helper, Ping, PressToRecord, type Answer } from '../../src/game/Ping.js';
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
  it('pings once, on arrival, and only gives directions after that', () => {
    const h = new Helper();
    const pings = run(h, PING.helpWordsS * 4, () => 400);
    expect(pings).toHaveLength(1);
    expect(pings[0]).toBeCloseTo(PING.arrivalS, 1);
    expect(h.words).toBe(true);
    h.found();
    expect(run(h, 20, () => 400)).toEqual([]);
    // Getting closer is getting somewhere.
    run(h, 3, (t) => 380 - t * 15);
    expect(h.words).toBe(false);
  });
});

describe('PressToRecord', () => {
  const TAP = 0.2;
  /** Holds for `holdS`, lets go, and reports what came of it. */
  const act = (press: PressToRecord, holdS: number, subject: boolean) => {
    const pings: number[] = [];
    let recordS = 0;
    for (let i = 0; i * DT < holdS + 0.5; i++) {
      const held = i * DT < holdS;
      if (press.update(DT, i === 0, held, false, subject)) recordS += DT;
      if (press.ping) pings.push(i * DT);
    }
    return { pings, recordS };
  };
  it('pings at once with nothing near, and never records', () => {
    expect(act(new PressToRecord(TAP), 2, false)).toEqual({ pings: [0], recordS: 0 });
  });
  it('near a subject a tap still pings on release, and a hold records without a ping', () => {
    const tap = act(new PressToRecord(TAP), 0.1, true);
    expect(tap.recordS).toBe(0);
    expect(tap.pings).toHaveLength(1);
    expect(tap.pings[0]).toBeLessThan(0.17);
    const hold = act(new PressToRecord(TAP), 1.2, true);
    expect(hold.pings).toEqual([]);
    expect(hold.recordS).toBeGreaterThan(0.95);
  });
  it('sees a tap that began and ended between two frames', () => {
    const press = new PressToRecord(TAP);
    press.update(DT, true, false, false, true);
    expect(press.ping).toBe(true);
  });
  it('needs a fresh press after a find', () => {
    const press = new PressToRecord(TAP);
    press.update(DT, true, true, false, true);
    for (let t = 0; t < 1; t += DT) press.update(DT, false, true, false, true);
    press.recorded();
    expect(press.update(DT, false, true, false, true)).toBe(false);
    press.update(DT, false, false, false, true);
    expect(press.ping).toBe(false);
    expect(act(press, 1, true).recordS).toBeGreaterThan(0.7);
  });
});

describe('ControlCues', () => {
  const still = { dt: DT, throttle: 0, yaw: 0, ballast: 0, inReach: false };
  const run = (cues: ControlCues, seconds: number, over: Partial<typeof still> = {}): void => {
    for (let t = 0; t < seconds; t += DT) cues.update({ ...still, ...over });
  };
  it('names the ping until it is used, and again after a while with nothing in reach', () => {
    const cues = new ControlCues(['move', 'up', 'down']);
    run(cues, 120);
    expect(cues.visible).toEqual(['ping']);
    cues.pinged();
    expect(cues.visible).toEqual([]);
    run(cues, PING.cueAgainS - 1);
    expect(cues.visible).toEqual([]);
    run(cues, 2);
    expect(cues.visible).toEqual(['ping']);
    run(cues, 1, { inReach: true });
    expect(cues.visible).toEqual([]);
  });
  it('shows up and down together once the first two are known, until both are used', () => {
    const cues = new ControlCues(['move', 'ping']);
    run(cues, 2, { ballast: 1 });
    expect(cues.visible).toEqual(['up', 'down']);
    run(cues, 10);
    expect(cues.visible).toEqual(['up', 'down']);
    run(cues, 1, { ballast: -1 });
    expect(cues.visible).toEqual([]);
  });
});

describe('recording', () => {
  const scan = resolveEffective(defaultSettings(DEFAULT_CONFIG), 'arcade', null).scan;
  const thing = (id: string, x: number, z = -40): ScanTarget => ({
    id,
    name: id,
    landmarkId: 's',
    position: new Vector3(x, -100, z),
    radius: 60,
    scanSeconds: 2,
  });
  const north = new Vector3(0, 0, -1);
  const here = new Vector3(0, -100, 0);
  const setup = () => {
    const bus = new EventBus();
    const complete = vi.fn();
    bus.on('scan:complete', ({ poiId }) => complete(poiId));
    return { complete, scanner: new Scanner(scan, bus) };
  };
  const hold = (scanner: Scanner, seconds: number, held = true): void => {
    for (let t = 0; t < seconds; t += DT) scanner.update(DT, here, north, held);
  };
  it('never happens without holding, however long the boat looks', () => {
    const { scanner, complete } = setup();
    scanner.setTargets([thing('goal', 0)]);
    scanner.setObjective('goal');
    for (let t = 0; t < 30; t += DT)
      scanner.update(DT, new Vector3(0, -100, 30 - t * 2), north, false);
    expect(complete).not.toHaveBeenCalled();
    expect(scanner.view.candidateId).toBe('goal');
    hold(scanner, scan.holdSeconds! + 0.1);
    expect(complete).toHaveBeenCalledWith('goal');
  });
  it('offers what is nearest the middle of the screen, with a head start for the goal', () => {
    const { scanner } = setup();
    scanner.setTargets([thing('goal', -30), thing('other', 5)]);
    scanner.setObjective('goal');
    hold(scanner, DT, false);
    expect(scanner.view.candidateId).toBe('other');
    scanner.viewAngle = (p) => (p.x < 0 ? 12 : 4);
    scanner.resetDive();
    hold(scanner, DT, false);
    expect(scanner.view.candidateId).toBe('goal');
  });
  it('offers animals only close by, and nothing while a moment has the floor', () => {
    const { scanner } = setup();
    scanner.setExtraTargets([thing('life:fish', 0, -(scan.animalRangeM! + 5))]);
    hold(scanner, DT, false);
    expect(scanner.view.candidateId).toBeNull();
    scanner.setExtraTargets([thing('life:fish', 0, -20)]);
    hold(scanner, DT, false);
    expect(scanner.view.candidateId).toBe('life:fish');
    scanner.held = true;
    hold(scanner, 3);
    expect(scanner.view.candidateId).toBeNull();
    expect(scanner.scannedThisDive.size).toBe(0);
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
