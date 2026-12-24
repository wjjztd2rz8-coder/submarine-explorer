/**
 * The submarine's lamps. Below a couple of hundred metres they are the only
 * light in the world, so they carry the whole picture:
 *
 *   - a key lamp just warmer than daylight (about 5000 K) with real falloff, casting shadows on the
 *     tiers that can afford a shadow map;
 *   - a wide, dim flood without shadows, so the edge of the pool is a gradient;
 *   - a small glow around the hull, so sand under the boat is never a hole.
 *
 * The lamps ride a slow gimbal: they rest on the boat's heading and swing onto
 * the subject the pilot is recording (`track`). For a find's picture they are
 * set up once and stand still in the world while the camera moves (`picture`). Water absorption along the
 * beam lives in `waterOptics.ts`; the visible beam is ray-marched in the post
 * pass (`shaders/underwater.ts`) or, on Low, drawn as one additive cone.
 *
 * `LAMP_UNIFORMS` is the same light for particle shaders: one shared set of
 * uniform objects, so snow, silt and smoke light up only inside the beam.
 *
 * Lights are never hidden, only dimmed to zero: a change in the number of
 * lights would make Three relink every program in the middle of a dive.
 */

import * as THREE from 'three';
import type { GraphicsTier, LampConfig, LightPreset } from '../core/Config.js';
import { LAMP_ABSORB } from './waterOptics.js';

export const LAMP_UNIFORMS = {
  uLampPos: { value: new THREE.Vector3(0, -1e6, 0) },
  uLampDir: { value: new THREE.Vector3(0, 0, -1) },
  /** Linear colour times brightness; black when the lamps are off. */
  uLampColor: { value: new THREE.Color(0, 0, 0) },
  /** Cosine of the outer and inner half-angle. */
  uLampCone: { value: new THREE.Vector2(0.8, 0.95) },
};

/** `lampLight(world)`: what the beam throws on a mote there (linear rgb). */
export const LAMP_GLSL = /* glsl */ `
uniform vec3 uLampPos;
uniform vec3 uLampDir;
uniform vec3 uLampColor;
uniform vec2 uLampCone;
const vec3 LAMP_ABSORB = vec3(${LAMP_ABSORB.map((v) => v.toFixed(5)).join(', ')});
vec3 lampLight(vec3 world) {
  vec3 to = world - uLampPos;
  float d = max(length(to), 0.5);
  float cone = smoothstep(uLampCone.x, uLampCone.y, dot(to / d, uLampDir));
  float near = d / 26.0;
  return uLampColor * (cone * cone / (1.0 + near * near)) * exp(-d * LAMP_ABSORB);
}
`;

/** Lamp origin ahead of the hull centre, so the boat never shades its own beam. */
const BOW_M = 5;
/** The light goes down this fast (s) and comes up in twice that when a picture begins or ends. */
const DIP_S = 0.2;
const DOWN = new THREE.Vector3(0, -1, 0);

export class LampRig {
  readonly group = new THREE.Group();
  readonly key: THREE.SpotLight;
  readonly flood: THREE.SpotLight;
  readonly glow: THREE.PointLight;
  /** Where the beam starts and points this frame (world space). */
  readonly origin = new THREE.Vector3();
  readonly direction = new THREE.Vector3(0, 0, -1);
  readonly shadows: boolean;

  /** A signature moment may turn the lamps down for a while. 1 = as they are. */
  dim = 1;
  private enabled = true;
  /** 0..1, eased, so switching the lamps is a fade of a filament and not a cut. */
  private power = 1;
  private intensity = 1;
  private readonly want = new THREE.Vector3();
  private readonly subject = new THREE.Vector3();
  private tracking = false;
  private staged = false;
  private stageMix = 0;
  private stageSide = 1;
  /** Gimbal speed now: eased, so a swing neither starts nor ends with a jerk. */
  private rate = 0;
  private wasSwinging = false;
  /** The picture light wanted, the one standing, and 0..1 how lit the change-over is. */
  private pictured: THREE.Vector3 | null = null;
  private standing = false;
  private blend = 1;
  private readonly fillAt = new THREE.Vector3();
  private fillLevel = 1;
  private stageLevel = 1;
  private readonly stageAt = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private started = false;
  private frame = 0;
  private readonly cone: THREE.Mesh | null;
  private readonly color: THREE.Color;

  constructor(
    private readonly config: LampConfig,
    tier: GraphicsTier,
  ) {
    this.color = new THREE.Color(config.color);
    this.key = new THREE.SpotLight(config.color, 0, config.rangeM, rad(config.angleDeg));
    this.key.penumbra = 0.55;
    this.key.decay = config.decay;
    this.key.name = 'lampKey';
    this.flood = new THREE.SpotLight(config.color, 0, config.rangeM, rad(config.floodAngleDeg));
    this.flood.penumbra = 1;
    this.flood.decay = config.decay;
    this.flood.name = 'lampFlood';
    this.glow = new THREE.PointLight(config.color, 0, config.glowRangeM, 1.6);
    this.glow.name = 'lampGlow';
    this.group.add(this.key, this.key.target, this.flood, this.flood.target, this.glow);

    const size = config.shadowSize[tier];
    this.shadows = size > 0;
    if (this.shadows) {
      const s = this.key.shadow;
      this.key.castShadow = true;
      s.mapSize.set(size, size);
      s.camera.near = 1;
      s.camera.far = config.shadowRangeM;
      s.bias = -0.0006;
      s.normalBias = 0.25;
      s.radius = 2.2;
      s.autoUpdate = false;
    }
    this.cone = tier === 'low' ? makeCone(config) : null;
    if (this.cone) this.group.add(this.cone);
  }

  get on(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** Gameplay light option: scales the authored rig. */
  setPreset(preset: Pick<LightPreset, 'lampScale'>): void {
    this.intensity = preset.lampScale;
  }

  /**
   * Light a find for the camera: the lamps glide round to rake across it from
   * the side the boat is on, at an even strength whatever the framing. Null
   * sends them home.
   */
  stage(
    subject: THREE.Vector3 | null,
    camera?: THREE.Vector3,
    groundAt?: (x: number, z: number) => number,
  ): void {
    this.staged = subject !== null && camera !== undefined;
    if (!subject || !camera) return;
    this.subject.copy(subject);
    const away = this.scratch.copy(camera).sub(subject);
    const d = THREE.MathUtils.clamp(away.length(), 24, 130);
    const boat = this.origin;
    const side = (boat.x - subject.x) * away.z - (boat.z - subject.z) * away.x >= 0 ? 1 : -1;
    // Settle the side once: a drifting camera must not flip the light.
    if (this.stageMix < 0.05) this.stageSide = side;
    const turn = Math.atan2(away.x, away.z) + rad(this.config.stageDeg) * this.stageSide;
    this.stageAt.set(
      subject.x + Math.sin(turn) * d,
      subject.y + d * 0.5,
      subject.z + Math.cos(turn) * d,
    );
    if (groundAt)
      this.stageAt.y = Math.max(this.stageAt.y, groundAt(this.stageAt.x, this.stageAt.z) + 8);
    // Water eats the beam on its way: far subjects get more light, close ones are not burnt.
    const reach = 1 + 0.9 * THREE.MathUtils.smoothstep(d, 30, 120);
    this.stageLevel =
      (this.config.stageLight * reach * this.stageAt.distanceTo(subject) ** this.config.decay) /
      this.config.intensity;
    // The flood stays by the lens, on the other shoulder: the shaded side keeps its form.
    const other = Math.atan2(away.x, away.z) - rad(18) * this.stageSide;
    this.fillAt.set(
      subject.x + Math.sin(other) * d,
      Math.max(camera.y, subject.y) + d * 0.12,
      subject.z + Math.cos(other) * d,
    );
    this.fillLevel =
      (this.config.stageFill * this.fillAt.distanceTo(subject) ** this.config.decay) /
      this.config.floodIntensity;
  }

  /**
   * Light a find's picture. The light is placed once, for `eye`, and does not
   * follow the camera; it takes over in a short dip while the camera travels,
   * so no shadow is ever seen to sweep. Null gives the lamps back to the boat.
   */
  picture(
    subject: THREE.Vector3 | null,
    eye?: THREE.Vector3,
    groundAt?: (x: number, z: number) => number,
  ): void {
    if (!subject || !eye) {
      this.pictured = null;
      return;
    }
    if (this.pictured?.equals(subject)) return;
    this.pictured = subject.clone();
    this.stageMix = 0;
    this.stage(subject, eye, groundAt);
  }

  /** Swing the lamps onto a world point; null lets them rest on the heading. */
  track(point: THREE.Vector3 | null): void {
    this.tracking = point !== null;
    if (this.staged || this.standing) return;
    if (point) this.subject.copy(point);
  }

  /** Draw the shadow map on this frame whatever its turn. */
  refreshShadow(): void {
    if (this.shadows) this.key.shadow.needsUpdate = true;
  }

  /** @param daylight 0..1: the sun outshines the lamps and hides their beams */
  update(position: THREE.Vector3, forward: THREE.Vector3, dt: number, daylight = 0): void {
    const c = this.config;
    this.power += ((this.enabled ? 1 : 0) - this.power) * Math.min(1, dt * 7);
    if (this.power < 0.004 && !this.enabled) this.power = 0;

    this.origin.copy(position).addScaledVector(forward, BOW_M);
    // Rest a little below the heading: the seabed ahead is what a pilot looks at.
    this.want.copy(forward).addScaledVector(DOWN, c.restPitch).normalize();
    if (this.tracking) {
      const to = this.subject.clone().sub(this.origin).normalize();
      const off = Math.acos(Math.min(1, Math.max(-1, to.dot(forward))));
      const reach = rad(c.gimbalDeg);
      this.want
        .copy(forward)
        .lerp(to, off <= reach ? 1 : reach / off)
        .normalize();
    }
    const pictured = this.pictured !== null;
    let moved = false;
    if (pictured !== this.standing) {
      this.blend = Math.max(0, this.blend - dt / DIP_S);
      if (this.blend === 0) {
        this.standing = pictured;
        moved = true;
      }
    } else this.blend = Math.min(1, this.blend + dt / (2 * DIP_S));
    if (this.standing) this.stageMix = 1;
    else if (pictured || moved) this.stageMix = 0;
    else this.stageMix += ((this.staged ? 1 : 0) - this.stageMix) * Math.min(1, dt * 3.2);
    if (this.stageMix > 0.002) {
      const k = THREE.MathUtils.smoothstep(this.stageMix, 0, 1);
      this.origin.lerp(this.stageAt, k);
      this.want.lerp(this.scratch.copy(this.subject).sub(this.origin).normalize(), k).normalize();
    }
    const swinging = this.tracking && !this.standing;
    const pace = swinging ? c.gimbalRate : c.gimbalRate * 0.5;
    // A new pull starts from rest; resting on the heading must keep up with the boat's turns.
    if (swinging !== this.wasSwinging) this.rate = 0;
    this.wasSwinging = swinging;
    this.rate += (pace - this.rate) * Math.min(1, dt * 2.5);
    if (!this.started || moved || this.standing) this.direction.copy(this.want);
    else
      this.direction
        .lerp(this.want, 1 - Math.exp(-dt * (this.rate + 6 * this.stageMix)))
        .normalize();
    this.started = true;

    const lit = THREE.MathUtils.smoothstep(this.blend, 0, 1);
    const level = this.power * this.intensity * this.dim * lit;
    for (const [light, base] of [
      [this.key, c.intensity],
      [this.flood, c.floodIntensity],
    ] as const) {
      light.intensity =
        base *
        level *
        (1 - 0.5 * daylight) *
        THREE.MathUtils.lerp(
          1,
          light === this.flood ? this.fillLevel : this.stageLevel,
          this.stageMix,
        );
      light.position.copy(this.origin);
      light.target.position.copy(this.origin).addScaledVector(this.direction, 50);
      if (light === this.flood && this.stageMix > 0.002) {
        light.position.lerp(this.fillAt, this.stageMix);
        light.target.position.lerp(this.subject, this.stageMix);
      }
      light.target.updateMatrixWorld();
    }
    this.glow.intensity = c.glowIntensity * level;
    this.glow.position.copy(position).addScaledVector(forward, 2);
    this.glow.position.y += 1.5;
    // The world the lamp sees hardly moves between two frames: redraw every other one.
    if (this.shadows)
      this.key.shadow.needsUpdate = this.power > 0 && (moved || this.frame++ % 2 === 0);

    LAMP_UNIFORMS.uLampPos.value.copy(this.origin);
    LAMP_UNIFORMS.uLampDir.value.copy(this.direction);
    LAMP_UNIFORMS.uLampColor.value
      .copy(this.color)
      .multiplyScalar(level * c.beamGain * (1 - 0.88 * daylight));
    const half = this.key.angle;
    LAMP_UNIFORMS.uLampCone.value.set(Math.cos(half), Math.cos(half * 0.3));
    if (this.cone) {
      this.cone.position.copy(this.origin);
      this.cone.lookAt(this.key.target.position);
      this.cone.visible = this.power > 0.01 && this.stageMix < 0.1;
    }
  }

  dispose(): void {
    this.key.dispose();
    this.flood.dispose();
    this.glow.dispose();
    if (this.cone) {
      this.cone.geometry.dispose();
      (this.cone.material as THREE.Material).dispose();
    }
    LAMP_UNIFORMS.uLampColor.value.setRGB(0, 0, 0);
    this.group.removeFromParent();
    this.group.clear();
  }
}

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Low tier beam: one additive cone, brightest along its axis, no ray march. */
function makeCone(config: LampConfig): THREE.Mesh {
  const length = 110;
  const geo = new THREE.ConeGeometry(Math.tan(rad(config.angleDeg)) * length, length, 32, 1, true);
  geo.translate(0, -length / 2, 0);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      uniforms: LAMP_UNIFORMS,
      vertexShader: /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
${LAMP_GLSL}
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec3 to = vWorld - uLampPos;
  float d = length(to);
  // Facing term: thick through the middle of the cone, nothing at its rim.
  float f = abs(dot(normalize(vN), normalize(cameraPosition - vWorld)));
  float k = f * f * smoothstep(1.0, 8.0, d) * (1.0 - smoothstep(40.0, 108.0, d));
  gl_FragColor = vec4(uLampColor * exp(-d * LAMP_ABSORB) * k * 0.032, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.name = 'lampBeam';
  return mesh;
}
