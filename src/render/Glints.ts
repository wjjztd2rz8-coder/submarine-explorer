/**
 * The answers to a ping: cold points of light where something is worth a look,
 * seen through whatever stands in the way, because they are sound and not
 * light. One `Points` object, one draw call.
 */

import * as THREE from 'three';
import type { Answer } from '../game/Ping.js';

const MAX = 48;

const VERT = /* glsl */ `
attribute vec4 aGlint; // age, life, weight (objective 1, others 0.55), -
uniform float uScale;
varying float vAge;
varying float vLeft;
varying float vWeight;
void main() {
  vAge = aGlint.x;
  vLeft = aGlint.y - aGlint.x;
  vWeight = aGlint.z;
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float pop = 1.0 + 1.6 * exp(-vAge * 4.0);
  float near = clamp(170.0 / max(-mv.z, 1.0), 0.7, 1.5);
  gl_PointSize = vWeight * 92.0 * pop * near * uScale;
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
varying float vAge;
varying float vLeft;
varying float vWeight;
void main() {
  if (vAge < 0.0) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  // A hard little core, a soft halo and two hairline flares.
  float core = exp(-r * r * 520.0) * 5.0;
  float halo = exp(-r * r * 26.0) * 0.26 * smoothstep(1.0, 0.55, r);
  float flare = (exp(-abs(p.y) * 90.0) * exp(-abs(p.x) * 5.5) + exp(-abs(p.x) * 90.0) * exp(-abs(p.y) * 9.0))
              * 0.85 * smoothstep(1.0, 0.6, r);
  // The ring of the return itself, once.
  float ring = exp(-pow((r - vAge * 1.1) * 22.0, 2.0)) * exp(-vAge * 3.2) * 0.8;
  float breathe = 0.86 + 0.14 * sin(uTime * 2.3);
  float fade = smoothstep(0.0, 3.0, vLeft) * (0.55 + 0.45 * exp(-vAge * 0.6));
  float k = ((core + halo + flare) * breathe * fade + ring) * mix(0.7, 1.0, vWeight);
  gl_FragColor = vec4(vec3(0.50, 0.88, 1.0) * k, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Glints {
  readonly points: THREE.Points;
  private readonly positions = new Float32Array(MAX * 3);
  private readonly glints = new Float32Array(MAX * 4);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;

  constructor() {
    const dynamic = (array: Float32Array, size: number): THREE.BufferAttribute => {
      const a = new THREE.BufferAttribute(array, size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.geometry.setAttribute('position', dynamic(this.positions, 3));
    this.geometry.setAttribute('aGlint', dynamic(this.glints, 4));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.points.name = 'pingAnswers';
    // One point far behind the lens keeps the program warm: no compile at the first answer.
    this.positions[1] = -1e6;
    this.geometry.setDrawRange(0, 1);
  }

  /** @param pixelsHigh drawing-buffer height, so a glint is the same size on any screen */
  update(answers: readonly Answer[], elapsed: number, pixelsHigh: number): void {
    let n = 0;
    for (const a of answers) {
      if (a.age < 0 || n >= MAX) continue;
      this.positions[n * 3] = a.position.x;
      this.positions[n * 3 + 1] = a.position.y;
      this.positions[n * 3 + 2] = a.position.z;
      this.glints[n * 4] = a.age;
      this.glints[n * 4 + 1] = a.lifeS;
      this.glints[n * 4 + 2] = a.objective ? 1 : 0.5;
      n++;
    }
    this.material.uniforms.uTime!.value = elapsed;
    this.material.uniforms.uScale!.value = pixelsHigh / 800;
    if (n === 0) {
      this.positions[0] = 0;
      this.positions[1] = -1e6;
      this.positions[2] = 0;
      this.glints[0] = -1;
    }
    this.geometry.setDrawRange(0, Math.max(1, n));
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.aGlint!.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}
