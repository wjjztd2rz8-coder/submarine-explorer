/**
 * Shallow reef: a brighter, warmer ambient and stronger caustics, only in the
 * sunlit top of the column. Deeper than 200 m this preset changes nothing.
 *
 * Optional halocline haze (`haloclineDepthM` > 0 with a lat/lon): a few thin,
 * pale, wispy layers a metre or two apart at the depth where fresh and salt
 * water meet inside a sinkhole (Great Blue Hole, ~90 m). It is a depth-tested
 * disc, so only the part inside the hole shows; the surrounding reef flat
 * hides it. One draw call.
 */

import * as THREE from 'three';
import type { EnvPresetName } from '../../core/Config.js';
import { smoothstep } from './maths.js';
import {
  COMMON_VERT,
  commonUniforms,
  disposeObjects,
  num,
  updateCommonUniforms,
} from './shared.js';
import type { EnvPreset, PresetEnterContext, PresetFrameContext, PresetParams } from './types.js';

export class ReefPreset implements EnvPreset {
  readonly name: EnvPresetName = 'reef';
  readonly stats = { draws: 0, particles: 0, lights: 0 };

  private scene: THREE.Scene | null = null;
  private readonly objects: THREE.Mesh[] = [];
  private halo: THREE.ShaderMaterial | null = null;
  private params: PresetParams = {};
  private reached = false;
  private readonly warm = new THREE.Color();

  enter(ctx: PresetEnterContext): void {
    const p = (this.params = ctx.params);
    this.scene = ctx.scene;
    this.warm.setHex(num(p.warmColor, 0xffe9b8));
    // One cheap disc even on the low tier: it also lifts the dark hole interior there.
    this.buildHalocline(ctx);
  }

  private buildHalocline(ctx: PresetEnterContext): void {
    const p = this.params;
    const depth = num(p.haloclineDepthM, 0);
    const lat = p.haloclineLat;
    const lon = p.haloclineLon;
    if (depth <= 0 || typeof lat !== 'number' || typeof lon !== 'number') return;
    const centre = ctx.toWorld(lat, lon);
    const radius = num(p.haloclineRadiusM, 180);
    // Three discs ~1.4 m apart read as one soft band; one draw call. Low tier: a single disc.
    const pos: number[] = [];
    const index: number[] = [];
    const layers = ctx.visuals ? [-1.4, 0, 1.4] : [0];
    const ring = 40;
    layers.forEach((dy, l) => {
      const base = l * (ring + 1);
      pos.push(centre.x, -depth + dy, centre.z);
      for (let i = 0; i < ring; i++) {
        const a = (i / ring) * Math.PI * 2;
        pos.push(centre.x + Math.cos(a) * radius, -depth + dy, centre.z + Math.sin(a) * radius);
        index.push(base, base + 1 + i, base + 1 + ((i + 1) % ring));
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(index);
    this.halo = new THREE.ShaderMaterial({
      uniforms: {
        ...commonUniforms(),
        uCentre: { value: new THREE.Vector3(centre.x, -depth, centre.z) },
        uRadius: { value: radius },
        uColor: { value: new THREE.Color(num(p.haloclineColor, 0xb4d8d2)) },
        uOpacity: { value: num(p.haloclineOpacity, 0.34) * (ctx.visuals ? 1 : 2.2) },
      },
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, this.halo);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.name = 'haloclineHaze';
    ctx.scene.add(mesh);
    this.objects.push(mesh);
    this.stats.draws += 1;
  }

  update(_dt: number, ctx: PresetFrameContext): void {
    if (this.halo) updateCommonUniforms(this.halo, ctx);
    const p = this.params;
    const depth = -ctx.camera.position.y;
    const cloud = num(p.haloclineDepthM, 0);
    if (this.halo && !this.reached && ctx.subPosition.y < 3 - cloud) {
      this.reached = true;
      ctx.bus.emit('env:cloud', { depth: cloud });
    }
    // Ambient and caustics: full effect in the sunlit zone, gone by 200 m.
    const k = 1 - smoothstep(60, 200, depth);
    if (k <= 0) return;
    const a = ctx.atmo;
    a.ambientIntensity *= 1 + (num(p.ambientScale, 1.25) - 1) * k;
    a.ambientColor.lerp(this.warm, num(p.ambientWarmth, 0.18) * k);
    ctx.causticsScale *= 1 + (num(p.causticsScale, 1.5) - 1) * k;
  }

  exit(): void {
    if (this.scene) disposeObjects(this.scene, this.objects);
    this.halo = null;
    this.stats.draws = 0;
  }
}

const HALO_VERT = /* glsl */ `
${COMMON_VERT}
uniform vec3 uCentre;
varying vec3 vWorld;
varying float vNear;
void main() {
  vWorld = position;
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // Thin the layer when the eye is inside it, so it never becomes a flat sheet.
  vNear = smoothstep(1.5, 9.0, abs(cameraPosition.y - uCentre.y));
}
`;

const HALO_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uAmbient;
uniform vec3 fogColor;
uniform float fogDensity;
varying vec3 vWorld;
varying float vNear;
uniform vec3 uCentre;
uniform float uRadius;
void main() {
  // Per pixel: the disc's corners are far apart. The layer is gone into the water before it meets the
  // wall, so it never stops at a hard line there.
  float d = distance(vWorld, cameraPosition);
  float fog = 1.0 - exp(-fogDensity * fogDensity * d * d);
  // Soft outer edge so the disc never shows a rim where it meets the wall.
  float vEdge = 1.0 - smoothstep(0.2, 0.5, distance(vWorld.xz, uCentre.xz) / uRadius);
  // Slow wisps: two drifting sine fields stand in for noise.
  vec2 q = vWorld.xz * 0.045;
  float w = 0.5 + 0.25 * sin(q.x * 2.3 + uTime * 0.05 + sin(q.y * 1.7))
                + 0.25 * sin(q.y * 3.1 - uTime * 0.04 + sin(q.x * 2.1));
  float a = uOpacity * 0.5 * vEdge * vNear * mix(0.55, 1.0, w);
  vec3 c = mix(uColor * (0.55 + uAmbient), fogColor, fog);
  gl_FragColor = vec4(c, a * (1.0 - fog) * (1.0 - fog) * (1.0 - smoothstep(35.0, 90.0, d)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
