/** Materials for the geo set pieces: vertex colours times a neutral detail map. */

import * as THREE from 'three';
import type { PropsConfig } from '../../../core/Config.js';
import type { GeoDetail } from './detail.js';
import { fbm3, smooth } from './shared.js';
import { detailTexture, type GeoTexKind } from './textures.js';

/** Overall albedo multiplier for geo rock (vertex colours are authored in natural colours). */
export const ALBEDO = 0.07;

/** Tint for instanced life (colonies, worms, sponges, mats): brighter than rock, but not clipping. */
export const LIFE_TINT = 0x666666;

/** Mineral islands at two scales: broad encrustation and finer broken edges on existing vertices. */
export function mineralCrust(
  geometry: THREE.BufferGeometry,
  seed: number,
  crust: PropsConfig['chimneyCrust'],
): void {
  const pos = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const colors = geometry.getAttribute('color');
  const tint = new THREE.Color(crust.color);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / crust.scaleM;
    const y = pos.getY(i) / crust.scaleM;
    const z = pos.getZ(i) / crust.scaleM;
    const broad = fbm3(x, y, z, seed ^ 0x6c41, 3);
    const grain = fbm3(x * 3, y * 3, z * 3, seed ^ 0x8f13, 2);
    // Shelves catch more precipitate; recessed sulfide and the rusty underlying palette still show.
    const patch = smooth(0.42, 0.68, broad * 0.7 + grain * 0.3);
    const shelf = 0.7 + 0.3 * Math.max(0, normal.getY(i));
    c.fromBufferAttribute(colors, i).lerp(tint, crust.amount * patch * shelf);
    colors.setXYZ(i, c.r, c.g, c.b);
  }
  colors.needsUpdate = true;
}

interface GeoMaterialOpts {
  roughness?: number;
  bumpScale?: number;
  side?: THREE.Side;
  /** Use vertex colours (merged meshes); instanced meshes use instanceColor instead. */
  vertexColors?: boolean;
}

export function geoMaterial(
  kind: GeoTexKind,
  d: GeoDetail,
  o: GeoMaterialOpts = {},
): THREE.MeshStandardMaterial {
  const map = detailTexture(kind, d.textureSize);
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: o.vertexColors ?? true,
    roughness: o.roughness ?? 0.92,
    metalness: 0,
    map,
    // Banded strata alias badly as a bump map at range; they read fine from colour alone.
    bumpMap: d.bump && kind !== 'strata' ? map : null,
    bumpScale: o.bumpScale ?? 0.9,
    side: o.side ?? THREE.FrontSide,
  });
  // The game's headlights are strong up close and the art direction keeps rock dark: scale the
  // albedo down so pale rock (carbonate, tuff) does not clip to white.
  m.color.setScalar(ALBEDO / (map ? Math.max(0.05, map.userData.meanLinear as number) : 1));
  return m;
}

/** Share of the authored lift that survives: below the sunlit zone nothing glows by itself. */
const LIFT = 0.05;

/**
 * A faint self-lit lift that follows the vertex colours (and so keeps the form: pale tops,
 * stained undersides). Stands in for scattered light so a set piece stays readable in the
 * dark water beyond the headlight beams. `k` is the linear emissive of a white vertex;
 * `floor` (0..1) is how much of it dark vertices keep.
 */
export function vertexGlow(
  m: THREE.MeshStandardMaterial,
  k: number,
  tint = 0xffffff,
  floor = 0,
): void {
  m.emissive.set(tint).multiplyScalar(k * LIFT);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowFloor = { value: floor };
    shader.fragmentShader = `uniform float uGlowFloor;\n${shader.fragmentShader}`.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>\n#ifdef USE_COLOR\ntotalEmissiveRadiance *= mix(vColor.rgb, vec3(1.0), uGlowFloor);\n#endif\n// Up-facing surfaces catch more of the faint downwelling light: gives the lift some form.\ntotalEmissiveRadiance *= 0.4 + 0.6 * (0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)));`,
    );
  };
  m.customProgramCacheKey = () => 'vertexGlow3';
}

/** Monterey only: layer filtered erosion normals over the smooth reconstructed wall. */
export function canyonRockDetail(m: THREE.MeshStandardMaterial, strength: number): void {
  const compile = m.onBeforeCompile;
  const cacheKey = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    shader.vertexShader =
      'varying vec3 vCanyonPosition;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvCanyonPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader =
      'varying vec3 vCanyonPosition;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
      vec3 cp = vCanyonPosition;
      vec3 phase = cp * vec3(7.0, 11.0, 6.0);
      vec3 filtered = vec3(1.0) - smoothstep(vec3(0.8), vec3(2.5), fwidth(phase));
      vec3 grad = cos(phase) * filtered * vec3(0.35, 0.5, 0.35);
      // Phase-warped along the wall so the bedding relief never runs as evenly spaced contours.
      float bed = (cp.y + cp.x * 0.07 + cp.z * 0.03) * 4.2 + 3.0 * sin(cp.x * 0.13 + 0.9 * sin(cp.z * 0.21 + cp.y * 0.17)) + 2.0 * sin(cp.y * 0.31 + cp.x * 0.07);
      // Bedding relief swells and fades along the wall so the corrugation never repeats evenly.
      float swell = 0.5 + 0.5 * sin(cp.x * 0.09 + 1.7 * sin(cp.y * 0.05)) * sin(cp.y * 0.11 + cp.x * 0.04 + 2.0);
      grad += vec3(0.07, 1.0, 0.03) * cos(bed) * (0.25 + 0.75 * swell) * (1.0 - smoothstep(0.8, 2.5, fwidth(bed)));
      grad = mat3(viewMatrix) * grad;
      grad -= normal * dot(normal, grad);
      normal = normalize(normal - grad * ${strength.toFixed(3)} * (1.0 - smoothstep(20.0, 80.0, length(vViewPosition))));`,
      );
  };
  m.customProgramCacheKey = () => `${cacheKey}-canyon-detail-${strength}`;
}

/** What `rockSurface` cuts into a rock face; strengths are 0..1 unless noted. */
export interface RockSurface {
  /** Relief depth (m) of the whole pattern; 0 keeps only the colour (Low). */
  depth: number;
  /** Bedding: thin layers etched to different depths. */
  beds: number;
  /** Solution scallops and pockets, as in limestone. */
  pits: number;
  /** Joints and shrinkage cracks. */
  cracks: number;
  /** Runnels and drip rings down a hanging stone. */
  drip: number;
  /** Pale silt lying on whatever faces up. */
  silt: number;
}

/**
 * Real relief for the big painted rock faces, which otherwise carry only vertex colours a metre or
 * more apart. Solid 3D noise on world position, so nothing stretches on a wall, a roof or an
 * underside, and nothing repeats. Colour and bump come from the same height, so every dark hollow
 * is a hollow. Each scale fades before it falls under a pixel.
 */
export function rockSurface(m: THREE.MeshStandardMaterial, o: RockSurface): void {
  const compile = m.onBeforeCompile;
  const cacheKey = m.customProgramCacheKey();
  const cut = { value: new THREE.Vector4(o.beds, o.pits, o.cracks, o.drip) };
  const lie = { value: new THREE.Vector2(o.silt, o.depth) };
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    shader.uniforms.uRockCut = cut;
    shader.uniforms.uRockLie = lie;
    shader.vertexShader =
      'varying vec3 vRockPos;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 rockAt = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  rockAt = instanceMatrix * rockAt;
#endif
  vRockPos = (modelMatrix * rockAt).xyz;
}`,
      );
    shader.fragmentShader =
      /* glsl */ `varying vec3 vRockPos;
uniform vec4 uRockCut; // beds, pits, cracks, drip
uniform vec2 uRockLie; // silt, depth
float rockHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float rockNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rockHash(i), rockHash(i + vec3(1,0,0)), u.x), mix(rockHash(i + vec3(0,1,0)), rockHash(i + vec3(1,1,0)), u.x), u.y),
             mix(mix(rockHash(i + vec3(0,0,1)), rockHash(i + vec3(1,0,1)), u.x), mix(rockHash(i + vec3(0,1,1)), rockHash(i + vec3(1,1,1)), u.x), u.y), u.z);
}
` +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  vec3 rp = vRockPos;
  vec3 rn = inverseTransformDirection(normal, viewMatrix);
  float px = length(fwidth(rp));
  // Detail of size s (m) is gone by the time a pixel spans half of it.
  float k1 = 1.0 - smoothstep(0.2, 0.7, px), k2 = 1.0 - smoothstep(0.05, 0.18, px), k3 = 1.0 - smoothstep(0.012, 0.05, px);
  float broad = rockNoise(rp * 0.31 + 4.0);
  float mid = mix(0.5, rockNoise(rp * 1.15 + 1.7 * broad), k1);
  float fine = k2 > 0.0 ? mix(0.5, rockNoise(rp * 4.3 + 7.0), k2) : 0.5;
  float grain = k3 > 0.0 ? mix(0.5, rockNoise(rp * 17.0 + 3.0), k3) : 0.5;
  float h = 0.9 * (broad - 0.5) + 0.75 * (mid - 0.5) + 0.36 * (fine - 0.5) + 0.12 * (grain - 0.5);
  float shade = 1.0;
  if (uRockCut.x > 0.0) {
    float y = rp.y + 0.9 * broad + 0.05 * rp.x;
    float b1 = mix(0.5, rockNoise(vec3(rp.x * 0.09, y * 1.9, rp.z * 0.09) + 21.0), k1);
    float b2 = mix(0.5, rockNoise(vec3(rp.x * 0.3, y * 7.0, rp.z * 0.3) + 31.0), k2);
    h += uRockCut.x * (1.3 * (smoothstep(0.3, 0.7, b1) - 0.5) + 0.45 * (b2 - 0.5));
    shade *= 1.0 + uRockCut.x * (0.5 * (b1 - 0.5) + 0.4 * (b2 - 0.5));
  }
  if (uRockCut.y > 0.0) {
    // Scallops: shallow bowls meeting in sharp crests. Pockets: a few bowls dissolved right in.
    float s1 = smoothstep(0.0, 0.7, abs(rockNoise(rp * vec3(1.9, 1.5, 1.9) + 1.3 * mid + 41.0) - 0.5) * 2.0);
    float s2 = k2 > 0.0 ? smoothstep(0.0, 0.7, abs(rockNoise(rp * 6.1 + 51.0) - 0.5) * 2.0) : 0.3;
    float pocket = smoothstep(0.6, 0.86, rockNoise(rp * vec3(1.5, 1.9, 1.5) + 61.0)) * k1;
    float small = k2 > 0.0 ? smoothstep(0.68, 0.82, rockNoise(rp * 7.7 + 71.0)) * smoothstep(0.4, 0.6, mid) * k2 : 0.0;
    h -= uRockCut.y * (0.55 * (1.0 - s1) * (1.0 - s1) * k1 + 0.2 * (1.0 - s2) * k2 + 1.3 * pocket + 0.35 * small);
    shade *= 1.0 - uRockCut.y * (0.65 * pocket + 0.45 * small);
  }
  if (uRockCut.z > 0.0) {
    float c1 = abs(rockNoise(rp * vec3(0.7, 0.32, 0.7) + 0.35 * fine + 81.0) - 0.5);
    float c2 = abs(rockNoise(rp * vec3(3.1, 1.9, 3.1) + 91.0) - 0.5);
    float crack = (1.0 - smoothstep(0.0, 0.03 + 0.25 * px, c1)) * smoothstep(0.5, 0.66, rockNoise(rp * 0.55 + 17.0)) * k1;
    crack = max(crack, 0.45 * (1.0 - smoothstep(0.0, 0.07, c2)) * smoothstep(0.5, 0.7, mid) * k2);
    h -= uRockCut.z * 0.8 * crack;
    shade *= 1.0 - uRockCut.z * 0.6 * crack;
  }
  if (uRockCut.w > 0.0) {
    float run = rockNoise(vec3(rp.x * 7.0, rp.y * 0.5, rp.z * 7.0) + 13.0);
    float ring = mix(0.5, rockNoise(vec3(rp.x * 0.8, rp.y * 8.0, rp.z * 0.8) + 23.0), k2);
    h += uRockCut.w * (0.7 * (run - 0.5) + 0.4 * (ring - 0.5));
    shade *= 1.0 + uRockCut.w * (0.7 * (run - 0.5) + 0.35 * (ring - 0.5));
  }
  // Hollows hold dark film, crests are clean stone; warm and cool stains drift over both.
  shade *= mix(0.6, 1.28, smoothstep(-0.7, 0.7, h));
  float stain = smoothstep(0.42, 0.68, broad * 0.55 + mid * 0.45);
  diffuseColor.rgb *= shade * mix(vec3(0.9, 0.97, 1.04), vec3(1.1, 1.02, 0.88), stain);
  float lies = smoothstep(0.55, 0.9, rn.y) * smoothstep(0.3, 0.6, 0.6 * mid + 0.4 * fine - 0.25 * h);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.15 + 0.025, uRockLie.x * lies);
  roughnessFactor = clamp(roughnessFactor + 0.12 * (fine - 0.5) + 0.3 * uRockLie.x * lies, 0.0, 1.0);
  if (uRockLie.y > 0.0) {
  h *= uRockLie.y * (1.0 - 0.7 * uRockLie.x * lies) * (1.0 - 0.75 * smoothstep(0.02, 0.2, px));
  vec3 at = -vViewPosition;
  vec3 ax = dFdx(at), ay = dFdy(at);
  vec3 r1 = cross(ay, normal), r2 = cross(normal, ax);
  float det = dot(ax, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  // Soft limit on the slope: a raking lamp should shade a surface, not speckle it.
  vec3 slope = grad / max(abs(det), 1e-12);
  normal = normalize(normal - slope / (1.0 + 1.8 * length(slope)));
  }
}
`,
      );
  };
  m.customProgramCacheKey = () => `${cacheKey}-rock-2`;
}

/**
 * Hydrothermal sulfide crust for chimney bodies: rough mineral grain at two scales, dark
 * sulfide stain pooling in hollows and running down steep faces, and a pale microbial film on
 * shallow shelves. Value noise on world position (no UVs, no texture fetches) over the vertex
 * colours, so every vent site using the shared chimney builders gets it. `grain` is the normal
 * perturbation strength (detail tiers only; pass 0 on Low, which keeps just the albedo).
 */
export function sulfideCrust(
  m: THREE.MeshStandardMaterial,
  o: { stain: number; film: number; grain: number },
): void {
  const compile = m.onBeforeCompile;
  const cacheKey = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    shader.vertexShader =
      'varying vec3 vSulfPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSulfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader =
      /* glsl */ `varying vec3 vSulfPos;
float sulfHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float sulfNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sulfHash(i), sulfHash(i + vec3(1,0,0)), u.x), mix(sulfHash(i + vec3(0,1,0)), sulfHash(i + vec3(1,1,0)), u.x), u.y),
             mix(mix(sulfHash(i + vec3(0,0,1)), sulfHash(i + vec3(1,0,1)), u.x), mix(sulfHash(i + vec3(0,1,1)), sulfHash(i + vec3(1,1,1)), u.x), u.y), u.z);
}
// Crust relief: broken mineral islands (coarse) over knobbly grain (fine); 0..1.
float sulfRelief(vec3 p, float fine) {
  float coarse = sulfNoise(p * 2.2);
  float knob = sulfNoise(p * 9.0) * 0.6 + sulfNoise(p * 21.0) * 0.4;
  return coarse * 0.6 + knob * 0.4 * fine;
}
` +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  vec3 sp = vSulfPos;
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  float kd = length(vViewPosition);
  float fine = 1.0 - smoothstep(18.0, 70.0, kd);
  float far = 1.0 - smoothstep(70.0, 220.0, kd);
  float steep = smoothstep(0.2, 0.7, 1.0 - abs(wn.y));
  float h = sulfRelief(sp, fine);
  // Stain: dark sulfide pooling in the low patches, plus long streaks stretched in height.
  float pool = smoothstep(0.5, 0.3, h);
  float streak = smoothstep(0.5, 0.78, sulfNoise(vec3(sp.x * 3.1, sp.y * 0.35, sp.z * 3.1) + 4.0)) * steep;
  float stain = clamp(0.6 * pool + 0.7 * streak, 0.0, 1.0) * far;
  // Microbial film: pale, patchy, on shelves and the upper rims of the crust islands.
  float shelf = smoothstep(0.25, 0.75, wn.y);
  float film = smoothstep(0.55, 0.8, sulfNoise(sp * 1.3 + 9.0) * 0.7 + h * 0.3) * (0.35 + 0.65 * shelf) * far;
  diffuseColor.rgb *= 1.0 - ${o.stain.toFixed(3)} * stain;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.9, 0.82, 0.74), 0.5 * stain);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.14, 1.0) + vec3(0.02), ${o.film.toFixed(3)} * film);
  if (${o.grain.toFixed(3)} > 0.0) {
    vec3 sPos = -vViewPosition;
    vec3 dpx = dFdx(sPos), dpy = dFdy(sPos);
    float dhx = dFdx(h), dhy = dFdy(h);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
    float det = dot(dpx, r1);
    vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
    normal = normalize(abs(det) * normal - grad * ${o.grain.toFixed(3)} * (0.4 + 0.6 * fine) * far);
  }
}
`,
      );
  };
  m.customProgramCacheKey = () => `${cacheKey}-sulfide-${o.stain}-${o.film}-${o.grain}`;
}
