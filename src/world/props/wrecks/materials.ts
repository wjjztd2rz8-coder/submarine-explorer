/**
 * Shared wreck materials and the weathering paint pass.
 *
 * Materials are cached per (kind, tier detail), so every wreck and scatter kit
 * on a site shares one steel, one wood, one void and one growth material:
 * fewer shader programs and state changes. All are MeshStandardMaterial (or
 * basic, for the unlit void) so fog and the headlights act on them like the
 * terrain; none of them glow (art-direction §4).
 *
 * The paint pass turns each piece's base colour (black hull paint, white
 * superstructure paint, grey warship paint, teak, varnished oak) into a
 * weathered one: rust blotches and gravity-fed streaks, patchy growth, a
 * darker mud line and silt on up-facing surfaces. It is a pure function of
 * position and normal, so it is deterministic and testable headlessly.
 */

import * as THREE from 'three';
import type { WreckDetail } from './detail.js';
import { woodMaps } from './textures.js';
import { sliced, type Steps } from '../../../util/slices.js';
import { RELIC_GLSL } from '../finds/material.js';
import { valueNoise3 } from './shared.js';

const cache = new Map<string, THREE.Material>();

function cachedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = cache.get(key) as T | undefined;
  if (!m) {
    m = make();
    cache.set(key, m);
  }
  return m;
}

/** Wreck palette (art-direction §0 plus the paint colours of the real ships). */
export const WRECK_COLORS = {
  rust: 0x4c2e20,
  rustDark: 0x2a1811,
  rustOrange: 0x70442a,
  growth: 0x4e5a3e,
  silt: 0x5e554b,
  mud: 0x3d352e,
  blackPaint: 0x2a2320, // Titanic / Endurance hull
  whitePaint: 0x6f6352, // Titanic superstructure, a century on: rust-stained tan
  greyPaint: 0x5d5e5b, // Kriegsmarine grey
  teak: 0x6f6454, // weathered deck planking
  oak: 0x34291e, // varnished rails and deckhouses, darkened
  interior: 0x120c09, // torn-open decks and holds
  brass: 0x5a4e32,
} as const;

function withMean(mat: THREE.MeshStandardMaterial, map: THREE.Texture | null): void {
  const mean = (map?.userData as { meanLinear?: number } | undefined)?.meanLinear ?? 1;
  mat.color.setScalar(1 / Math.max(0.2, mean));
}

/**
 * Rusted riveted steel, all in the shader: no canvas textures to draw, load or stretch.
 *
 * Tone comes from 3D noise in the hull's own metres (umber scale, rust, orange bloom, pale flaking),
 * so it never tiles and never smears along a UV. The plate grid (four strakes and two butt joints
 * per UV repeat) only places what plating really has: lapped seams that catch the light, rivet
 * rows, a stain under each lap and short broken runs of rust. The same heights drive the bump, so
 * close up the lamps rake over blisters, pits, laps and rivet heads. Paint colour in the vertices
 * decides how far gone a piece is: warm hues rust, greys stay painted with rust breaking through.
 */
function rustedPlates(mat: THREE.MeshStandardMaterial, fine: boolean): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vPlate;
varying vec3 vHull;
varying vec3 vHullN;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vPlate = uv;
vHull = position;
vHullN = normal;
#ifdef USE_INSTANCING
  vHull = mat3(instanceMatrix) * position + fract(instanceMatrix[3].xyz * 0.137) * 40.0;
  vHullN = normalize(mat3(instanceMatrix) * normal);
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${fine ? '#define STEEL_FINE' : ''}
varying vec2 vPlate;
varying vec3 vHull;
varying vec3 vHullN;
${RELIC_GLSL}
float sHeight;
float sRough;
float sOpen;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 paint = diffuseColor.rgb;
  float lum = dot(paint, vec3(0.3, 0.59, 0.11));
  sOpen = smoothstep(0.0004, 0.007, lum); // near-black paint marks the inside of things
  float warm = smoothstep(0.12, 0.5, (paint.r - paint.b) / (paint.r + paint.b + 1e-4));
  vec3 P = vHull;
  float px = length(fwidth(P));
  // Domain warp keeps every patch edge ragged.
  float w1 = rNoise(P * 0.55 + 3.0), w2 = rNoise(P * 2.3 + 17.0);
  vec3 Q = P + 0.9 * (vec3(w1, w2, w1 * w2) - 0.5);
  float n0 = rNoise(Q * 0.23 + 5.0);
  float n1 = rNoise(Q * 1.1 + 11.0);
  float n2 = rNoise(Q * 4.7);
  float f3 = 1.0 - smoothstep(0.03, 0.1, px);
  float n3 = mix(0.5, rNoise(Q * 15.0), f3);
#ifdef STEEL_FINE
  float f4 = 1.0 - smoothstep(0.008, 0.03, px);
  float n4 = mix(0.5, rNoise(P * 52.0), f4);
#else
  float n4 = 0.5;
#endif
  float patchy = 0.42 * n0 + 0.33 * n1 + 0.16 * n2 + 0.09 * n3;

  // The plating. Seams wander a little: strakes bow, butt joints drift.
  vec2 g = vec2(vPlate.x * 2.0, vPlate.y * 4.0) + vec2(0.05, 0.07) * (vec2(w1, w2) - 0.5);
  float row = floor(g.y);
  g.x += 0.5 * mod(row, 2.0) + 0.13 * rHash(vec3(row, 1.0, 2.0));
  vec2 cell = vec2(floor(g.x), row);
  vec2 uvp = fract(g);
  float h1 = rHash(vec3(cell, 3.7)), h2 = rHash(vec3(cell, 9.1));
  vec2 gw = fwidth(g) + 1e-5;
  float seamFade = 1.0 - smoothstep(0.05, 0.25, max(gw.x, gw.y));
  float dv = 1.0 - uvp.y;
  // A lap: this plate's top edge tucks under the strake above, which stands proud.
  float lap = 1.0 - smoothstep(0.0, 0.02 + gw.y, dv);
  float butt = 1.0 - smoothstep(0.0, 0.008 + gw.x, min(uvp.x, 1.0 - uvp.x));
  // Rivets: two staggered rows under the lap, one row each side of the butt.
  float rv = 0.0;
#ifdef STEEL_FINE
  float rf = (1.0 - smoothstep(0.004, 0.016, gw.x)) * (1.0 - smoothstep(0.01, 0.04, gw.y));
  if (rf > 0.0) {
    vec2 rp = vec2(g.x * 26.0, dv * 13.0);
    float rr = floor(rp.y);
    if (rr < 2.0) {
      vec2 rc = fract(vec2(rp.x + 0.5 * rr, rp.y)) - 0.5;
      rv = 1.0 - smoothstep(0.16, 0.34, length(rc));
      if (rHash(vec3(floor(rp.x + 0.5 * rr), row, rr)) < 0.12) rv *= -0.7; // lost: a hole
    }
    rv *= rf;
  }
#endif

  // Colour: scale over rust over whatever paint is left.
  vec3 umber = vec3(0.0135, 0.0088, 0.0072);
  vec3 rust = vec3(0.041, 0.0205, 0.0125);
  vec3 bloom = vec3(0.105, 0.044, 0.017);
  vec3 flake = vec3(0.075, 0.057, 0.04);
  float t = patchy + 0.09 * (h1 - 0.5);
  vec3 c = mix(umber, rust, smoothstep(0.34, 0.56, t));
  c = mix(c, bloom, smoothstep(0.55, 0.72, t + 0.12 * (n3 - 0.5)) * 0.75);
  c = mix(c, flake, smoothstep(0.66, 0.8, 0.55 * n2 + 0.45 * n3) * smoothstep(0.35, 0.6, n1) * 0.55);
  c *= (0.62 + 2.6 * min(lum, 0.32)) * sOpen;
  float eaten = smoothstep(0.5, 0.64, 0.5 * n1 + 0.3 * n2 + 0.2 * n3 + 0.12 * (h2 - 0.5));
  vec3 painted = mix(paint * (0.75 + 0.5 * n2), c, 0.25 + 0.75 * eaten);
  c = mix(painted, c, 0.12 + 0.8 * warm);

  // Runs: short, broken, only down the sides, starting at laps and rivets.
  float side = 1.0 - smoothstep(0.45, 0.8, abs(vHullN.y));
  float along = dot(P.xz, vec2(abs(vHullN.z), abs(vHullN.x)) );
  float run = rNoise(vec3(along * 5.5, P.y * 0.42 + h1 * 9.0, 4.0)) * 0.65 + 0.35 * rNoise(vec3(along * 17.0, P.y * 0.9, 8.0));
  float drip = smoothstep(0.56, 0.74, run) * side * (1.0 - smoothstep(0.1, 0.35 + 0.65 * h2, dv)) * seamFade;
  c = mix(c, mix(bloom, umber, step(0.45, h1)) * 0.75, 0.42 * drip);
  c *= 1.0 - 0.5 * lap * seamFade - 0.4 * butt * seamFade;
  c *= 1.0 - 0.35 * smoothstep(0.02, 0.0, abs(dv - 0.03)) * seamFade;
  c *= 0.72 + 0.56 * n4;
  c *= 1.0 + 0.35 * max(rv, 0.0) + 0.6 * min(rv, 0.0);
  diffuseColor.rgb = c * (0.5 + 0.22 * h1);

  // Heights in metres: blisters and flaking, pits, laps, rivet heads.
  sHeight = 0.16 * (n1 - 0.5) * (1.0 - smoothstep(0.3, 1.0, px)) + 0.075 * (n2 - 0.5) * (1.0 - smoothstep(0.08, 0.3, px))
    + 0.028 * (n3 - 0.5) + 0.007 * (n4 - 0.5)
    + seamFade * (0.03 * lap - 0.02 * butt) + 0.016 * rv;
  sRough = 0.98 - 0.3 * (1.0 - warm) * (1.0 - eaten) - 0.16 * smoothstep(0.5, 0.2, t);
}`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  float up = inverseTransformDirection(normal, viewMatrix).y;
  normal = rBump(-vViewPosition, normal, sHeight, 1.0);
  // Silt lies on whatever faces up, thickest in the hollows.
  float silt = smoothstep(0.5, 0.95, up) * smoothstep(0.25, 0.6, rNoise(vHull * 0.8 + 2.0) - 3.0 * sHeight);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.062, 0.055, 0.045), 0.8 * silt * sOpen);
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `// Cool grazing-angle edge light separates the hull from the dark water behind it.
  {
    float rimFacing = 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
    outgoingLight += vec3(0.05, 0.08, 0.09) * pow(rimFacing, 4.0);
  }
#include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `wreck-steel-dark2-${fine}`;
}

/** Rusted steel: vertex colours carry the paint, the shader the rust, plating and relief. */
export function steelMaterial(detail: WreckDetail): THREE.MeshStandardMaterial {
  const fine = detail.textureSize > 256;
  return cachedMat(`steel:${fine}`, () => {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.08,
    });
    rustedPlates(mat, fine);
    mat.name = 'wreck-steel';
    return mat;
  });
}

/** A century under water on timber: grain raised, seams opened, dark stain below pale worn edges. */
function weatheredWood(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vTimber;\nvarying vec3 vTimberN;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTimber = position;\nvTimberN = normal;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTimber;
varying vec3 vTimberN;
${RELIC_GLSL}
float tHeight;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec3 P = vTimber + 0.8 * (vec3(rNoise(vTimber * 0.9), rNoise(vTimber * 1.1 + 31.0), rNoise(vTimber * 1.3 + 57.0)) - 0.5);
  float px = length(fwidth(P));
  float f1 = 1.0 - smoothstep(0.03, 0.15, px);
  // Ships' timber runs fore and aft; noise is drawn out along it.
  float grain = mix(0.5, rNoise(vec3(vTimber.xy * 26.0, vTimber.z * 1.3)), f1);
  float broad = rNoise(P * vec3(0.7, 0.9, 0.24) + 7.0);
  float mid = rNoise(P * vec3(3.1, 3.4, 0.9) + 3.0);
  float stain = smoothstep(0.42, 0.7, 0.6 * broad + 0.4 * mid);
  diffuseColor.rgb *= mix(0.42, 0.1, stain) * (0.6 + 0.8 * grain);
  // Bare, bleached fibres where the surface has worn.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.0175, 0.014), 0.4 * smoothstep(0.62, 0.8, mid) * (1.0 - stain));
  float side = 1.0 - smoothstep(0.4, 0.8, abs(vTimberN.y));
  float run = rNoise(vec3((P.x + P.z) * 3.2, P.y * 0.35, 9.0));
  diffuseColor.rgb *= 1.0 - 0.55 * side * smoothstep(0.55, 0.75, run);
  tHeight = 0.02 * (grain - 0.5) + 0.05 * (mid - 0.5);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = rBump(-vViewPosition, normal, tHeight, 1.0);',
      )
      .replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.2;',
      );
  };
  mat.customProgramCacheKey = () => 'wreck-timber-6';
}

/** Wooden planking (Endurance hull and decks, Bismarck's teak). */
export function woodMaterial(detail: WreckDetail): THREE.MeshStandardMaterial {
  return cachedMat(`wood:${detail.textureSize}:${detail.normalMap}`, () => {
    const maps = woodMaps(detail.textureSize, detail.normalMap);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: maps?.map ?? null,
      normalMap: maps?.normal ?? null,
      roughness: 0.95,
      metalness: 0,
    });
    if (mat.normalMap) mat.normalScale.set(0.6, 0.6);
    withMean(mat, mat.map);
    weatheredWood(mat);
    // Not 'wreck-wood': the wreck preset clones that name to tint it, and a clone loses the shader.
    mat.name = 'wreck-timber';
    return mat;
  });
}

/** Untextured vertex-coloured material for small instanced fittings, debris and railings. */
export function fittingMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('fitting', () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.15,
    });
    m.name = 'wreck-fitting';
    return m;
  });
}

/** Mud and slide blocks: vertex-coloured, fully rough, not metallic. */
export function sedimentMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('sediment', () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    });
    m.name = 'wreck-sediment';
    return m;
  });
}

/** Rusticles and sessile animals: soft, matte, vertex + instance coloured. */
export function growthMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('growth', () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.97,
      metalness: 0,
    });
    m.name = 'wreck-growth';
    return m;
  });
}

/** Near-black for openings into the hull (Grand Staircase well, barbettes, hatches). Fogged. */
export function voidMaterial(): THREE.MeshBasicMaterial {
  return cachedMat('void', () => {
    const m = new THREE.MeshBasicMaterial({ color: 0x030202 });
    m.name = 'wreck-void';
    return m;
  });
}

/** Flat material for the far silhouette. */
export function silhouetteMaterial(color: number): THREE.MeshStandardMaterial {
  return cachedMat(`sil:${color}`, () => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0.05 });
    m.name = 'wreck-silhouette';
    return m;
  });
}

// ------------------------------------------------------------------ paint

interface PaintOptions {
  seed: number;
  /** 0 = original paint shows through, 1 = rust everywhere. */
  rustiness: number;
  /** Strength of the patchy growth overlay (0..1). */
  growth: number;
  /** Silt on up-facing surfaces (0..1). */
  silt: number;
  /** Height of the darker mud-splashed band above y = 0 (m). */
  mudBand: number;
  /**
   * Plate-by-plate variation for riveted hulls: (plate height m, plate length m,
   * strength 0..1). Each staggered plate gets its own tone and rust, with a
   * few plates sprung darker, so the strakes stop repeating.
   */
  plates?: readonly [number, number, number];
  /**
   * Pull the weathered colour toward a grey-brown of the same brightness (0..1),
   * for hulls whose orange rust reads too warm under the lights.
   */
  muted?: number;
  /** Wood keeps its grain colour; no rust streaking. */
  wood?: boolean;
  /**
   * Strake-by-strake plank colour on top of `wood`: tannin-stained brown to
   * bleached grey, with long patches along the hull (mean brightness kept).
   */
  plankTone?: boolean;
  /** Extra per-vertex brightness multiplier (the dark torn interior, say). */
  shadeAt?: (x: number, y: number, z: number) => number;
}

const _base = new THREE.Color();
const _c = new THREE.Color();
const _r = new THREE.Color();
const RUST = new THREE.Color(WRECK_COLORS.rust);
const RUST_DARK = new THREE.Color(WRECK_COLORS.rustDark);
const RUST_ORANGE = new THREE.Color(WRECK_COLORS.rustOrange);
const GROWTH = new THREE.Color(WRECK_COLORS.growth);
const SILT = new THREE.Color(WRECK_COLORS.silt);
const MUD = new THREE.Color(WRECK_COLORS.mud);
/** Plank tone multipliers: tannin-stained oak, and silvery weathered grey. */
const TANNIN = new THREE.Color(0.7, 0.54, 0.4);
const GREY = new THREE.Color(1.08, 1.12, 1.15);

/**
 * Weather the base colours of a merged wreck geometry in place (its `color`
 * attribute). Pure maths on position and normal.
 */
export function paintWreck(geom: THREE.BufferGeometry, o: PaintOptions): void {
  const col = geom.getAttribute('color') as THREE.BufferAttribute;
  (col.array as Float32Array).set(
    sliced(
      () => weathered(geom, o),
      (done) => done,
    ),
  );
  col.needsUpdate = true;
}

function* weathered(geom: THREE.BufferGeometry, o: PaintOptions): Steps<Float32Array> {
  const pos = geom.getAttribute('position');
  const nrm = geom.getAttribute('normal');
  const col = geom.getAttribute('color') as THREE.BufferAttribute;
  const S = THREE.MathUtils.smoothstep;
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    if (i % 200 === 0) yield;
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    _base.fromBufferAttribute(col, i);
    const big = valueNoise3(x * 0.07, y * 0.07, z * 0.07, o.seed);
    const mid = valueNoise3(x * 0.35, y * 0.35, z * 0.35, o.seed ^ 0x1b);
    // Vertical streaks: fast across, slow down the height.
    const streak = valueNoise3(x * 1.3 + 3.1, y * 0.06, z * 1.3, o.seed ^ 0x77);
    if (o.wood) {
      _c.copy(_base).multiplyScalar(0.75 + 0.45 * mid);
      if (o.plankTone) {
        // Each strake (0.45 m of height) has its own tone; slow patches run along the hull.
        const strake = valueNoise3(Math.floor(y / 0.45) * 7.13 + 0.5, 1.5, 2.5, o.seed ^ 0x3c);
        const patch = valueNoise3(x * 0.1, y * 0.05, z * 0.16, o.seed ^ 0x6d);
        _r.copy(TANNIN).lerp(GREY, S(0.55 * strake + 0.45 * patch, 0.3, 0.7));
        _c.multiply(_r);
      }
    } else {
      const rustMix = THREE.MathUtils.clamp(
        o.rustiness + (big - 0.5) * 0.9 + (streak - 0.5) * 0.5,
        0,
        1,
      );
      _r.copy(RUST_DARK)
        .lerp(RUST, S(mid, 0.15, 0.6))
        .lerp(RUST_ORANGE, S(streak, 0.62, 0.92) * 0.8);
      _c.copy(_base)
        .lerp(_r, rustMix)
        .multiplyScalar(0.8 + 0.35 * mid);
    }
    if (o.plates) {
      const [ph, pl, amt] = o.plates;
      const row = Math.floor(y / ph);
      // Stagger each row; hull length runs along z, width folds in via x.
      const along = Math.floor((z + x * 0.5) / pl + row * 0.37);
      const h = valueNoise3(row * 7.7 + 0.5, along * 3.1 + 0.5, 4.5, o.seed ^ 0x2d);
      const h2 = valueNoise3(row * 2.3 + 9.5, along * 5.9 + 0.5, 1.5, o.seed ^ 0x4e);
      _c.multiplyScalar(0.74 + amt * (h - 0.5) * 0.9);
      _c.lerp(RUST_DARK, amt * S(h2, 0.55, 0.85) * 0.6);
      _c.lerp(RUST_ORANGE, amt * S(h2, 0.1, 0.32) * 0.3);
    }
    const g = S(valueNoise3(x * 0.12, y * 0.2, z * 0.12, o.seed ^ 0x9e), 0.58, 0.85) * o.growth;
    _c.lerp(GROWTH, g * 0.7);
    // Mud line: a dark splashed band near the seabed, darkest at y = 0.
    if (o.mudBand > 0) {
      const edge = o.mudBand * (0.7 + 0.6 * big);
      const m = 1 - S(y, 0, edge);
      if (m > 0) _c.lerp(MUD, m * 0.85).multiplyScalar(1 - 0.35 * m);
    }
    const up = S(nrm.getY(i), 0.55, 0.9);
    if (up > 0 && o.silt > 0) {
      _c.lerp(
        SILT,
        up * o.silt * (0.35 + 0.65 * valueNoise3(x * 0.11, 5.3, z * 0.11, o.seed ^ 0x5)),
      );
    }
    if (o.muted) {
      const lum = _c.r * 0.3 + _c.g * 0.59 + _c.b * 0.11;
      _c.lerp(_r.setRGB(lum * 0.9, lum * 0.89, lum * 0.82), o.muted);
    }
    if (o.shadeAt) _c.multiplyScalar(o.shadeAt(x, y, z));
    out[i * 3] = _c.r;
    out[i * 3 + 1] = _c.g;
    out[i * 3 + 2] = _c.b;
  }
  return out;
}
