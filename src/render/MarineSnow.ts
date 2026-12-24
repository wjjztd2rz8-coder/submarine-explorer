/**
 * Marine snow: the permanent drizzle of organic detritus falling through the
 * water column. The reference photos (art-direction §6) never show clear
 * "aquarium" water, so this field is on at every depth -- only its density and
 * drift rate change with the band.
 *
 * The default implementation is entirely GPU-side. The points are generated once inside a
 * cube of edge `Config.water.snowBoxM`; every frame the vertex shader drifts
 * them and wraps them modulo the cube *around the current camera position*, so
 * the field follows the camera forever with no CPU work and no re-upload. A
 * per-point random seed decides which points are visible at the current
 * density, so changing density does not reallocate the buffer.
 */

import { lcg32 } from '../util/rng.js';

import * as THREE from 'three';
import type { AtmosphereTier, WaterConfig } from '../core/Config.js';
import type { AtmosphereSample } from './Atmosphere.js';
import type { CurrentVector } from '../world/Currents.js';
import { LAMP_GLSL, LAMP_UNIFORMS } from './LampRig.js';

const UNIT_BOX = new THREE.Vector3(1, 1, 1);

/**
 * A seeded rectangular field centred on an authored anchor, with absolute-time
 * drift. The sprite map is borrowed; the field owns its geometry and material.
 */
export interface SnowFieldConfig {
  box: THREE.Vector3;
  seed: number;
  sprite: THREE.PointsMaterialParameters;
  drift: {
    lateralM: number;
    xRate: number;
    zRate: number;
    phaseStep: number;
    sinkMps: number;
    sinkBase: number;
    sinkSpread: number;
    sinkCycle: number;
  };
}

export class MarineSnow {
  readonly points: THREE.Points | null;

  private readonly material: THREE.ShaderMaterial | THREE.PointsMaterial | null;
  private readonly geometry: THREE.BufferGeometry | null;
  private elapsed = 0;
  private disposed = false;
  private readonly field: SnowFieldConfig | null;
  private readonly base: Float32Array | null;
  private readonly flow = new THREE.Vector2();

  constructor(config: WaterConfig | SnowFieldConfig, tier: Pick<AtmosphereTier, 'snowCount'>) {
    this.field = 'box' in config ? config : null;
    this.base = null;
    const count = tier.snowCount;
    if (count <= 0) {
      this.points = null;
      this.material = null;
      this.geometry = null;
      return;
    }
    const rand = lcg32('box' in config ? config.seed : 0x1a2b3c4d);
    const box = 'box' in config ? config.box : UNIT_BOX;
    const seeds = 'box' in config ? null : new Float32Array(count * 2);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = rand() * box.x;
      positions[i * 3 + 1] = rand() * box.y;
      positions[i * 3 + 2] = rand() * box.z;
      if (seeds) {
        seeds[i * 2] = rand();
        // Two thirds of the flakes live around the beam, the rest around the lens.
        seeds[i * 2 + 1] = i % 3 === 0 ? 0 : 1;
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    if (seeds) this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 2));
    // The shader relocates every point around the camera, so Three must never
    // cull the object on its authored bounds.
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);

    if ('box' in config) {
      this.base = new Float32Array(positions);
      this.material = new THREE.PointsMaterial(config.sprite);
      this.points = new THREE.Points(this.geometry, this.material);
      this.points.frustumCulled = false;
      return;
    }

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...LAMP_UNIFORMS,
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector2(config.snowBoxM, config.snowBeamBoxM) },
        uDensity: { value: 1 },
        uDrift: { value: 0.2 },
        uFlow: { value: new THREE.Vector2() },
        uSizeM: { value: config.snowSizeM },
        uScale: { value: 500 },
        uAmbient: { value: new THREE.Color() },
        fogDensity: { value: 0 },
      },
      vertexShader: SNOW_VERT,
      fragmentShader: SNOW_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
    this.points.name = 'marineSnow';
  }

  /**
   * @param camera      the rendering camera (position + FOV drive attenuation)
   * @param atmosphere  current depth sample: density, drift, light and fog
   * @param frameDelta  real seconds since the last frame
   * @param viewportH   drawing-buffer height in pixels
   */
  update(
    camera: THREE.PerspectiveCamera,
    atmosphere: AtmosphereSample,
    frameDelta: number,
    viewportH: number,
    current: Pick<CurrentVector, 'x' | 'z'> = { x: 0, z: 0 },
  ): void {
    if (this.disposed || !(this.material instanceof THREE.ShaderMaterial)) return;
    this.elapsed += frameDelta;
    this.flow.x += current.x * frameDelta;
    this.flow.y += current.z * frameDelta;
    const u = this.material.uniforms;
    u.uTime!.value = this.elapsed;
    (u.uCam!.value as THREE.Vector3).copy(camera.position);
    u.uDensity!.value = atmosphere.snowDensity;
    u.uDrift!.value = atmosphere.snowDriftMps;
    (u.uFlow!.value as THREE.Vector2).copy(this.flow);
    u.fogDensity!.value = atmosphere.fogDensity;
    // Perspective size attenuation: metres -> pixels at one metre of distance.
    u.uScale!.value = viewportH / (2 * Math.tan((camera.fov * Math.PI) / 180 / 2));
    (u.uAmbient!.value as THREE.Color)
      .copy(atmosphere.ambientColor)
      .multiplyScalar(atmosphere.ambientIntensity * (0.01 + 0.44 * atmosphere.daylight));
  }

  /** Place the bounded field without integrating time or changing its seed pool. */
  place(center: THREE.Vector3, elapsed: number): void {
    const field = this.field;
    const base = this.base;
    if (this.disposed || !field || !base || !this.geometry) return;
    const attribute = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const positions = attribute.array as Float32Array;
    const { box, drift } = field;
    for (let i = 0; i < base.length; i += 3) {
      const phase = i * drift.phaseStep;
      const x = base[i]! + drift.lateralM * Math.sin(elapsed * drift.xRate + phase);
      const y =
        base[i + 1]! -
        drift.sinkMps *
          elapsed *
          (drift.sinkBase + drift.sinkSpread * ((i % drift.sinkCycle) / drift.sinkCycle));
      const z = base[i + 2]! + drift.lateralM * Math.cos(elapsed * drift.zRate + phase);
      positions[i] = center.x + THREE.MathUtils.euclideanModulo(x, box.x) - box.x / 2;
      positions[i + 1] = center.y + THREE.MathUtils.euclideanModulo(y, box.y) - box.y / 2;
      positions[i + 2] = center.z + THREE.MathUtils.euclideanModulo(z, box.z) - box.z / 2;
    }
    attribute.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry?.dispose();
    this.material?.dispose();
    this.points?.removeFromParent();
  }
}

const SNOW_VERT = /* glsl */ `
${LAMP_GLSL}
uniform float uTime;
uniform vec3  uCam;
uniform vec2  uBox;
uniform float uDensity;
uniform float uDrift;
uniform vec2  uFlow;
uniform float uSizeM;
uniform float uScale;
uniform vec3  uAmbient;
uniform float fogDensity;
attribute vec2 aSeed;
varying vec3 vLight;

void main() {
  float seed = aSeed.x;
  float box = mix(uBox.x, uBox.y, aSeed.y);
  // Drift: mostly sinking, with a slow per-particle lateral sway.
  vec3 p = position * box;
  p.y -= uDrift * uTime * (0.6 + seed * 0.8);
  p.x += sin(uTime * 0.11 + seed * 31.4) * 1.5;
  p.z += cos(uTime * 0.09 + seed * 17.7) * 1.5;
  p.xz += uFlow;

  // Wrap into a cube around the lens, or around the middle of the beam.
  vec3 centre = mix(uCam, uLampPos + uLampDir * box * 0.42, aSeed.y);
  vec3 world = centre + mod(p - centre + 0.5 * box, box) - 0.5 * box;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  float dist = max(-mv.z, 0.01);
  gl_Position = projectionMatrix * mv;

  // Mostly fine dust, a few proper flakes. Below a pixel, fade instead of shrinking.
  float px = uSizeM * (0.4 + 2.2 * seed * seed * seed) * uScale / dist;
  gl_PointSize = clamp(px * 2.0, 1.5, 9.0);
  float cover = min(1.0, px * px * 1.4);

  // Flakes tumble: each flashes as it turns a face to the lamp.
  float turn = 0.5 + 0.5 * sin(uTime * (0.7 + seed * 2.3) + seed * 91.0);
  vec3 lamp = lampLight(world) * (0.55 + 2.6 * turn * turn * turn);
  float path = fogDensity * dist;
  vec3 d = abs(world - centre) / (0.5 * box);
  float edge = 1.0 - smoothstep(0.7, 1.0, max(d.x, max(d.y, d.z)));
  // Nothing swims across the lens itself.
  float near = smoothstep(2.0, 9.0, dist);
  vLight = (lamp + uAmbient) * exp(-path * path) * edge * near * cover * step(seed, uDensity);
  if (vLight.r + vLight.g + vLight.b < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const SNOW_FRAG = /* glsl */ `
precision highp float;
varying vec3 vLight;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d);
  if (r > 0.25) discard;
  gl_FragColor = vec4(vLight * exp(-r * 13.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
