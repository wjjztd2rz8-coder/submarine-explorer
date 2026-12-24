/**
 * Vehicle materials.
 *
 * One small set per built vehicle, one material per "slot". `kit.ts` merges
 * every static part by slot, so the slot count is the static draw-call count.
 *
 * Readability in dark water. Below ~300 m the only light is the boat's own,
 * and it points away from the hull, so a physically lit model is a black
 * cut-out. Documentary footage solves this with a light on the
 * camera; the lit slots do the same in the shader:
 *
 * - a soft "camera key": a view-space light from above and behind the camera
 *   that shades albedo (with a small gloss term), so the livery, panel lines
 *   and shape read at chase distance;
 * - the fresnel rim from `Config.submarine.hullRim*`, which separates the
 *   silhouette from the seabed and the water behind it.
 *
 * Both are added to the emissive term, so they cost no scene lights and do
 * not light the terrain. `VehicleLook.key` scales the key for the preview.
 */

import * as THREE from 'three';
import { vehicleSurfaces, type SurfaceSet } from './textures.js';
import type { HullPaint } from '../game/Cosmetics.js';

/** Material slots. Static geometry is merged per slot. */
export type Slot =
  | 'foam' // syntactic-foam fairings (vertex colours carry the livery)
  | 'frame' // painted frame, skids, ducts, arms (vertex colours)
  | 'metal' // titanium sphere, machined housings, hubs
  | 'lens' // lamp lenses: follow the headlights on/off
  | 'glow' // viewport interior, screens, status LEDs: always on
  | 'acrylic'; // Class A transparent pressure sphere

export interface VehicleLook {
  /** Fresnel rim colour and strength (Config.submarine.hullRim*). 0 disables. */
  rimColor: number;
  rimStrength: number;
  /** Constant emissive floor (Config.submarine.hullEmissive). */
  emissive: number;
  /** Camera-key strength, 0..1. */
  key: number;
}

export const DEFAULT_LOOK: VehicleLook = {
  rimColor: 0x6f93a3,
  rimStrength: 0.55,
  emissive: 0x0b1318,
  key: 0.55,
};

/** Shared uniforms: every lit vehicle material points at the same objects. */
interface LitUniforms {
  uRimColor: { value: THREE.Color };
  uKeyColor: { value: THREE.Color };
  uKeyDir: { value: THREE.Vector3 };
  /** Per-site brightness scale on the lit result (1 = unchanged). */
  uHullLight: { value: number };
}

function litUniforms(look: VehicleLook): LitUniforms {
  return {
    uRimColor: { value: new THREE.Color(look.rimColor).multiplyScalar(look.rimStrength) },
    // Slightly cool key, like an HMI on a companion vehicle filtered by water.
    uKeyColor: { value: new THREE.Color(0xcfe6f0).multiplyScalar(look.key) },
    uKeyDir: { value: new THREE.Vector3(0.35, 0.82, 0.45).normalize() },
    uHullLight: { value: 1 },
  };
}

/**
 * What a hull mirrors: dark water below, blue above, one soft light overhead and to the side, all blurred
 * by the roughness. Written down rather than kept as a map, which costs every hull material six reads.
 */
const SKY_GLSL = /* glsl */ `
vec3 waterSky( vec3 d, float rough ) {
  float q = rough * rough;
  float lamp = exp( ( 8.0 - 6.0 * q ) * ( dot( d, vec3( 0.6494, 0.7604, 0.0 ) ) - 1.0 ) );
  return max( vec3( 0.0013, 0.0039, 0.0074 ) + q * vec3( 0.0045, 0.0142, 0.021 )
    + vec3( 0.0059, 0.0298, 0.0485 ) * d.y * ( 1.0 + d.y * ( 1.0 - 0.89 * q ) )
    + vec3( 0.1069, 0.2113, 0.2742 ) * ( 1.0 - 0.85 * q ) * lamp, 0.0 );
}
`;

/**
 * Inject the camera key and rim into a standard material. `normal`,
 * `vViewPosition`, `diffuseColor`, `roughnessFactor` and `metalnessFactor` are
 * all in scope at `emissivemap_fragment` in MeshStandard/MeshPhysical.
 */
function addKeyAndRim(
  mat: THREE.MeshStandardMaterial,
  u: LitUniforms,
  sky: number,
  rimScale = 1,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = u.uRimColor;
    shader.uniforms.uKeyColor = u.uKeyColor;
    shader.uniforms.uKeyDir = u.uKeyDir;
    shader.uniforms.uHullLight = u.uHullLight;
    shader.uniforms.uRimScale = { value: rimScale };
    shader.uniforms.uSky = { value: sky };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uRimColor;\nuniform vec3 uKeyColor;\nuniform vec3 uKeyDir;\nuniform float uRimScale;\nuniform float uHullLight;\nuniform float uSky;\n' +
          SKY_GLSL,
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          '{',
          '  vec3 vDir = normalize( vViewPosition );',
          '  float vRim = 1.0 - saturate( dot( normal, vDir ) );',
          '  totalEmissiveRadiance += uRimColor * uRimScale * ( vRim * vRim * vRim );',
          '  float kLam = saturate( dot( normal, uKeyDir ) );',
          '  float kWrap = kLam * 0.8 + 0.2;',
          '  vec3 kHalf = normalize( uKeyDir + vDir );',
          '  float kSpec = pow( saturate( dot( normal, kHalf ) ), mix( 90.0, 6.0, roughnessFactor ) );',
          '  vec3 kSpecCol = mix( vec3( 0.04 ), diffuseColor.rgb, metalnessFactor );',
          '  totalEmissiveRadiance += uKeyColor * ( diffuseColor.rgb * kWrap * ( 1.0 - 0.65 * metalnessFactor )',
          '    + kSpecCol * kSpec * ( 1.0 - roughnessFactor ) * 1.6 );',
          '}',
        ].join('\n'),
      )
      .replace(
        '#include <lights_fragment_maps>',
        [
          '{',
          '  vec3 up = ( vec4( surface.n, 0.0 ) * viewMatrix ).xyz;',
          '  vec3 back = normalize( mix( reflect( - surface.v, surface.n ), surface.n, surface.a2 ) );',
          '  back = ( vec4( back, 0.0 ) * viewMatrix ).xyz;',
          '  irradiance += PI * uSky * waterSky( up, 1.0 );',
          '  reflectedLight.indirectSpecular += uSky * waterSky( back, rough )',
          '    * ( surface.f0 * sheen.x + sheen.y );',
          '}',
        ].join('\n'),
      )
      .replace(
        '#include <opaque_fragment>',
        [
          // Highlight shoulder: pale livery under a close headlight (the hull
          // 30 m ahead of the boat, the bow inside its own beams) would clip
          // to flat white. Compress the top of the range, keeping hue.
          '{',
          // Scene ambient/hemisphere fill and the boat's own lamps (a metre from the
          // hull) sum far past the shoulder on pale paint and read as a flat slab.
          // Keep a share of both so the key, normal map and rim carry the form.
          '  outgoingLight -= reflectedLight.indirectDiffuse * 0.85',
          '    + ( reflectedLight.directDiffuse + reflectedLight.directSpecular ) * 0.5;',
          '  outgoingLight *= uHullLight;',
          '  float hi = max( max( outgoingLight.r, outgoingLight.g ), outgoingLight.b );',
          '  if ( hi > 0.5 ) {',
          // tanh can overflow its positive exponential on software GPUs
          // under hull-close lamps. This equivalent uses only exp(x <= 0).
          '    float shoulderDecay = exp( -2.0 * ( hi - 0.5 ) / 0.4 );',
          '    float sh = 0.5 + 0.4 * ( 1.0 - shoulderDecay ) / ( 1.0 + shoulderDecay );',
          '    outgoingLight *= sh / hi;',
          '  }',
          '}',
          '#include <opaque_fragment>',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => `vehicle-key-rim-stable-shoulder-light-sky`;
}

/** One marking on the hull: centre, axes, size (vehicle metres) and its atlas region (u0, v0, u1, v1). */
export interface Marking {
  pos: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  out: THREE.Vector3;
  w: number;
  h: number;
  region: THREE.Vector4;
}

/** Colour under the paint shop's stencils; `vHullAt` and `vHullOut` are in vehicle metres. */
const MARKS_GLSL = /* glsl */ `
{
  vec2 markUv = vec2( 0.0 );
  vec4 markGrad = vec4( 0.0 );
  float marked = 0.0;
  vec3 facing = normalize( vHullOut );
  vec3 px = dFdx( vHullAt ), py = dFdy( vHullAt );
  for ( int i = 0; i < HULL_MARKS; i ++ ) {
    vec3 d = vHullAt - uMarkPos[ i ];
    vec2 q = vec2( dot( d, uMarkRight[ i ] ), dot( d, uMarkUp[ i ] ) );
    if ( max( abs( q.x ), abs( q.y ) ) < 0.5 && abs( dot( d, uMarkOut[ i ] ) ) < 0.4 && dot( facing, uMarkOut[ i ] ) > 0.25 ) {
      vec4 r = uMarkRegion[ i ];
      vec2 size = r.zw - r.xy;
      markUv = r.xy + ( q + 0.5 ) * size;
      markGrad = vec4( vec2( dot( px, uMarkRight[ i ] ), dot( px, uMarkUp[ i ] ) ) * size,
        vec2( dot( py, uMarkRight[ i ] ), dot( py, uMarkUp[ i ] ) ) * size );
      marked = 1.0;
    }
  }
  vec4 ink = textureGrad( uMarkAtlas, markUv, markGrad.xy, markGrad.zw );
  diffuseColor.rgb = mix( diffuseColor.rgb, ink.rgb / max( ink.a, 0.01 ), marked * ink.a * 0.96 );
}
`;

const HULL_MARKS = 11;
const nowhere = (): THREE.Vector3[] =>
  Array.from({ length: HULL_MARKS }, () => new THREE.Vector3());

/** Owns one vehicle's materials. */
export class VehicleMaterials {
  readonly uniforms: LitUniforms;
  readonly bySlot: Record<Slot, THREE.Material>;
  readonly strobe: THREE.MeshBasicMaterial;
  readonly halo: THREE.SpriteMaterial | null;
  /** Hull numbers, names and badges: painted into the fairing by projection, in vehicle metres. */
  private readonly markings = {
    uMarkAtlas: { value: null as THREE.Texture | null },
    uMarkPos: { value: nowhere() },
    /** Right and up across each marking, divided by its size. */
    uMarkRight: { value: nowhere() },
    uMarkUp: { value: nowhere() },
    uMarkOut: { value: nowhere() },
    uMarkRegion: { value: Array.from({ length: HULL_MARKS }, () => new THREE.Vector4()) },
  };
  private readonly lensBase = new THREE.Color(1, 1, 1);
  private lensesOn = true;
  readonly paintUniforms = {
    uHullPaint: { value: 0 },
    uHullBase: { value: new THREE.Color(1, 1, 1) },
    uHullAccent: { value: new THREE.Color(1, 1, 1) },
  };
  private readonly extra: THREE.Material[] = [];

  /**
   * @param withHalo  strobe halo sprite (not on the low LOD)
   * @param textured  tiling albedo/normal/roughness maps; the low tier skips
   *                  them and keeps vertex paint only (no texture memory)
   */
  constructor(look: VehicleLook, withHalo: boolean, textured = true) {
    this.uniforms = litUniforms(look);
    const surf = textured ? vehicleSurfaces() : null;
    const emissive = new THREE.Color(look.emissive);

    const withTiling = (set: SurfaceSet | undefined, m: THREE.MeshStandardMaterial): void => {
      if (!set) return;
      // The textures are shared between materials; the repeat lives on each
      // material's own clone of the texture object (same image, no re-upload).
      const rep = 1 / set.tileM;
      const map = set.map.clone();
      const normalMap = set.normalMap.clone();
      const roughnessMap = set.roughnessMap.clone();
      for (const t of [map, normalMap, roughnessMap]) t.repeat.set(rep, rep);
      m.map = map;
      m.normalMap = normalMap;
      m.roughnessMap = roughnessMap;
    };

    const foam = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      emissive,
    });
    foam.defines = { ...foam.defines, HULL_MARKS };
    withTiling(surf?.foam, foam);
    foam.normalScale.set(0.9, 0.9);
    addKeyAndRim(foam, this.uniforms, 0.55);

    const frame = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 1,
      metalness: 0.35,
      emissive,
    });
    withTiling(surf?.frame, frame);
    addKeyAndRim(frame, this.uniforms, 0.7);

    const metal = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.75,
      emissive,
    });
    withTiling(surf?.metal, metal);
    addKeyAndRim(metal, this.uniforms, 1.1);

    // Unlit and HDR: vertex colours above 1 feed the bloom pass where there is one.
    const lens = new THREE.MeshBasicMaterial({ vertexColors: true, color: this.lensBase });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true });

    const acrylic = new THREE.MeshStandardMaterial({
      color: 0xdfeff5,
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    addKeyAndRim(acrylic, this.uniforms, 2.2, 2.2);

    this.bySlot = { foam, frame, metal, lens, glow, acrylic };
    this.strobe = new THREE.MeshBasicMaterial({ color: 0x9fb9c4 });
    this.halo = withHalo
      ? new THREE.SpriteMaterial({
          map: haloTexture(),
          color: 0xe8f4ff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      : null;
    // Keep the original vertex pattern and dark fittings; recolour fairings only.
    // Uniforms work on textured and low-tier materials without rebuilding geometry.
    const compileFoam = foam.onBeforeCompile;
    foam.onBeforeCompile = (shader, renderer) => {
      compileFoam.call(foam, shader, renderer);
      Object.assign(shader.uniforms, this.paintUniforms, this.markings);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vHullAt;\nvarying vec3 vHullOut;',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvHullAt = position;\nvHullOut = normal;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vHullAt;
varying vec3 vHullOut;
uniform sampler2D uMarkAtlas;
uniform vec3 uMarkPos[ HULL_MARKS ];
uniform vec3 uMarkRight[ HULL_MARKS ];
uniform vec3 uMarkUp[ HULL_MARKS ];
uniform vec3 uMarkOut[ HULL_MARKS ];
uniform vec4 uMarkRegion[ HULL_MARKS ];
uniform float uHullPaint;\nuniform vec3 uHullBase;
uniform vec3 uHullAccent;`,
        )
        .replace(
          '#include <color_fragment>',
          [
            '#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )',
            '  vec3 sourcePaint = vColor.rgb;',
            '  float bright = max(max(sourcePaint.r, sourcePaint.g), sourcePaint.b);',
            '  float shade = min(min(sourcePaint.r, sourcePaint.g), sourcePaint.b);',
            '  vec3 rewardPaint = bright < 0.25 ? sourcePaint :',
            '    (bright - shade > 0.18 ? uHullAccent : uHullBase * clamp(bright / 0.9, 0.65, 1.1));',
            '  diffuseColor *= vec4(mix(sourcePaint, rewardPaint, uHullPaint), vColor.a);',
            '#endif',
            MARKS_GLSL,
          ].join('\n'),
        );
    };
    foam.customProgramCacheKey = () => 'vehicle-key-rim-stable-shoulder-light-hull-paint-v2';
  }

  /** Lens tint is visual only: scene lights and their range/intensity stay intact. */
  setCosmetics(paint: HullPaint | null, trim: number | null): void {
    this.paintUniforms.uHullPaint.value = paint ? 1 : 0;
    this.paintUniforms.uHullBase.value.setHex(paint?.base ?? 0xffffff);
    this.paintUniforms.uHullAccent.value.setHex(paint?.accent ?? 0xffffff);
    this.lensBase.setHex(trim ?? 0xffffff);
    this.setLensesOn(this.lensesOn);
  }

  /** Lamp lenses dim when the headlights are switched off. */
  setLensesOn(on: boolean): void {
    this.lensesOn = on;
    (this.bySlot.lens as THREE.MeshBasicMaterial).color
      .copy(this.lensBase)
      .multiplyScalar(on ? 1 : 0.08);
  }

  /**
   * Paint markings into the fairing itself. The fragment shader projects each one onto whatever hull
   * lies under it, so lettering follows the curve and cannot float, clip or drop out at an angle.
   * Call before the first draw. Room is always left for `HULL_MARKS` of them, so that every hull has the
   * same shader; the ones left over face nowhere.
   */
  setMarkings(atlas: THREE.Texture, marks: readonly Marking[]): void {
    const u = this.markings;
    u.uMarkAtlas.value = atlas;
    for (const [i, m] of marks.slice(0, HULL_MARKS).entries()) {
      u.uMarkPos.value[i] = m.pos;
      u.uMarkRight.value[i] = m.right.clone().divideScalar(m.w);
      u.uMarkUp.value[i] = m.up.clone().divideScalar(m.h);
      u.uMarkOut.value[i] = m.out;
      u.uMarkRegion.value[i] = m.region;
    }
  }

  /** Track a material created elsewhere so dispose() frees it too. */
  own<T extends THREE.Material>(m: T): T {
    this.extra.push(m);
    return m;
  }

  dispose(): void {
    const disposeTex = (m: THREE.Material): void => {
      const s = m as THREE.MeshStandardMaterial;
      // Clones of the shared textures: dispose the wrapper objects only when
      // they are not the cached originals (the GPU image is shared by source).
      for (const t of [s.map, s.normalMap, s.roughnessMap]) if (t && t !== haloCache) t.dispose?.();
    };
    for (const m of Object.values(this.bySlot)) {
      disposeTex(m);
      m.dispose();
    }
    this.strobe.dispose();
    this.halo?.dispose();
    this.markings.uMarkAtlas.value?.dispose();
    for (const m of this.extra) m.dispose();
  }
}

let haloCache: THREE.DataTexture | null = null;

/** Radial falloff sprite for the strobe flash. */
function haloTexture(): THREE.DataTexture {
  if (haloCache) return haloCache;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const core = Math.exp(-d * d * 18);
      const glow = Math.max(0, 1 - d) ** 3 * 0.45;
      const a = Math.min(1, core + glow);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  haloCache = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  haloCache.magFilter = THREE.LinearFilter;
  haloCache.minFilter = THREE.LinearFilter;
  haloCache.needsUpdate = true;
  return haloCache;
}
