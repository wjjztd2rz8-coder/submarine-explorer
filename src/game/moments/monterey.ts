/**
 * Monterey Canyon, Avalanche. A rumble, then a wall of sediment comes down the canyon. Climb over it
 * or outrun it; if it catches you the lamps drown in brown, the boat tumbles gently, and it clears.
 *
 * The front is a real volume, marched at reduced resolution in the post pass (`setCloud`), so its cost
 * is fixed however close it comes. A few soft puffs run ahead of its foot; on the Low tier, which has
 * no post pass, a bank of them is all there is.
 */

import * as THREE from 'three';
import { LAMP_GLSL, LAMP_UNIFORMS } from '../../render/LampRig.js';
import { VIEW_GLSL } from '../../shaders/underwater.js';
import { NOISE_GLSL } from '../../world/props/finds/material.js';
import { lcg32 } from '../../util/rng.js';
import { placeBoat, poiAt, type Moment, type Stage } from './types.js';
import { drawnHeight } from '../../render/sceneScale.js';

/** Down-canyon here: from the head at Moss Landing toward the west, a little south. */
const FLOW = new THREE.Vector3(-0.97, 0, 0.24).normalize();
const ACROSS = new THREE.Vector3(-FLOW.z, 0, FLOW.x);
const WIDTH_M = 420;
const COLUMNS = 25;
const START_M = 180;
/** When it reaches a boat that stays put (s). */
const ARRIVES_S = 15;
const MUD = new THREE.Color(0x140d07);
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils;

export function avalanche(): Moment {
  const uniforms = {
    ...LAMP_UNIFORMS,
    uTime: { value: 0 },
    uNose: { value: new THREE.Vector3() },
    uFlow: { value: FLOW },
    uAcross: { value: ACROSS },
    uHeight: { value: 40 },
    uGround: { value: new Float32Array(COLUMNS) },
    uGroundBack: { value: new Float32Array(COLUMNS) },
    uBoat: { value: new THREE.Vector3() },
    uShow: { value: 0 },
    uScale: { value: 600 },
    uInside: { value: 0 },
    tBillow: { value: null as THREE.Data3DTexture | null },
  };
  const group = new THREE.Group();
  const nose = uniforms.uNose.value;
  let volume = false;
  let puffs: THREE.Points;
  /** Metres the nose still has to go to the boat, along the flow; negative once past. */
  let gap = 0;
  let speed = 0;
  let inside = 0;
  let caught = false;
  let insideS = 0;
  let silt = 0;
  let passedS = 0;
  let look = 0;
  let roll = 0;
  let clock = 0;
  const v = new THREE.Vector3();

  const settle = (s: Stage): void => {
    const { terrain } = s.ctx;
    const g = uniforms.uGround.value;
    const b = uniforms.uGroundBack.value;
    for (let i = 0; i < COLUMNS; i++) {
      const u = i / (COLUMNS - 1) - 0.5;
      const back = u * u * 4 * 70;
      v.copy(nose)
        .addScaledVector(ACROSS, u * WIDTH_M)
        .addScaledVector(FLOW, -back);
      g[i] = terrain.sampleHeight(v.x, v.z);
      v.addScaledVector(FLOW, -120);
      b[i] = terrain.sampleHeight(v.x, v.z);
    }
  };

  return {
    id: 'avalanche',
    build(ctx) {
      volume = ctx.atmoTier.post;
      if (volume) {
        uniforms.tBillow.value = billowTexture();
        ctx.post.setCloud(VOLUME_FRAG, uniforms);
      }
      // The Low tier has no volume: a deep bank of sprites carries it alone.
      puffs = dust(volume ? 40 : 320, uniforms);
      puffs.frustumCulled = false;
      puffs.renderOrder = 4;
      group.add(puffs);
      group.name = 'momentAvalanche';
      group.visible = false;
      return [group];
    },
    place(ctx) {
      const wall = poiAt(ctx, 'monterey-canyon-wall');
      const bend = poiAt(ctx, 'monterey-canyon-inner-bend');
      if (wall && bend)
        placeBoat(
          ctx,
          lerp(wall.x, bend.x, 0.42),
          lerp(wall.y, bend.y, 0.5) + 18,
          lerp(wall.z, bend.z, 0.42),
          bend,
        );
    },
    ready(s) {
      const d = s.ctx.discovery.scanner.view.objectiveDistance;
      return s.finds >= 1 && d > 90 && d < 1500;
    },
    start(s) {
      const { sub, terrain } = s.ctx;
      const p = sub.position;
      gap = START_M;
      speed = 0;
      inside = insideS = silt = passedS = look = roll = clock = 0;
      caught = false;
      uniforms.uHeight.value = clamp(p.y - terrain.sampleHeight(p.x, p.z) + 12, 36, 72);
      nose.copy(p).addScaledVector(FLOW, -START_M);
      s.quiet = s.holdFinds = true;
    },
    update(s, _f, dt) {
      const { sub } = s.ctx;
      const t = s.t;
      const p = sub.position;
      clock += dt;
      // It keeps its line but leans toward the boat, so it is always met head on.
      const side = v.copy(p).sub(nose).dot(ACROSS);
      nose.addScaledVector(ACROSS, side * Math.min(1, dt * 0.5));
      gap = v.copy(p).sub(nose).dot(FLOW);
      const want = t < 2.5 ? 4 : gap > 0 ? clamp(gap / Math.max(1.5, ARRIVES_S - t), 8, 19) : 15;
      speed += (want - speed) * Math.min(1, dt * 1.6);
      nose.addScaledVector(FLOW, speed * dt);
      settle(s);

      const ground = s.ctx.terrain.sampleHeight(p.x, p.z);
      const top = ground + uniforms.uHeight.value;
      const deep =
        smooth(top + 6 - p.y, 0, 10) * smooth(-gap, -6, 10) * (1 - smooth(-gap, 120, 190));
      inside += (deep - inside) * Math.min(1, dt * (deep > inside ? 3.2 : 0.55));
      if (deep > 0.5) {
        if (!caught)
          s.ctx.bus.emit('sub:hullStress', { stress: 0.35, cause: 'pressure', depth: p.y });
        caught = true;
        insideS += dt;
      }
      // Carried along and rocked, never thrown.
      if (deep > 0.05) {
        const k = deep * (1 - smooth(insideS, 4, 8)) * dt;
        sub.velocity.addScaledVector(FLOW, 9 * k);
        sub.velocity.y += Math.sin(clock * 1.7) * 3 * k;
        sub.yaw += Math.sin(clock * 0.9) * (s.calm ? 0.03 : 0.16) * k;
      }
      silt = Math.max(inside, silt - dt * 0.12);
      if (gap < 0) passedS += dt;

      const near = 1 - clamp(Math.abs(gap) / START_M, 0, 1);
      s.tension(
        gap > 0
          ? 0.12 + 0.75 * near * smooth(t, 0, 3)
          : Math.max(inside, 0.85 * (1 - smooth(passedS, 2, 9))),
      );

      const above = p.y > top + 4;
      if (t < 2.4) s.say('The canyon is moving.');
      else if (deep > 0.4 && insideS < 5) s.say('Brown-out. Let it carry you.');
      else if (!caught && gap > -8)
        s.say(
          above ? 'Stay high. Let it pass under you.' : 'Avalanche! Climb, or outrun it.',
          above ? undefined : s.control('rise'),
        );
      else if (caught && passedS < 10) s.say('It is thinning. You are through.');
      else if (!caught && above && passedS > 1 && passedS < 6) s.say('It went by beneath you.');
      else s.say(null);

      look = t < 6.8 && !s.skipped ? smooth(t, 0.8, 2.2) * (1 - smooth(t, 5.2, 6.8)) : 0;
      s.lampTarget =
        look > 0.3
          ? v
              .copy(nose)
              .setY(ground + 20)
              .clone()
          : null;
      if (passedS > 5 && !caught) s.holdFinds = s.quiet = false;
      return (
        (passedS > (caught ? 14 : 9) && silt < 0.35) ||
        t > 46 ||
        (s.skipped && gap > 40) ||
        gap > 420
      );
    },
    camera(s, f) {
      const { camera } = s.ctx.rig;
      const boat = f.renderPosition ?? s.ctx.sub.position;
      if (look > 0.001 && !s.calm) {
        // Swing round the boat to look back up the canyon, then come home.
        const o = v.copy(camera.position).sub(boat);
        const r = Math.hypot(o.x, o.z);
        const a = Math.atan2(o.x, o.z);
        let turn = Math.atan2(FLOW.x + ACROSS.x * 0.28, FLOW.z + ACROSS.z * 0.28) - a;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn)) * look;
        camera.position.set(
          boat.x + Math.sin(a + turn) * r,
          boat.y + lerp(o.y, 13, look),
          boat.z + Math.cos(a + turn) * r,
        );
        const floor = s.ctx.terrain.sampleHeight(camera.position.x, camera.position.z) + 3;
        camera.position.y = Math.max(camera.position.y, floor);
        const aim = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        const to = boat
          .clone()
          .addScaledVector(FLOW, -45)
          .setY(boat.y + 3)
          .sub(camera.position)
          .normalize();
        aim.applyAxisAngle(UP, turn).lerp(to, look);
        camera.lookAt(aim.add(camera.position));
      }
      const shake = s.calm ? 0 : clamp(0.25 * smooth(300 - Math.abs(gap), 0, 300) + inside, 0, 1);
      roll = shake * inside * Math.sin(clock * 1.1) * 0.16;
      camera.rotateZ(roll + shake * 0.0035 * Math.sin(clock * 31));
      camera.rotateX(
        shake * (0.003 * Math.sin(clock * 27 + 1) + inside * 0.03 * Math.sin(clock * 1.6)),
      );
    },
    draw(s, f, hidden) {
      const live = clock > 0 && s.ctx.moment?.quiet;
      if (!live && clock > 0 && gap > -340) {
        // The moment is over; the current runs on down the canyon and thins out.
        clock += f.clockDt;
        gap -= speed * f.clockDt;
        nose.addScaledVector(FLOW, speed * f.clockDt);
        silt = Math.max(0, silt - f.clockDt * 0.12);
        inside = Math.min(inside, silt);
        settle(s);
      }
      // Sonar sees little through mud, and must not outshine it.
      if (live) s.ink = 0.35 * (1 - 0.9 * silt);
      const { rig, renderer, scene } = s.ctx;
      const show = live || clock > 0;
      group.visible = !!show && !hidden && -gap < 330;
      if (volume) s.ctx.post.cloudOn = group.visible;
      if (group.visible) {
        uniforms.uTime.value = clock;
        uniforms.uShow.value = smooth(clock, 0.6, 3) * (1 - smooth(-gap, 190, 325));
        uniforms.uInside.value = inside;
        uniforms.uBoat.value.copy(f.renderPosition ?? s.ctx.sub.position);
        uniforms.uScale.value =
          drawnHeight(renderer) / (2 * Math.tan((rig.camera.fov * Math.PI) / 360));
      }
      if (silt > 0.002 && !hidden && f.atmo) {
        // Brown-out: the water itself is the sediment.
        const k = silt * silt * (3 - 2 * silt);
        f.atmo.fogColor.lerp(MUD, Math.min(1, k * 1.4));
        f.atmo.fogDensity = lerp(f.atmo.fogDensity, 0.021, k);
        f.atmo.snowDensity = lerp(f.atmo.snowDensity, 1, k);
        const fog = scene.fog as THREE.FogExp2;
        fog.color.copy(f.atmo.fogColor);
        fog.density = f.atmo.fogDensity;
        (scene.background as THREE.Color).copy(f.atmo.fogColor);
      }
    },
    end(s) {
      s.tension(0);
    },
    dispose() {
      puffs.geometry.dispose();
      (puffs.material as THREE.Material).dispose();
      uniforms.tBillow.value?.dispose();
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);

/** Tiling billows: r = cauliflower, g = the same finer, b = smooth. Built once, 96 KB. */
function billowTexture(): THREE.Data3DTexture {
  const N = 32;
  const rand = lcg32(0x7a1b);
  const lattice = (n: number): ((x: number, y: number, z: number) => number) => {
    const v = Float32Array.from({ length: n ** 3 }, () => rand());
    const at = (x: number, y: number, z: number): number =>
      v[(((z % n) * n + (y % n)) * n + (x % n)) | 0]!;
    const ease = (t: number): number => t * t * (3 - 2 * t);
    return (x, y, z) => {
      const [X, Y, Z] = [x * n, y * n, z * n];
      const [i, j, k] = [Math.floor(X), Math.floor(Y), Math.floor(Z)];
      const [a, b, c] = [ease(X - i), ease(Y - j), ease(Z - k)];
      const row = (dj: number, dk: number): number =>
        lerp(at(i, j + dj, k + dk), at(i + 1, j + dj, k + dk), a);
      return lerp(lerp(row(0, 0), row(1, 0), b), lerp(row(0, 1), row(1, 1), b), c);
    };
  };
  const [n4, n8, n8b, n16, n5] = [lattice(4), lattice(8), lattice(8), lattice(16), lattice(5)];
  // Creases where the noise crosses its middle: round heads, sharp folds.
  const puff = (v: number): number => Math.min(1, Math.abs(v * 2 - 1) * 1.7);
  const data = new Uint8Array(N ** 3 * 4);
  let o = 0;
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const [a, b, c] = [x / N, y / N, z / N];
        data[o++] = 255 * (puff(n4(a, b, c)) * 0.65 + puff(n8(a, b, c)) * 0.35);
        data[o++] = 255 * (puff(n8b(a, b, c)) * 0.6 + puff(n16(a, b, c)) * 0.4);
        data[o++] = 255 * n5(a, b, c);
        data[o++] = 255;
      }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const VOLUME_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
${VIEW_GLSL}
${LAMP_GLSL}
uniform sampler3D tBillow;
uniform float uTime;
uniform vec3 uNose;
uniform vec3 uFlow;
uniform vec3 uAcross;
uniform float uHeight;
uniform float uGround[${COLUMNS}];
uniform float uGroundBack[${COLUMNS}];
uniform vec3 uBoat;
uniform float uShow;
uniform float uInside;
varying vec2 vUv;

float groundAt(float u, float back) {
  float x = clamp(u + 0.5, 0.0, 0.9999) * ${(COLUMNS - 1).toFixed(1)};
  int i = int(x);
  float f = fract(x);
  return mix(mix(uGround[i], uGround[i + 1], f), mix(uGroundBack[i], uGroundBack[i + 1], f),
    clamp(back / 120.0, 0.0, 1.0));
}
// Metres outside the smooth body of the current (negative inside); h01 = height within it.
float body(vec3 w, out vec3 q, out vec3 turn, out float h01, out float body01) {
  vec3 r = w - uNose;
  float x = dot(r, uAcross), a = dot(r, uFlow);
  float u = x / ${WIDTH_M.toFixed(1)};
  vec4 slow = texture(tBillow, vec3(x * 0.0031, uTime * 0.013, 0.37));
  float back = u * u * 280.0 - (slow.b - 0.5) * 64.0 - (slow.r - 0.4) * 22.0 - a;
  float g = groundAt(u, max(back, 0.0));
  float y = w.y - g;
  float h = uHeight * (0.82 + 0.5 * slow.g) * (1.0 - smoothstep(0.24, 0.5, abs(u)))
          * (1.0 - smoothstep(130.0, 260.0, back)) * uShow;
  float R = h * 0.5;
  body01 = smoothstep(1.0, 22.0, h);
  vec2 d = vec2(max(R - back, 0.0), max(y - R * 0.92, 0.0) );
  h01 = clamp(y / max(h, 1.0), 0.0, 1.5);
  // Rolls over itself: up the face, back across the top.
  q = vec3(x, y, back);
  turn = vec3(0.0, -smoothstep(R * 1.4, 0.0, back), smoothstep(0.0, R * 1.6, back));
  return length(d) - R;
}
float cloud(vec3 w, out float sd, out float fold, out float h01) {
  vec3 q, turn;
  float body01;
  sd = body(w, q, turn, h01, body01);
  if (sd > 17.0) { fold = 0.0; return 0.0; }
  // Two overlapping copies, each rolled a little way and faded out before it can smear.
  float pa = fract(uTime * 0.3), pb = fract(uTime * 0.3 + 0.5);
  vec3 qa = q + turn * (pa - 0.5) * 30.0, qb = q + turn * (pb - 0.5) * 30.0 + vec3(37.0, 11.0, 23.0);
  float ka = 1.0 - abs(pa * 2.0 - 1.0);
  float big = mix(texture(tBillow, qb * 0.013).r, texture(tBillow, qa * 0.013).r, ka);
  float fine = mix(texture(tBillow, qb * 0.035 + 0.3).g, texture(tBillow, qa * 0.035 + 0.3).g, ka);
  fold = big * 0.68 + fine * 0.32;
  sd -= mix(-9.0, big * 15.0 + fine * 6.5 - 6.0, body01);
  return clamp(-sd * 0.32, 0.0, 1.0);
}
void main() {
  vec3 ray = viewRay(vUv);
  float len = length(ray);
  vec3 dir = ray / len;
  float far = min(viewZ(vUv) * len, 520.0);
  // Only the slab the current fills.
  float a0 = dot(uCamPos - uNose, uFlow), da = dot(dir, uFlow);
  float t0 = (90.0 - a0) / da, t1 = (-340.0 - a0) / da;
  if (abs(da) < 1e-4) { t0 = 0.0; t1 = far; }
  float lo = max(min(t0, t1), 0.0), hi = min(max(t0, t1), far);
  vec3 sum = vec3(0.0);
  float through = 1.0;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + floor(uTime * 60.0) * 5.588238, vec2(0.06711056, 0.00583715))));
  float t = lo + jitter * mix(3.0, 1.2, uInside);
  float sigma = mix(0.15, 0.030, uInside);
  float lampOn = step(0.001, uLampColor.r);
  for (int i = 0; i < 56; i++) {
    if (t >= hi || through < 0.02) break;
    vec3 p = uCamPos + dir * t;
    float sd, fold, h01;
    float d = cloud(p, sd, fold, h01);
    float stepM = max(2.0 + t * 0.012, sd * 0.62);
    if (d > 0.002) {
      stepM = min(stepM, hi - t);
      vec3 to = uBoat + vec3(0.0, 2.5, 0.0) - p;
      float l = length(to);
      // One look toward the light and one upward give the heads their form.
      float s2, f2, h2;
      float shade = exp(-cloud(p + to / l * 7.0, s2, f2, h2) * 2.1);
      float open = exp(-cloud(p + vec3(0.0, 9.0, 0.0), s2, f2, h2) * 1.7);
      vec3 mud = mix(vec3(0.17, 0.105, 0.055), vec3(0.62, 0.46, 0.29), clamp(fold * 1.25 - 0.1, 0.0, 1.0));
      vec3 light = vec3(1.0, 0.72, 0.45) * lampOn * shade * exp(-l * 0.0075) * 1.0;
      light += min(lampLight(p), vec3(2.0)) * 0.42 * mix(shade, 1.0, 0.4);
      light += vec3(0.05, 0.085, 0.115) * (0.12 + 0.88 * open) * exp(-t * 0.0032) * 1.25;
      float keep = exp(-d * sigma * stepM * smoothstep(500.0, 300.0, t));
      sum += mud * light * through * (1.0 - keep);
      through *= keep;
    }
    t += stepM;
  }
  gl_FragColor = vec4(sum, through);
}
`;

/** Soft puffs shed ahead of the foot and off the crest. */
function dust(n: number, uniforms: Record<string, THREE.IUniform>): THREE.Points {
  const rand = lcg32(0x51d3);
  const seed = Float32Array.from({ length: n * 4 }, () => rand());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
uniform float uTime;
uniform vec3 uNose;
uniform vec3 uFlow;
uniform vec3 uAcross;
uniform float uHeight;
uniform float uGround[${COLUMNS}];
${LAMP_GLSL}
uniform vec3 uBoat;
uniform float uScale;
uniform float uShow;
attribute vec4 aSeed;
varying vec4 vCol;
varying float vSpin;
void main() {
  float u = (aSeed.x - 0.5) * 0.8;
  float x = u * ${WIDTH_M.toFixed(1)};
  float life = fract(uTime * (0.16 + 0.12 * aSeed.y) + aSeed.z);
  bool crest = aSeed.w > 0.62;
  float back = u * u * 280.0;
  int col = int(clamp(u + 0.5, 0.0, 0.999) * ${(COLUMNS - 1).toFixed(1)});
  float ahead = crest ? uHeight * 0.1 - life * 40.0 : uHeight * 0.6 + life * 26.0 - 6.0;
  vec3 w = uNose + uAcross * x + uFlow * (ahead - back);
  w.y = uGround[col] + (crest ? uHeight * (0.95 + 0.35 * life) : 2.0 + life * 9.0);
  vec4 mv = viewMatrix * vec4(w, 1.0);
  float dist = max(-mv.z, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = mix(9.0, 24.0, life) * (0.6 + 0.8 * aSeed.y);
  gl_PointSize = min(size * uScale / dist, 220.0);
  float d = distance(w, uBoat);
  vec3 light = vec3(1.0, 0.72, 0.44) * 0.5 * exp(-d * 0.011) * step(0.001, uLampColor.r)
             + min(lampLight(w), vec3(1.2)) * 0.4 + vec3(0.05, 0.09, 0.12) * exp(-dist * 0.004);
  float a = sin(life * 3.14159) * 0.42 * uShow * smoothstep(12.0, 45.0, dist);
  vCol = vec4(vec3(0.40, 0.29, 0.18) * light, a);
  vSpin = aSeed.y * 6.28 + life * 1.5;
  if (a < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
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
  float body = rNoise(vec3(q * 2.3, vSpin)) * 0.7 + rNoise(vec3(q * 5.0, vSpin * 2.0)) * 0.3;
  float a = smoothstep(1.0, 0.15, r + (body - 0.5) * 0.9) * vCol.a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vCol.rgb * (0.5 + body), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const p = new THREE.Points(g, m);
  p.name = 'momentDust';
  return p;
}
