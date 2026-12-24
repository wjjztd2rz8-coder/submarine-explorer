/**
 * Blake Plateau, Lights out. The game invites you to switch the lamps off. In the black the reef and
 * the water answer: light runs out in rings from wherever the boat stirs, and a ping sends a great
 * ring of it through everything. Lamps back on ends it.
 */

import * as THREE from 'three';
import { BIO, BIO_VEC4, BIO_WAVE_GLSL } from '../../render/bio.js';
import { OPTICS } from '../../render/waterOptics.js';
import { lcg32 } from '../../util/rng.js';
import { placeBoat, poiAt, type Moment } from './types.js';
import { drawnHeight } from '../../render/sceneScale.js';

const THICKET = 'blake-coral-thicket';
/** How long the invitation stays up. Switching the lamps off later still works. */
const INVITE_S = 26;
/** Black, before the first light. */
const HUSH_S = 1.4;
const STIR_EVERY_M = 7;
const PLANKTON = { low: 1400, medium: 4200, high: 6500 } as const;
const STRANDS = 12;
const BEADS = 170;

export function lightsOut(): Moment {
  let points: THREE.Points;
  let material: THREE.ShaderMaterial;
  let level = 0;
  let invited = 0;
  let next = 0;
  let clock = 0;
  const last = new THREE.Vector3(1e9, 0, 0);

  const stir = (p: THREE.Vector3): void => {
    BIO.set([p.x, p.y, p.z, 0], (1 + next) * 4);
    next = (next + 1) % (BIO_VEC4 - 1);
    last.copy(p);
  };

  return {
    id: 'lights-out',
    build(ctx) {
      points = plankton(PLANKTON[ctx.tier]);
      material = points.material as THREE.ShaderMaterial;
      points.visible = false;
      return [points];
    },
    place(ctx) {
      const reef = poiAt(ctx, THICKET);
      if (reef) placeBoat(ctx, reef.x - 60, reef.y + 14, reef.z + 40, reef);
    },
    ready(s, f) {
      if (s.finds < 1) return false;
      const reef = poiAt(s.ctx, THICKET);
      const near = !!reef && reef.distanceTo(s.ctx.sub.position) < 260;
      if (!s.ctx.headlights.on) {
        s.say(null);
        return true;
      }
      if (near && invited < INVITE_S) {
        invited += f.clockDt;
        s.say('Now switch your lamps off.', s.control('lamps'));
      } else s.say(null);
      if (s.skipped) invited = INVITE_S;
      // The last find would end the dive under the invitation: give it a breath.
      s.holdFinds = near && invited < 10;
      return false;
    },
    start(s) {
      clock = 0;
      s.quiet = s.holdFinds = true;
      s.say(null);
      points.position.copy(s.ctx.sub.position);
      for (let i = 1; i < BIO_VEC4; i++) BIO[i * 4 + 3] = 1e3;
      last.set(1e9, 0, 0);
    },
    update(s, _f, dt) {
      const { sub, headlights } = s.ctx;
      const t = s.t;
      clock += dt;
      const up = THREE.MathUtils.smoothstep(t, HUSH_S, HUSH_S + 2.6);
      // Strongest while eyes are still used to the lamps, then it settles.
      const first = 1 + 0.8 * (1 - THREE.MathUtils.smoothstep(t, 9, 14));
      level = up * first * (s.calm ? 0.7 : 1);
      for (let i = 1; i < BIO_VEC4; i++) BIO[i * 4 + 3]! += dt;
      if (t > HUSH_S && last.distanceTo(sub.position) > STIR_EVERY_M) stir(sub.position);
      // Holding still, it settles and then stirs again with the current.
      else if (t > HUSH_S && Math.floor(t / 3.2) !== Math.floor((t - dt) / 3.2)) stir(sub.position);
      BIO[2] = THREE.MathUtils.smoothstep(t, HUSH_S, HUSH_S + 4);
      if (t < 1) s.say(null);
      else if (t < 6) s.say('Let your eyes adjust.');
      else if (t < 13) s.say('Now move. The reef answers.');
      else if (t < 24) s.say('Send a ping through it.', s.control('ping'));
      else if (t > 50 && t < 60) s.say('Lamps on when you are ready.', s.control('lamps'));
      else s.say(null);
      if (s.skipped) headlights.setEnabled(true);
      return headlights.on;
    },
    draw(s, f, hidden) {
      if (level > 0 && s.ctx.headlights.on) level = Math.max(0, level - f.dt * 1.6);
      BIO[0] = hidden ? 0 : level;
      BIO[1] = clock;
      points.visible = level > 0.001 && !hidden;
      if (!points.visible) return;
      const u = material.uniforms;
      const cam = s.ctx.rig.camera;
      (u.uCentre!.value as THREE.Vector3).copy(cam.position).lerp(s.ctx.sub.position, 0.75);
      u.uScale!.value = drawnHeight(s.ctx.renderer) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    },
    end() {},
    dispose() {
      BIO[0] = 0;
      points.geometry.dispose();
      material.dispose();
    },
  };
}

/** Loose plankton all round the boat, and a few long strands of it that hang and coil in the water. */
function plankton(count: number): THREE.Points {
  const rand = lcg32(0xb1a4e);
  const n = count + STRANDS * BEADS;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n * 3);
  for (let i = 0; i < count; i++) {
    pos.set([rand(), rand(), rand()], i * 3);
    seed.set([rand(), rand(), -1], i * 3);
  }
  for (let k = 0; k < STRANDS; k++) {
    const home = [rand(), rand(), rand()];
    const own = rand();
    for (let j = 0; j < BEADS; j++) {
      const i = count + k * BEADS + j;
      pos.set(home, i * 3);
      seed.set([own, rand(), j / (BEADS - 1)], i * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uBio: { value: BIO },
      uOptics: { value: OPTICS },
      uCentre: { value: new THREE.Vector3() },
      uScale: { value: 600 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const p = new THREE.Points(g, m);
  p.name = 'momentPlankton';
  p.frustumCulled = false;
  p.renderOrder = 4;
  return p;
}

const VERT = /* glsl */ `
uniform vec4 uBio[${BIO_VEC4}];
uniform vec4 uOptics[3];
uniform vec3 uCentre;
uniform float uScale;
attribute vec3 aSeed;
varying vec3 vGlow;
${BIO_WAVE_GLSL}
void main() {
  float t = uBio[0].y;
  bool strand = aSeed.z >= 0.0;
  vec3 box = strand ? vec3(190.0, 70.0, 190.0) : vec3(150.0, 80.0, 150.0);
  vec3 p = position * box;
  p += vec3(sin(t * 0.13 + aSeed.x * 50.0), sin(t * 0.17 + aSeed.y * 40.0), cos(t * 0.11 + aSeed.x * 70.0)) * 2.0;
  vec3 at = uCentre + mod(p - uCentre + 0.5 * box, box) - 0.5 * box;
  vec3 off = abs(at - uCentre) / (0.5 * box);
  float edge = 1.0 - smoothstep(0.75, 1.0, max(off.x, max(off.y, off.z)));
  float along = max(aSeed.z, 0.0);
  if (strand) {
    // A hanging chain that coils slowly, a pulse of light running down it.
    float a = along * 5.0 + aSeed.x * 20.0 + t * 0.12;
    at += vec3(cos(a) * 9.0 * along + sin(along * 9.0 + t * 0.4) * 1.2, -along * 26.0 + sin(a * 1.7) * 3.0,
               sin(a * 0.8) * 12.0 * along);
  }
  float wave = bioWave(at);
  vec4 mv = viewMatrix * vec4(at, 1.0);
  float dist = max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
  float twinkle = 0.55 + 0.45 * sin(t * (1.5 + aSeed.y * 4.0) + aSeed.x * 90.0);
  float glow, size;
  if (strand) {
    float pulse = pow(0.5 + 0.5 * sin(along * 14.0 - t * 2.2 + aSeed.x * 30.0), 6.0);
    glow = (0.10 + 1.5 * pulse) * uBio[0].z + wave * 0.8;
    size = 0.20 + 0.16 * aSeed.y;
  } else {
    glow = (0.02 + wave * 1.1) * twinkle;
    size = 0.12 + 0.5 * aSeed.x * aSeed.x * aSeed.x;
  }
  float px = size * uScale / dist;
  gl_PointSize = clamp(px * 3.0, 2.0, 46.0);
  vGlow = bioTint(wave, aSeed.y) * glow * edge * min(1.0, px * 1.1) * uBio[0].x
    * smoothstep(6.0, 22.0, dist) * exp(-dist * dist / 22000.0) * 1.5;
  if (vGlow.g + vGlow.b < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d) * 4.0;
  if (r > 1.0) discard;
  gl_FragColor = vec4(vGlow * (exp(-r * 22.0) * 1.6 + 0.22 * exp(-r * 4.5) * (1.0 - r)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
