/**
 * Challenger Deep, Touchdown. The dive opens a hundred metres up, in nothing. A large number counts
 * the last of the ocean down to zero; the boat settles, pale silt rolls out from under it, and then,
 * if it is left still, the amphipods come in to the light.
 */

import * as THREE from 'three';
import { LAMP_GLSL, LAMP_UNIFORMS } from '../../render/LampRig.js';
import { lcg32 } from '../../util/rng.js';
import { SPECIES_BY_ID } from '../../world/life/catalogue.js';
import { createSpeciesMesh, type SpeciesMesh } from '../../world/life/speciesMesh.js';
import { NOISE_GLSL } from '../../world/props/finds/material.js';
import { placeBoat, type Moment, type Stage } from './types.js';
import { drawnHeight } from '../../render/sceneScale.js';

const LIFT_M = 84;
/** Metres a second she sinks on her own; the pilot can hurry her. */
const SINK = 7.4;
const SWARM = { low: 90, medium: 190, high: 280 } as const;
const PUFFS = 110;
/** The gathering, from the first arrivals to the full crowd (s of keeping still). */
const GATHER_S = 9;
/** The scene on the mud: a circle of light this far off the bow (m), and this wide. */
const POOL_M = 15;
const POOL_R = 6.5;
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils;

export function touchdown(): Moment {
  let swarm: SpeciesMesh;
  let silt: THREE.Points;
  let number: HTMLElement;
  let seeds: Float32Array;
  let clock = 0;
  let still = 0;
  let landed = -1;
  let puff = -1;
  let low = 0;
  let over = false;
  let gone = 0;
  const pool = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const beside = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const look = new THREE.Vector3();
  const mud = new THREE.Vector3();
  const swing = new THREE.Quaternion();
  const arm = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const size = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const matrix = new THREE.Matrix4();
  const siltUniforms = {
    ...LAMP_UNIFORMS,
    uAge: { value: 0 },
    uAt: { value: new THREE.Vector3() },
    uScale: { value: 600 },
    uCalm: { value: 1 },
  };

  const height = (s: Stage): number => {
    const { x, y, z } = s.ctx.sub.position;
    return y - s.ctx.sub.floorFor(s.ctx.terrain.sampleHeight(x, z));
  };

  /** Where one animal is: far out in the dark at `come` 0, busy in the light at 1. */
  const at = (s: Stage, i: number, t: number, come: number, out: THREE.Vector3): void => {
    const k = i * 5;
    const a = seeds[k]! * Math.PI * 2;
    const hop = Math.abs(Math.sin(t * (0.5 + seeds[k + 1]!) + a * 3));
    const r = 0.6 + POOL_R * Math.sqrt(seeds[k + 2]!) + 1.2 * Math.sin(t * 0.37 + a * 5);
    const w = a + t * (0.05 + 0.16 * seeds[k + 3]!) * (i % 2 ? 1 : -1);
    const far = (1 - come) * (44 + 24 * seeds[k + 1]!);
    const bend = (1 - come) * 1.1 * (seeds[k + 3]! - 0.5);
    out.set(
      pool.x + Math.cos(w + bend) * (r + far),
      0,
      pool.z + Math.sin(w + bend) * (r * 0.8 + far),
    );
    const lift = seeds[k + 4]!;
    out.y =
      s.ctx.terrain.sampleHeight(out.x, out.z) +
      0.13 +
      hop * (0.25 + 2.7 * lift * lift) +
      (1 - come) * 2.6 * lift;
  };

  return {
    id: 'touchdown',
    lift: LIFT_M,
    build(ctx) {
      const count = SWARM[ctx.tier];
      const rand = lcg32(0x4ada1);
      seeds = Float32Array.from({ length: count * 5 }, () => rand());
      swarm = createSpeciesMesh(
        SPECIES_BY_ID.get('hadal-amphipod')!,
        ctx.tier === 'low' ? 0 : 1,
        count,
      );
      swarm.mesh.name = 'momentSwarm';
      swarm.mesh.visible = false;
      silt = siltPuff(siltUniforms);
      silt.visible = false;
      number = document.createElement('div');
      number.className = 'moment-distance';
      number.setAttribute('aria-hidden', 'true');
      number.innerHTML = '<b></b><span>metres to the bottom</span>';
      document.body.append(number);
      return [swarm.mesh, silt];
    },
    place(ctx) {
      const { x, y, z } = ctx.sub.position;
      if (y - ctx.sub.floorFor(ctx.terrain.sampleHeight(x, z)) > LIFT_M * 0.6) return;
      p.copy(ctx.sub.position).add(ctx.sub.getForward(q));
      placeBoat(ctx, x, ctx.sub.floorFor(ctx.terrain.sampleHeight(x, z)) + LIFT_M, z, p);
    },
    ready(s) {
      return height(s) > 45 && height(s) < 200;
    },
    start(s) {
      clock = still = low = gone = 0;
      landed = puff = -1;
      over = false;
      s.quiet = s.holdFinds = true;
    },
    update(s, _f, dt) {
      const { sub, terrain } = s.ctx;
      const t = s.t;
      clock += dt;
      const h = height(s);
      const v = sub.velocity;
      if (landed < 0) {
        // Down, and only down: she eases off by herself for a soft landing.
        const ease = smooth(t, 0.3, 3);
        const want = -clamp(0.9 + h * 0.2, 0.9, SINK) * ease;
        const drag = Math.exp(-dt * 2.2 * ease);
        v.x *= drag;
        v.z *= drag;
        if (v.y > want) v.y = want;
        // Trimmed heavy: the ballast alone would take half a minute.
        sub.position.y -= 2.6 * ease * smooth(h, 6, 40) * dt;
        const fastest = -(1 + h * 0.3);
        if (h < 25 && v.y < fastest) v.y += (fastest - v.y) * Math.min(1, dt * 5);
        if (h < 6 && puff < 0) {
          // The downwash reaches the mud first.
          puff = 0;
          siltUniforms.uAt.value.set(
            sub.position.x,
            terrain.sampleHeight(sub.position.x, sub.position.z),
            sub.position.z,
          );
        }
        if (h < 0.35) landed = t;
      } else {
        const calmly = Math.hypot(v.x, v.z) < 1.4 && Math.abs(v.y) < 1.6;
        still = Math.max(0, still + (calmly ? dt : -dt * 3.5));
        if (h < 4 && calmly) v.y = Math.min(v.y, 0);
      }
      sub.getForward(ahead).setY(0).normalize();
      beside.set(-ahead.z, 0, ahead.x);
      if (landed < 0 || still < 0.5) pool.copy(sub.position).addScaledVector(ahead, POOL_M);
      spot.copy(pool).setY(terrain.sampleHeight(pool.x, pool.z));
      s.lampTarget = h < 60 ? spot : null;
      low = 1 - smooth(h, 1, 24);
      s.ink = 0;
      // Close to the mud the full lamps would burn it white.
      s.ctx.headlights.dim = lerp(1, 0.13, 1 - smooth(h, 1, 60));
      s.tension(landed < 0 ? 0.55 * (1 - h / LIFT_M) : Math.max(0, 0.4 - (t - landed) * 0.1));

      if (landed < 0) {
        if (t < 5) s.say('The last hundred metres.');
        else if (h > 12) s.say('Let her sink.', s.control('sink'));
        else s.say('Gently.');
      } else if (t - landed < 3.2) s.say('Touchdown.');
      else if (still < 7) s.say('Keep still. Something lives here.');
      else if (still < 15) s.say('Amphipods, almost eleven kilometres down.');
      else s.say(null);
      return s.skipped || (landed >= 0 && (still > 18.8 || t - landed > 34)) || t > 75;
    },
    camera(s, f) {
      if (over) return;
      const { camera } = s.ctx.rig;
      const boat = f.renderPosition ?? s.ctx.sub.position;
      const ground = (v: THREE.Vector3): number => s.ctx.terrain.sampleHeight(v.x, v.z);
      const narrow = clamp(1.25 / camera.aspect, 0.8, 1.9);
      // Falling: beside her and a little under, small in all that dark.
      q.copy(boat)
        .addScaledVector(ahead, 15 * narrow)
        .addScaledVector(beside, 21 * narrow);
      q.y -= 4.5;
      look.copy(boat);
      look.y -= 3.5 * narrow;
      // Down: on the mud with them, off the bow, her lamps coming in from behind.
      const k = low * low * (3 - 2 * low);
      mud
        .copy(pool)
        .addScaledVector(ahead, 2.5 * narrow)
        .addScaledVector(beside, 12 * narrow);
      mud.y = ground(mud) + 2.3 * narrow;
      q.lerp(mud, k);
      q.y = Math.max(q.y, ground(q) + 1.6);
      mud.copy(pool).lerp(boat, 0.3);
      mud.y = lerp(ground(pool) + 1, boat.y, 0.3);
      look.lerp(mud, k);
      const own = (s.calm ? 1 : smooth(s.t, 0, 2.6)) * (1 - smooth(still, 16.4, 18.8));
      // Round the boat, never past her: the direction swings, the distance eases, the aim follows.
      const near = arm.copy(camera.position).sub(boat).length();
      const far = q.sub(boat).length();
      aim.set(0, 0, -near).applyQuaternion(camera.quaternion).add(camera.position).lerp(look, own);
      turn.setFromUnitVectors(arm.normalize(), q.normalize());
      swing.identity().slerp(turn, own);
      camera.position
        .copy(arm.applyQuaternion(swing))
        .multiplyScalar(lerp(near, far, own))
        .add(boat);
      camera.position.y = Math.max(camera.position.y, ground(camera.position) + 1.6);
      camera.lookAt(aim);
    },
    draw(s, f, hidden) {
      const running = clock > 0 && !over;
      if (over) {
        gone += f.clockDt;
        // Off the mud again, ready to go.
        const { velocity } = s.ctx.sub;
        if (f.clockDt > 0 && gone < 6 && height(s) < 9) velocity.y = Math.max(velocity.y, 2.6);
        clock += f.clockDt;
      }
      if (puff >= 0) puff += f.clockDt;
      silt.visible = puff >= 0 && puff < 26 && !hidden;
      siltUniforms.uAge.value = Math.max(0, puff);
      siltUniforms.uCalm.value = s.calm ? 0.6 : 1;
      const { renderer, rig } = s.ctx;
      siltUniforms.uScale.value =
        drawnHeight(renderer) / (2 * Math.tan((rig.camera.fov * Math.PI) / 360));

      const h = running ? height(s) : 0;
      const counting = running && landed < 0 && s.t > 0.8 && !hidden && !f.frozen;
      number.classList.toggle('on', counting);
      if (counting) number.firstElementChild!.textContent = String(Math.max(0, Math.round(h)));

      // They are out there before she lands, far off in the dark.
      swarm.mesh.visible = (landed >= 0 || (running && h < 45)) && !hidden && gone < 14;
      if (!swarm.mesh.visible) return;
      const life = swarm.life.array as Float32Array;
      const n = swarm.capacity;
      for (let i = 0; i < n; i++) {
        const k = i * 5;
        const due = 1 + seeds[k + 3]! * GATHER_S * (0.4 + 0.6 * seeds[k]!);
        const come =
          smooth(still, Math.max(0, due - 3), due + 6) *
          (1 - smooth(gone, seeds[k]! * 6, 8 + seeds[k]! * 6));
        const pace = clock * 1.1;
        at(s, i, pace, come, p);
        at(s, i, pace + 0.12, Math.min(1, come + 0.004), q);
        q.sub(p);
        euler.set(-Math.atan2(q.y, Math.hypot(q.x, q.z)) * 0.35, Math.atan2(q.x, q.z), 0);
        turn.setFromEuler(euler);
        // None swims right across the lens.
        const { x, z } = rig.camera.position;
        const room = Math.hypot(p.x - x, p.z - z);
        if (room < 7) {
          const aside = lerp(4.5, 7, room / 7) / Math.max(room, 0.01);
          p.set(x + (p.x - x) * aside, p.y, z + (p.z - z) * aside);
        }
        matrix.compose(p, turn, size.setScalar(4.2 + 3.8 * seeds[k + 1]!));
        swarm.mesh.setMatrixAt(i, matrix);
        life[i * 3] = clock * (7 + 6 * seeds[k + 1]!) + i;
      }
      swarm.mesh.count = n;
      swarm.mesh.instanceMatrix.needsUpdate = true;
      swarm.life.needsUpdate = true;
    },
    end(s) {
      over = true;
      s.ctx.headlights.dim = 1;
      number.classList.remove('on');
    },
    dispose() {
      number.remove();
      swarm.mesh.geometry.dispose();
      (swarm.mesh.material as THREE.Material).dispose();
      swarm.mesh.dispose();
      silt.geometry.dispose();
      (silt.material as THREE.Material).dispose();
    },
  };
}

/** Pale mud rolled out in a ring from under the hull, hanging, then thinning away. */
function siltPuff(uniforms: Record<string, THREE.IUniform>): THREE.Points {
  const rand = lcg32(0x51f7);
  const seed = Float32Array.from({ length: PUFFS * 4 }, () => rand());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
${LAMP_GLSL}
uniform float uAge;
uniform vec3 uAt;
uniform float uScale;
uniform float uCalm;
attribute vec4 aSeed;
varying vec4 vCol;
varying float vSpin;
void main() {
  float t = max(uAge - aSeed.z * 2.2, 0.0);
  float a = aSeed.x * 6.2832;
  float run = 1.0 - exp(-t * (0.34 + 0.2 * aSeed.y));
  float r = 2.6 + run * (7.0 + 12.0 * aSeed.y);
  vec3 w = uAt + vec3(cos(a) * r, 0.0, sin(a) * r);
  w.y += 0.4 + run * (0.8 + 3.6 * aSeed.w * aSeed.w) + sin(t * 0.5 + a) * 0.3;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  float dist = max(-mv.z, 0.5);
  gl_Position = projectionMatrix * mv;
  float size = 2.2 + run * (4.5 + 4.0 * aSeed.y);
  gl_PointSize = min(size * uScale / dist, 420.0);
  vec3 light = min(lampLight(w), vec3(1.4)) * 0.75 + vec3(1.0, 0.85, 0.68) * 0.10 * exp(-distance(w, uAt) * 0.055);
  float alpha = smoothstep(0.0, 0.7, t) * (1.0 - smoothstep(5.0, 17.0 + 6.0 * aSeed.y, t)) * 0.34 * uCalm
              * smoothstep(1.6, 9.0, dist);
  vCol = vec4(vec3(0.74, 0.66, 0.53) * light, alpha);
  vSpin = a * 3.0 + run;
  if (alpha < 0.005) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
precision highp float;
${NOISE_GLSL}
varying vec4 vCol;
varying float vSpin;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  vec2 q = vec2(p.x * cos(vSpin) - p.y * sin(vSpin), p.x * sin(vSpin) + p.y * cos(vSpin));
  float body = rNoise(vec3(q * 2.1, vSpin)) * 0.7 + rNoise(vec3(q * 5.0, vSpin * 2.0)) * 0.3;
  float a = smoothstep(1.0, 0.1, r + (body - 0.5) * 0.9) * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb * (0.55 + 0.9 * body), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const o = new THREE.Points(g, m);
  o.name = 'momentSilt';
  o.frustumCulled = false;
  o.renderOrder = 4;
  return o;
}
