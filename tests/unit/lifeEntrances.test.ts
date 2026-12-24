// @ts-nocheck
import { readFileSync } from 'node:fs';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Life } from '../../src/world/life/Life';
import { parseLifeDoc } from '../../src/world/life/tables';

const doc = parseLifeDoc(JSON.parse(readFileSync('public/data/life/life.json', 'utf8')));
const FOG = 0.0036;

/** Swims a minute of a dive and notes every animal that came or went where it could be seen. */
function dive(site: string, depth: number, rare = false) {
  const sub = { x: 0, y: -depth, z: 0, vx: 0, vy: 0, vz: 0 };
  Object.assign(sub, { fx: 0, fy: 0, fz: -1, speed: 0, lightsOn: true, hullR: 5 });
  const life = new Life({
    tier: 'high',
    table: doc.sites[site],
    env: { groundAt: (x, z) => -depth - 16 + 5 * Math.sin(x / 40) * Math.cos(z / 50) },
    scene: new Scene(),
    landmarkId: site,
    seed: 3,
  });
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  const v = new Vector3();
  const visible = (a) => {
    const size = a.def.size * a.def.visScale * a.scale;
    const d = v.set(a.x, a.y, a.z).distanceTo(camera.position);
    const deep = -v.applyMatrix4(camera.matrixWorldInverse).z;
    v.set(a.x, a.y, a.z).project(camera);
    if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return false;
    const lamps = depth > 450 && a.def.glow === 'none' ? Math.min(1, (60 / d) ** 0.75) : 1;
    const px = (size / (2 * Math.tan(Math.PI / 6) * deep)) * 720;
    return px * Math.exp(-((FOG * deep) ** 2)) * lamps > 5;
  };
  const wrong = [];
  let visitor = null;
  let before = new Map();
  let yaw = 0;
  const dt = 1 / 20;
  for (let i = 0; i < 1200; i++) {
    const t = i * dt;
    if (!rare) {
      // Ahead, a turn at 25 degrees a second, ahead again.
      if (t % 20 > 12 && t % 20 < 15) yaw += dt * 0.44 * (t % 40 > 20 ? -1 : 1);
      sub.x += Math.sin(yaw) * 8 * dt;
      sub.z -= Math.cos(yaw) * 8 * dt;
      Object.assign(sub, { fx: Math.sin(yaw), fz: -Math.cos(yaw), speed: 8 });
    }
    camera.position.set(sub.x - sub.fx * 25, sub.y + 8, sub.z - sub.fz * 25);
    camera.lookAt(sub.x + sub.fx * 20, sub.y, sub.z + sub.fz * 20);
    camera.updateMatrixWorld();
    life.update(dt, sub, camera, 720, FOG);
    if (rare && i === 20) life.sim.spawnRare(sub);
    const now = new Map();
    for (const a of life.sim.pool)
      if (a.alive) now.set(`${a.def.id}#${a.id}.${a.group.id}`, { ...a });
    if (i > 0) {
      for (const [k, a] of now) if (!before.has(k) && visible(a)) wrong.push(`${t} ${k} appears`);
      for (const [k, a] of before) if (!now.has(k) && visible(a)) wrong.push(`${t} ${k} vanishes`);
    }
    if (visitor === null) for (const a of now.values()) if (a.group.rare && visible(a)) visitor = t;
    before = now;
  }
  const { rare: rule } = doc.sites[site];
  life.dispose();
  return { wrong, visitor, rule };
}

it.each([
  ['monterey-canyon', 720],
  ['titanic', 3780],
  ['great-blue-hole', 30],
])('lets animals in and out of %s only where they cannot be seen', (site, depth) => {
  expect(dive(site, depth).wrong).toEqual([]);
});

it.each([
  ['great-blue-hole', 41],
  ['beebe-vent-field', 4943],
  ['blake-plateau-corals', 800],
  ['titanic', 3780],
])('brings the rare visitor of %s into view before long', (site, depth) => {
  const { wrong, visitor } = dive(site, depth, true);
  expect(wrong).toEqual([]);
  expect(visitor).toBeGreaterThan(1);
  expect(visitor).toBeLessThan(40);
});
