/**
 * Endurance, Read her name. The view comes in close to the dark stern. Turning the boat slides a low,
 * raking light across black timber, and the carved letters stand up out of it one by one, then stay.
 */

import * as THREE from 'three';
import { NOISE_GLSL } from '../../world/props/finds/material.js';
import { placeBoat, poiAt, type Moment, type Stage } from './types.js';

const NAMEPLATE = 'endurance-stern-nameplate';
const COLUMNS = 24;
/** Half the light's travel, in widths of the name. */
const REACH = 0.62;
/** Nobody has to do it well: left alone this long, the light drifts across by itself (s). */
const IDLE_S = 3.5;
const { smoothstep: smooth, lerp, clamp, damp } = THREE.MathUtils;

export function readHerName(): Moment {
  const shown = new Float32Array(COLUMNS);
  const uniforms = {
    tName: { value: null as THREE.Texture | null },
    uLight: { value: 0 },
    uFrom: { value: -1 },
    uLevel: { value: 0 },
    uAll: { value: 0 },
    uShown: { value: shown },
  };
  let mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  let plate: THREE.Mesh | null = null;
  let begun = false;
  let over = false;
  let close = 0;
  let idle = 0;
  let drift = 1;
  let aim = 0;
  let lastYaw = 0;
  let homeYaw = 0;
  let readAt = 0;
  const centre = new THREE.Vector3();
  const out = new THREE.Vector3();
  const right = new THREE.Vector3();

  const waiting = (s: Stage): boolean =>
    s.finds >= 1 && !begun && s.ctx.discovery.scanner.view.objectiveId === NAMEPLATE;

  return {
    id: 'her-name',
    build() {
      mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          uniforms,
          vertexShader: VERT,
          fragmentShader: FRAG,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
        }),
      );
      mesh.name = 'momentHerName';
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      mesh.visible = false;
      return [mesh];
    },
    place(ctx) {
      const at = poiAt(ctx, NAMEPLATE);
      if (at) placeBoat(ctx, at.x - 34, at.y + 14, at.z + 62, at);
    },
    ready(s) {
      const at = poiAt(s.ctx, NAMEPLATE);
      if (!at || s.finds < 1 || at.distanceTo(s.ctx.sub.position) > 170) return false;
      plate ??= (s.ctx.scene.getObjectByName('endurance-name') as THREE.Mesh | undefined) ?? null;
      return !!plate;
    },
    start(s) {
      const name = plate!;
      begun = true;
      over = false;
      name.updateWorldMatrix(true, false);
      mesh.geometry.dispose();
      mesh.geometry = name.geometry.clone();
      mesh.matrix.copy(name.matrixWorld);
      mesh.matrixWorldNeedsUpdate = true;
      uniforms.tName.value = (name.material as THREE.MeshStandardMaterial).map;
      const box = new THREE.Box3().setFromObject(name);
      box.getCenter(centre);
      right.setFromMatrixColumn(name.matrixWorld, 0).normalize();
      out.setFromMatrixColumn(name.matrixWorld, 2).setY(0).normalize();
      // The light rakes in from whichever side the boat lies on.
      const side = s.ctx.sub.position.clone().sub(centre).dot(right) < 0 ? -1 : 1;
      uniforms.uFrom.value = side;
      aim = side * REACH;
      uniforms.uLight.value = aim;
      drift = -side;
      shown.fill(0);
      close = idle = readAt = uniforms.uAll.value = 0;
      lastYaw = homeYaw = s.ctx.sub.yaw;
      name.visible = false;
      s.quiet = s.holdFinds = true;
      s.ink = 0;
    },
    update(s, _f, dt) {
      const { sub } = s.ctx;
      const t = s.t;
      close = smooth(t, 0.2, s.calm ? 1.2 : 2.8) * (readAt ? 1 - smooth(t - readAt, 3.8, 5.6) : 1);
      // The working lamps go down to a breath, so the timber is black until the light rakes it.
      s.ctx.headlights.dim = lerp(1, 0.035, smooth(t, 0.3, 2.2) * close);
      // The boat holds station; its turning is the lamp's.
      sub.velocity.multiplyScalar(Math.exp(-dt * 1.6));
      const turned = Math.atan2(Math.sin(sub.yaw - lastYaw), Math.cos(sub.yaw - lastYaw));
      lastYaw = sub.yaw;
      if (Math.abs(turned) > 0.04 * dt) idle = 0;
      else idle += dt;
      if (t > 2) {
        aim += turned * 0.5;
        if (idle > IDLE_S) {
          aim += drift * dt * 0.15;
          if (Math.abs(aim) >= REACH) drift = -Math.sign(aim);
        }
      }
      aim = clamp(aim, -REACH, REACH);
      uniforms.uLight.value = damp(uniforms.uLight.value, aim, 5, dt);
      uniforms.uLevel.value = smooth(t, 1.4, 3);
      let read = 0;
      for (let i = 0; i < COLUMNS; i++) {
        const u = (i + 0.5) / COLUMNS - 0.5;
        const lit = 1 - smooth(Math.abs(u - uniforms.uLight.value), 0.06, 0.15);
        if (t > 2) shown[i] = Math.min(1, shown[i]! + lit * dt * 1.9);
        // The outermost columns hold no letters.
        if (i > 1 && i < COLUMNS - 2) read += shown[i]! / (COLUMNS - 4);
      }
      if (!readAt && (read > 0.93 || s.skipped || t > 40)) readAt = t;
      if (readAt) uniforms.uAll.value = smooth(t - readAt, 0, 1.6);
      // Sweeping may have turned the boat away: bring her head back to the wreck.
      if (readAt && t - readAt > 1.6 && idle > 0.3) {
        const off = Math.atan2(Math.sin(homeYaw - sub.yaw), Math.cos(homeYaw - sub.yaw));
        sub.yaw += off * Math.min(1, dt * 1.8);
        lastYaw = sub.yaw;
        idle = 1;
      }
      s.tension(readAt ? 0.15 : 0.15 + 0.45 * read);
      if (readAt) s.say('ENDURANCE. Below it, the star of Polaris.');
      else if (t > 1) s.say('Rake your lamp across the stern.', s.control('turn'));
      s.lampTarget = centre;
      return !!readAt && (s.skipped || t - readAt > 5.6);
    },
    camera(s) {
      if (close <= 0) return;
      const { camera } = s.ctx.rig;
      const half = Math.tan((camera.fov * Math.PI) / 360);
      const width = 3.4;
      const d = clamp(width / (half * Math.min(camera.aspect, 1.5)), 6, 24);
      const slide = uniforms.uLight.value * 0.9;
      const at = centre
        .clone()
        .addScaledVector(out, d)
        .addScaledVector(right, slide * 0.7);
      at.y += 0.5;
      at.y = Math.max(at.y, s.ctx.terrain.sampleHeight(at.x, at.z) + 1);
      const look = centre.clone().addScaledVector(right, slide * 0.25);
      look.y -= 0.1;
      const from = camera.quaternion.clone();
      camera.position.lerp(at, close);
      camera.lookAt(look);
      camera.quaternion.copy(from.slerp(camera.quaternion, Math.min(1, close * 1.5)));
    },
    draw(s, f, hidden) {
      if (s.finds === 0) begun = over = false;
      // The mission would record the name the moment the hull is done; let her be read first.
      if (waiting(s)) s.holdFinds = true;
      if (over) {
        uniforms.uLevel.value = Math.max(0, uniforms.uLevel.value - f.dt * 1.2);
      }
      mesh.visible = begun && !hidden && uniforms.uLevel.value > 0.001;
    },
    end(s) {
      over = true;
      close = 0;
      s.ctx.headlights.dim = 1;
      if (plate) plate.visible = true;
    },
    dispose() {
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tName;
uniform float uLight;
uniform float uFrom;
uniform float uLevel;
uniform float uAll;
uniform float uShown[${COLUMNS}];
varying vec2 vUv;
${NOISE_GLSL}
// How proud of the planking the surface stands: carved letters over grain and seams.
float letters(vec2 uv) { return smoothstep(0.12, 0.8, texture2D(tName, uv, 1.6).a); }
float timber(vec2 uv) {
  float seam = abs(fract(uv.y * 9.0) - 0.5) * 2.0;
  float grain = rNoise(vec3(uv.x * 26.0, uv.y * 190.0, 3.0)) * 0.6 + rNoise(vec3(uv.x * 9.0, uv.y * 60.0, 9.0)) * 0.4;
  return grain * 0.10 - smoothstep(0.90, 1.0, seam) * 0.30;
}
float relief(vec2 uv) { return letters(uv) + timber(uv); }
void main() {
  vec2 e = vec2(0.0022, 0.0044);
  float h = relief(vUv);
  vec2 slope = vec2(relief(vUv + vec2(e.x, 0.0)) - relief(vUv - vec2(e.x, 0.0)),
                    relief(vUv + vec2(0.0, e.y)) - relief(vUv - vec2(0.0, e.y)));
  vec3 n = normalize(vec3(-slope * 1.9, 1.0));
  // Low and from the side, a touch from above.
  vec3 l = normalize(vec3(uFrom * 0.94, 0.22, 0.24));
  float shadow = 1.0;
  for (int i = 1; i <= 7; i++) {
    float k = float(i);
    shadow = min(shadow, 1.0 - clamp((letters(vUv + vec2(uFrom * 0.0032, 0.0016) * k) - h - k * 0.10) * 2.2, 0.0, 1.0));
  }
  float lit = max(dot(n, l), 0.0) * mix(0.12, 1.0, shadow);
  float x = (vUv.x - 0.5 - uLight);
  // A pool drawn out toward where the lamp is.
  float w = x * uFrom > 0.0 ? 0.24 : 0.13;
  float pool = exp(-x * x / (w * w)) * exp(-pow((vUv.y - 0.55) * 1.9, 2.0));
  // Uneven and soft, so the patch it is drawn on never shows.
  vec2 b = abs(vUv - 0.5) * 2.0 + (rNoise(vec3(vUv * vec2(9.0, 24.0), 7.0)) - 0.5) * 0.22;
  float edge = smoothstep(1.0, 0.62, b.x) * smoothstep(1.0, 0.60, b.y);
  float hold = smoothstep(1.0, 0.95, abs(vUv.x - 0.5) * 2.0);
  int c = int(clamp(vUv.x, 0.0, 0.9999) * ${(COLUMNS - 1).toFixed(1)});
  float kept = mix(uShown[c], uShown[c + 1], fract(clamp(vUv.x, 0.0, 0.9999) * ${(COLUMNS - 1).toFixed(1)}));
  kept = max(kept, uAll);
  float face = letters(vUv);
  vec3 wood = vec3(0.24, 0.17, 0.115) * (0.7 + 0.6 * rNoise(vec3(vUv.x * 30.0, vUv.y * 150.0, 1.0)));
  vec3 gilt = vec3(0.86, 0.60, 0.27) * (0.65 + 0.5 * rNoise(vec3(vUv * vec2(70.0, 35.0), 4.0)));
  vec3 albedo = mix(wood, gilt, face);
  vec3 lamp = vec3(1.0, 0.86, 0.66) * 3.4;
  vec3 col = albedo * lamp * lit * pool * mix(edge, hold, face);
  // Once read it stays: a low glow of its relief.
  col += mix(vec3(0.0), gilt, face) * kept * (0.16 + 0.75 * lit) * (0.55 + 0.5 * uAll);
  // Holds back the flat light of the real lamps, so the timber starts black.
  float veil = edge * 0.45 * uLevel;
  gl_FragColor = vec4(col * uLevel, veil);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
