/** The player's own submarine as it hangs at the surface on the Line and falls past the camera. */
import * as THREE from 'three';
import type { GraphicsTier } from '../core/Config.js';
import type { CosmeticSelection } from '../game/Cosmetics.js';
import { SubMesh } from '../sub/SubMesh.js';
import { smoothstep } from '../util/math.js';
import type { Pause } from '../util/pace.js';
import type { OceanView } from './OceanView.js';

/** Low-sodium warm: the lamps in the plan are about 3200 K. */
const LAMP = 0xffc58a;

const BEAM_VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  vLocal = position;
  vec4 mv = modelViewMatrix * vec4( position, 1. );
  vView = -mv.xyz; vNormalV = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FRAG = /* glsl */ `
precision highp float;
varying vec3 vLocal, vNormalV, vView;
uniform float uPower, uLength;
uniform vec3 uColor;
void main() {
  float along = clamp( -vLocal.z / uLength, 0., 1. );
  float facing = abs( dot( normalize( vNormalV ), normalize( vView ) ) );
  float body = pow( facing, 2.8 ) * ( exp( -along * 3.4 ) + 3.2 * pow( facing, 3. ) * exp( -along * 16. ) );
  body *= smoothstep( 0., .02, along ) * ( 1. - smoothstep( .5, 1., along ) );
  // Water takes the red out of a lamp within a few tens of metres.
  vec3 tint = mix( uColor, vec3( .2, .52, .58 ), smoothstep( .0, .34, along ) );
  gl_FragColor = vec4( tint * body * uPower, 1. );
}`;

export class SubActor {
  readonly group = new THREE.Group();
  readonly mesh: SubMesh;
  private readonly sun = new THREE.DirectionalLight(0xdff6ff, 0);
  private readonly sky = new THREE.HemisphereLight(0x9fe0ea, 0x06283c, 0);
  private readonly spill = new THREE.PointLight(LAMP, 0, 60, 1.6);
  private readonly rim = new THREE.DirectionalLight(0x5aa6d8, 0);
  private readonly beams: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly beamAim = new THREE.Vector3();
  yaw = 0;
  /** 1: painted the way the dive paints it, for the moment the real boat takes over. */
  lit = 0;

  /** Shape the boat between frames before constructing it. */
  static prepare(
    tier: GraphicsTier,
    hullClass: string,
    cosmetics: CosmeticSelection,
    pause: Pause,
  ): Promise<void> {
    return SubMesh.prepare(hullClass, tier, cosmetics, pause);
  }

  constructor(
    private readonly view: OceanView,
    tier: GraphicsTier,
    readonly hullClass: string,
    cosmetics: CosmeticSelection,
  ) {
    this.mesh = new SubMesh({
      length: 26,
      hullClass,
      cosmetics,
      tier,
      rimColor: 0x6fb7d8,
      rimStrength: 0.13,
      emissive: 0x010304,
      keep: true,
    });
    const length = 105;
    const cone = new THREE.ConeGeometry(
      Math.tan(THREE.MathUtils.degToRad(17)) * length,
      length,
      40,
      1,
      true,
    );
    cone.rotateX(Math.PI / 2);
    cone.translate(0, 0, -length / 2);
    this.beams = new THREE.Mesh(
      cone,
      new THREE.ShaderMaterial({
        name: 'ocean-beam',
        vertexShader: BEAM_VERT,
        fragmentShader: BEAM_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        uniforms: {
          uPower: { value: 0 },
          uLength: { value: length },
          uColor: { value: new THREE.Color(1, 0.74, 0.46) },
        },
      }),
    );
    this.beams.renderOrder = 4;
    this.beams.visible = false;
    this.group.add(this.mesh.group);
    view.scene.add(
      this.group,
      this.beams,
      this.sun,
      this.sun.target,
      this.sky,
      this.spill,
      this.rim,
      this.rim.target,
    );
  }

  /** `tilt` pitches the nose down as the boat drops; `sway` is a slow roll. */
  update(dt: number, light: { r: number; g: number; b: number }, tilt: number, sway: number): void {
    const { frame, lampPosition, lampDirection } = this.view;
    const day = light.b;
    this.mesh.setPose(this.group.position, this.yaw, tilt, sway);
    this.mesh.group.position.set(0, 0, 0);
    this.mesh.update(frame.fall > 0.5 ? 0.35 : 0.05, dt, {
      yaw: 0,
      vertical: -0.6 * frame.fall,
      pitch: 0,
      scanning: false,
      lightsOn: frame.lamps > 0.2,
    });
    this.mesh.setView('orbit');

    // Three suns: daylight from above, blue scatter from all round, and the lamps' own spill.
    this.sun.position.copy(this.group.position).add(SUN);
    this.sun.target.position.copy(this.group.position);
    this.sun.intensity = 5.2 * smoothstep(0, 0.6, day);
    this.sun.color.setRGB(0.55 + light.r, 0.75 + light.g * 0.4, 0.95);
    this.sky.intensity = 1.9 * day;
    this.rim.position.copy(this.view.camera.position).multiplyScalar(-1).add(RIM);
    this.rim.target.position.copy(this.group.position);
    this.rim.intensity = 0.14 + 0.7 * day;
    this.rim.color.setHex(day > 0.05 ? 0x7cc4dd : 0x3f7fb4);

    // Without the sun the hull is mostly a shape against the dark.
    this.mesh.vehicle.materials.uniforms.uHullLight.value =
      0.36 + 0.64 * Math.max(this.lit, smoothstep(0, 0.25, day));

    lampDirection.set(Math.sin(this.yaw), -0.52, -Math.cos(this.yaw)).normalize();
    lampPosition.copy(this.group.position).addScaledVector(lampDirection, 12).add(LAMP_LIFT);
    this.spill.position.copy(lampPosition).addScaledVector(lampDirection, 5);
    this.spill.intensity = 200 * frame.lamps;
    this.beams.visible = frame.lamps > 0.01;
    this.beams.position.copy(lampPosition);
    this.beams.lookAt(this.beamAim.copy(lampPosition).sub(lampDirection));
    this.beams.material.uniforms.uPower!.value = 0.4 * frame.lamps;
  }

  dispose(): void {
    for (const o of [
      this.group,
      this.beams,
      this.sun,
      this.sun.target,
      this.sky,
      this.spill,
      this.rim,
      this.rim.target,
    ])
      o.removeFromParent();
    this.mesh.dispose();
    this.beams.geometry.dispose();
    this.beams.material.dispose();
    for (const light of [this.sun, this.sky, this.spill, this.rim]) light.dispose();
  }
}

const SUN = new THREE.Vector3(18, 90, 26);
const RIM = new THREE.Vector3(0, 26, 0);
const LAMP_LIFT = new THREE.Vector3(0, 1.5, 0);
