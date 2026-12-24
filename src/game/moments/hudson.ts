/**
 * Hudson Canyon, Whale. Something answers the ping. Two or three times it clicks back out of the dark,
 * nearer each time; then a sperm whale comes in over the boat, enormous, through the lamps, and goes.
 */

import * as THREE from 'three';
import { SPECIES_BY_ID } from '../../world/life/catalogue.js';
import { createSpeciesMesh, type SpeciesMesh } from '../../world/life/speciesMesh.js';
import { placeBoat, poiAt, type Moment, type Stage } from './types.js';

/** Bigger than life beside a boat this size: she has to fill the sky. */
const LENGTH_M = 52;
const RANGES = [260, 180, 125] as const;
/** She answers by herself if nobody pings (s). */
const PATIENCE_S = 7.5;
const ANSWER_S = 1.1;
const SPEED = 11.5;
/** Hull to belly, more or less. */
const OVER_M = 23;
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils;

export function whale(): Moment {
  let body: SpeciesMesh;
  let unit = 1;
  let off: (() => void) | null = null;
  let pinged = false;
  let answers = 0;
  let due = 0;
  let wait = 0;
  let along = 0;
  let passing = false;
  let swims = false;
  let clock = 0;
  let sideWord = '';
  let shown = 0;
  let passS = 0;
  /** Unit, level: from the boat toward where she comes from. */
  const from = new THREE.Vector3(0, 0, -1);
  const across = new THREE.Vector3();
  const over = new THREE.Vector3();
  const at = new THREE.Vector3();
  const key = new THREE.Vector3();
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const q0 = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const turn = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3();

  /** How high she must swim over the boat to clear the canyon on a line coming in from `d`. */
  const needs = (s: Stage, d: THREE.Vector3): number => {
    const p = s.ctx.sub.position;
    let up = OVER_M;
    for (let m = -160; m <= RANGES[2]; m += 24)
      up = Math.max(up, s.ctx.terrain.sampleHeight(p.x + d.x * m, p.z + d.z * m) + 20 - p.y);
    return up;
  };

  /** Where she is, `m` metres short of the boat (negative once past). */
  const path = (m: number, out: THREE.Vector3): THREE.Vector3 =>
    out
      .copy(over)
      .addScaledVector(from, m)
      .addScaledVector(across, Math.sin(m * 0.012) * 9)
      .setY(over.y + (m * m) / 2600 - 3 * Math.cos(m * 0.02));

  const answer = (s: Stage): void => {
    const range = RANGES[Math.min(answers, RANGES.length - 1)]!;
    answers += 1;
    wait = 0;
    const p = s.ctx.sub.position;
    at.copy(p)
      .addScaledVector(from, range)
      .setY(p.y + 14);
    s.ctx.bus.emit('sonar:return', {
      id: 'moment-whale',
      position: { x: at.x, y: at.y, z: at.z },
      distanceM: range,
      kind: 'creature',
    });
    const f = s.ctx.sub.getForward(v);
    const ahead = f.x * from.x + f.z * from.z;
    const right = -f.z * from.x + f.x * from.z;
    sideWord = ahead > 0.9 ? 'ahead' : right > 0 ? 'to your right' : 'to your left';
  };

  return {
    id: 'whale',
    build(ctx) {
      body = createSpeciesMesh(SPECIES_BY_ID.get('sperm-whale')!, ctx.tier === 'low' ? 1 : 2, 1);
      const g = body.mesh.geometry;
      const box = new THREE.Box3().setFromBufferAttribute(
        g.getAttribute('position') as THREE.BufferAttribute,
      );
      unit = Math.max(...box.getSize(v).toArray());
      body.mesh.name = 'momentWhale';
      body.mesh.visible = false;
      off = ctx.bus.on('sonar:ping', () => (pinged = true));
      return [body.mesh];
    },
    place(ctx) {
      const a = poiAt(ctx, 'hc-coral-ledge');
      const b = poiAt(ctx, 'hc-wall-transect');
      if (a && b) placeBoat(ctx, lerp(a.x, b.x, 0.35), a.y + 26, lerp(a.z, b.z, 0.35), b);
    },
    ready(s) {
      const d = s.ctx.discovery.scanner.view.objectiveDistance;
      return s.finds >= 1 && d > 70;
    },
    start(s) {
      const f = s.ctx.sub.getForward(v).setY(0).normalize().clone();
      // Off the bow, wherever the canyon leaves her the most room.
      let best = Infinity;
      for (const deg of [32, -32, 18, -18, 48, -48, 0, 64, -64]) {
        w.copy(f).applyAxisAngle(UP, (deg * Math.PI) / 180);
        const cost = needs(s, w);
        if (cost < best - 1) {
          best = cost;
          from.copy(w);
        }
      }
      across.set(-from.z, 0, from.x);
      pinged = passing = swims = false;
      answers = 0;
      due = 0.6;
      wait = clock = shown = passS = 0;
      along = RANGES[2];
      s.quiet = s.holdFinds = true;
      s.ink = 0.5;
    },
    update(s, _f, dt) {
      const { sub } = s.ctx;
      clock += dt;
      wait += dt;
      if (!passing) {
        if (due > 0 && (due -= dt) <= 0) answer(s);
        else if (due <= 0 && answers < 3 && (pinged || wait > PATIENCE_S)) due = ANSWER_S;
        pinged = false;
        if (answers >= 3 && wait > 2.6) {
          passing = swims = true;
          over.copy(sub.position).setY(sub.position.y + needs(s, from));
        }
      } else {
        passS += dt;
        // She corrects for a boat that drifts until she is on it.
        if (along > 30) {
          const k = Math.min(1, dt * 1.2);
          over.x += (sub.position.x - over.x) * k;
          over.z += (sub.position.z - over.z) * k;
        }
      }
      // The boat eases up to watch.
      if (passing) sub.velocity.multiplyScalar(Math.exp(-dt * 1.1));
      s.lampTarget = passing ? path(along, at) : answers > 0 ? at : null;
      const near = passing && along < 34 && along > -74;
      s.keyLight = near ? path(along - 6, key) : null;
      // Her pale brow would burn out in the full beam; her flank needs more than the lamps have.
      const { headlights } = s.ctx;
      headlights.dim +=
        ((!passing ? 1 : near ? 1.35 : 0.4) - headlights.dim) * Math.min(1, dt * 2.5);
      s.tension(passing ? 0.35 + 0.4 * (1 - clamp(Math.abs(along) / 110, 0, 1)) : 0.12 * answers);

      if (answers === 0) s.say('Something answered.');
      else if (!passing && wait < 3.4)
        s.say(answers < 3 ? `Clicks, ${sideWord}.` : 'It is coming to look at you.');
      else if (!passing) s.say('Ping again. Listen for it.', s.control('ping'));
      else if (along > 45) s.say('It is coming to look at you.');
      else if (along > -60) s.say('A sperm whale.');
      else s.say(null);
      return s.skipped || (passing && along < -94);
    },
    camera(s, f) {
      if (!swims || s.skipped) return;
      const { camera } = s.ctx.rig;
      const boat = f.renderPosition ?? s.ctx.sub.position;
      const own = smooth(passS, 0, s.calm ? 1 : 3.2) * (1 - smooth(-along, 62, 92));
      if (own <= 0) return;
      const wide = clamp(1.3 / camera.aspect, 0.9, 1.35);
      // Low behind the boat, facing her: she grows out of the beam, then goes over boat and lens.
      v.copy(boat)
        .addScaledVector(from, -46 * wide)
        .addScaledVector(across, 13);
      v.y = Math.max(boat.y - 5, s.ctx.terrain.sampleHeight(v.x, v.z) + 4);
      camera.position.lerp(v, own);
      // The look follows her up, and stops short of straight overhead.
      path(clamp(along - 6, -12, 90), w);
      w.lerp(boat, 0.42 * smooth(along, 10, 70) + 0.1);
      q0.copy(camera.quaternion);
      camera.lookAt(w);
      camera.quaternion.copy(q0.slerp(camera.quaternion, own));
    },
    draw(_s, f, hidden) {
      if (swims) {
        along -= SPEED * f.clockDt;
        if (along < -260) swims = false;
        shown = smooth(along, -260, -190);
      }
      body.mesh.visible = swims && !hidden;
      if (!body.mesh.visible) return;
      clock += passing ? 0 : f.clockDt;
      path(along, v);
      path(along - 2, w).sub(v);
      // A slow roll toward the lights as she goes over.
      const roll = 0.42 * Math.exp(-((along - 6) ** 2) / 1500);
      euler.set(-Math.atan2(w.y, Math.hypot(w.x, w.z)), Math.atan2(w.x, w.z), roll);
      turn.setFromEuler(euler);
      matrix.compose(v, turn, scale.setScalar((LENGTH_M / unit) * Math.max(shown, 1e-3)));
      body.mesh.setMatrixAt(0, matrix);
      body.mesh.count = 1;
      body.mesh.instanceMatrix.needsUpdate = true;
      (body.life.array as Float32Array)[0] = clock * 1.5;
      body.life.needsUpdate = true;
    },
    end(s) {
      s.ctx.headlights.dim = 1;
      passing = false;
    },
    dispose() {
      off?.();
      body.mesh.geometry.dispose();
      (body.mesh.material as THREE.Material).dispose();
      body.mesh.dispose();
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);
