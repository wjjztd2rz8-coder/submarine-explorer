/**
 * Black smoke as a thing with a body: a boiling column that the lamps light, shade and lose at its
 * edges, rather than sprites that vanish in dark water. One mesh per plume, moved on the GPU.
 */

import * as THREE from 'three';
import { veil } from '../../../render/waterOptics.js';
import { NOISE_GLSL, RELIC_GLSL } from './material.js';

const time = { value: 0 };

/** One material for all smoke; `billows` keeps it. */
export function smokeMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0x0c0d0e,
    roughness: 1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  veil(m);
  m.name = 'billow';
  m.onBeforeRender = () => {
    time.value = performance.now() / 1000;
  };
  m.onBeforeCompile = (s) => {
    s.uniforms.uBillow = time;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aAxis; // centre of the column at this ring
attribute vec2 aRise; // 0..1 up the plume, vent radius (m)
uniform float uBillow;
varying float vRise;
varying float vPuff;
varying vec3 vCurl;
${NOISE_GLSL}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float up = aRise.x;
vRise = up;
vec3 outward = position - aAxis;
// Eddies ride upward, growing and slowing as the plume cools.
float size = aRise.y * (1.2 + 7.0 * up);
vec3 q = vec3(position.x, position.y - uBillow * aRise.y * mix(5.0, 2.2, up), position.z) / size;
vPuff = rNoise(q * 0.8) * 0.62 + rNoise(q * 1.9 + 9.0) * 0.38;
vCurl = q;
transformed += outward * (vPuff - 0.42) * 1.5;
float lean = uBillow * 0.35 + up * 4.0;
transformed.xz += vec2(sin(lean), cos(lean * 0.8)) * up * up * aRise.y * 2.6;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vRise;
varying float vPuff;
varying vec3 vCurl;
${RELIC_GLSL}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
float bn = rNoise(vCurl * 1.9 + 9.0) * 0.6 + rNoise(vCurl * 4.3) * 0.4;
normal = rBump(-vViewPosition, normal, (vPuff * 0.7 + bn * 0.5) * 0.7, 1.0);
diffuseColor.rgb *= 0.35 + 1.1 * smoothstep(0.3, 0.75, vPuff * 0.6 + bn * 0.4);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `float face = abs(dot(normalize(vNormal), normalize(vViewPosition)));
diffuseColor.a = smoothstep(0.05, 0.75, face) * (1.0 - smoothstep(0.35, 1.0, vRise + 0.35 * (0.5 - bn)))
  * mix(0.96, 0.6, vRise);
outgoingLight = mix(outgoingLight, vec3(dot(outgoingLight, vec3(0.3, 0.59, 0.11))), 0.8) * 0.55;
#include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'billow-2';
  return m;
}

let shared: THREE.MeshStandardMaterial | null = null;

/** Smoke `h` metres tall from vents of radius `r`. */
export function billows(
  vents: readonly { p: readonly [number, number, number]; r: number; h: number }[],
  detail: number,
): THREE.Mesh | null {
  if (!vents.length) return null;
  const pos: number[] = [];
  const nrm: number[] = [];
  const axis: number[] = [];
  const rise: number[] = [];
  const idx: number[] = [];
  const seg = detail > 0.6 ? 20 : 12;
  for (const { p, r, h } of vents) {
    const rings = Math.round((detail > 0.6 ? 34 : 18) * Math.min(1.4, Math.max(0.7, h / 14)));
    const base = pos.length / 3;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const y = h * t ** 1.25;
      const q = r * 0.7 + y * 0.105 + r * 0.6 * Math.sqrt(t);
      const cx = p[0] + y * 0.12 * t;
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        pos.push(cx + Math.cos(a) * q, p[1] - r * 0.4 + y, p[2] + Math.sin(a) * q);
        nrm.push(Math.cos(a), 0.15, Math.sin(a));
        axis.push(cx, p[1] - r * 0.4 + y, p[2]);
        rise.push(t, Math.max(0.18, r));
        if (i < rings) {
          const k = base + i * seg;
          const n = (j + 1) % seg;
          idx.push(k + j, k + seg + j, k + n, k + n, k + seg + j, k + seg + n);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aAxis', new THREE.Float32BufferAttribute(axis, 3));
  g.setAttribute('aRise', new THREE.Float32BufferAttribute(rise, 2));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.boundingSphere!.radius *= 1.2;
  const m = new THREE.Mesh(g, (shared ??= smokeMaterial()));
  m.name = 'billows';
  m.renderOrder = 3;
  return m;
}
