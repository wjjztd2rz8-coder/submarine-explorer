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
import { plainSurface } from '../../../render/lights.js';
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
 * Iron drinks the lamps. A hull stays darker than the sand it lies in, and keeps the falloff of the beam
 * across its plates instead of filling up with white. `far` is the share it sends back from 60 m away.
 */
const drinksLight = (far: number): string => /* glsl */ `{
  float full = max(max3(reflectedLight.directDiffuse + reflectedLight.directSpecular), 0.0001);
  float kept = min(1.0, mix(1.0, ${far.toFixed(2)}, smoothstep(26.0, 60.0, length(vViewPosition))) * pow(full, -0.35));
  reflectedLight.directDiffuse *= kept;
  reflectedLight.directSpecular *= kept;
}
#include <lights_fragment_end>`;

/**
 * Rusted riveted steel, all in the shader: no canvas textures to draw, load or stretch.
 *
 * Tone comes from 3D noise in the hull's own metres, in octaves from ten metres down to a
 * centimetre, so it never tiles and never smears along a UV. What the eye reads as rust is
 * layered: scabs of crust with a broken edge stand off the plate, runs of ochre come down the
 * sides from laps and openings, silt lies on every ledge. The plate grid (UV: four strakes and one
 * 8 m plate per repeat) places what plating really has: in-and-out laps, butt straps, rivet rows
 * and the hollows between the frames. The same heights drive the bump, so close up the lamps rake
 * over all of it. Paint colour in the vertices decides how far gone a piece is: warm hues rust,
 * greys stay painted with rust breaking through. `stains` is the hull's own drip map (plating.ts).
 */
function rustedPlates(
  mat: THREE.MeshStandardMaterial,
  fine: boolean,
  stains: THREE.Texture | null,
  welded: boolean,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStains = { value: stains ?? noStains() };
    shader.uniforms.uWelded = { value: welded };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vPlate;
varying vec3 vHull;
varying vec3 vHullN;
attribute vec2 uv1;
varying vec2 vStain;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vPlate = uv;
vHull = position;
vHullN = normal;
vStain = uv1;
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
uniform sampler2D uStains;
uniform bool uWelded; // flush plating: butt welds, no laps and hardly a rivet
varying vec2 vStain;
${RELIC_GLSL}
float sHeight;
float sRough;
float sOpen;
float sPx;
// An octave that fades to its mean before it can shimmer.
float sOct(vec3 p, float f, float seed) {
  float k = 1.0 - smoothstep(0.3, 0.8, sPx * f);
  return k <= 0.0 ? 0.5 : mix(0.5, rNoise(p * f + seed), k);
}
// Each octave is turned, so no lattice line survives into the shape of a patch.
const mat3 S_TURN = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6);`,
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
  sPx = length(fwidth(P));
  float side = 1.0 - smoothstep(0.45, 0.8, abs(vHullN.y));
  // One axis or the other: weighed by the normal, every dent in a plate would bend the runs round it.
  float along = abs(vHullN.x) > abs(vHullN.z) ? P.z : P.x;

  // The broadest patches, a deck high and several plates long, are what is left at a hundred metres.
  float n0 = rNoise(P * vec3(0.06, 0.13, 0.06) + 5.0);
  vec3 P1 = S_TURN * P, P2 = S_TURN * P1, P3 = S_TURN * P2;
  float n1 = sOct(P1, 0.55, 11.0);
  float n2 = sOct(P2, 2.1, 23.0);
  float n3 = sOct(P3, 6.7, 37.0);
  float n4 = sOct(P1 + 0.05 * n3, 19.0, 41.0);
#ifdef STEEL_FINE
  float n5 = sOct(P2, 58.0, 53.0);
#else
  float n5 = 0.5;
#endif

  // ---- the plating
  vec2 g = vec2(vPlate.x, vPlate.y * 4.0);
  float row = floor(g.y);
  g.x += 0.5 * mod(row, 2.0);
  vec2 cell = vec2(floor(g.x), row);
  vec2 uvp = fract(g);
  float h1 = rHash(vec3(cell, 3.7)), h2 = rHash(vec3(cell, 9.1));
  vec2 gw = fwidth(vec2(vPlate.x, vPlate.y * 4.0)) + 1e-5;
  float seamFade = side * (1.0 - smoothstep(0.08, 0.4, gw.y));
  float dv = 1.0 - uvp.y;
  float edge = min(dv, uvp.y); // to the nearest lap, in strakes (about 2 m)
  float proud = uWelded ? 0.5 : mod(row, 2.0);
  if (uWelded) seamFade *= 0.45;
  // Outer strakes stand off the inner ones: a step at both edges, and dirt in its corner.
  float step_ = (proud == 0.5 ? 0.0 : proud) * smoothstep(0.0, 0.006 + gw.y, edge);
  float corner = (1.0 - proud) * (1.0 - smoothstep(0.0, 0.05 + gw.y, edge));
  float butt = 1.0 - smoothstep(0.0, 0.0016 + gw.x, min(uvp.x, 1.0 - uvp.x));
  // Frames stand every 0.9 m or so; the plate has sunk a little between them.
  float ribs = 0.5 + 0.5 * cos(6.2831 * uvp.x * 9.0);
  float hollow = (1.0 - ribs * ribs) * smoothstep(0.35, 0.75, 0.6 * n1 + 0.4 * h2) * (1.0 - smoothstep(0.02, 0.08, gw.x));

  float rv = 0.0;
#ifdef STEEL_FINE
  float rf = side * (1.0 - smoothstep(0.0016, 0.006, gw.x)) * (1.0 - smoothstep(0.008, 0.03, gw.y));
  if (rf > 0.0 && !uWelded) {
    // Two staggered rows along each lap, and one either side of the butt.
    vec2 rp = vec2(uvp.x * 48.0, edge * 15.0 - 0.25);
    float rr = floor(rp.y);
    if (proud > 0.5 && rr >= 0.0 && rr < 2.0) {
      vec2 rc = fract(vec2(rp.x + 0.5 * rr, rp.y)) - 0.5;
      float dome = length(rc * vec2(1.0, 0.82));
      rv = sqrt(max(0.0, 1.0 - pow(dome / 0.29, 2.0)));
      if (rHash(vec3(floor(rp.x + 0.5 * rr), cell.x + 3.0, row * 2.0 + rr)) < 0.1) rv *= -0.8;
    }
    vec2 bp = vec2((min(uvp.x, 1.0 - uvp.x)) * 48.0 - 0.15, uvp.y * 12.0);
    if (bp.x > 0.0 && bp.x < 1.0) rv = max(rv, sqrt(max(0.0, 1.0 - pow(length((fract(bp) - 0.5) * vec2(1.0, 0.95)) / 0.29, 2.0))));
    rv *= rf * smoothstep(0.75, 0.5, n2 * 0.6 + n3 * 0.4); // crusted over in places
  }
#endif

  // ---- rust in layers: scabs over plate, with a broken edge that casts
  float scabN = 0.37 * n2 + 0.34 * n3 + 0.23 * n4 + 0.06 * n5;
  // Never sharper than the screen can draw.
  float soft = 0.045 + 2.2 * fwidth(scabN);
  float scabA = smoothstep(-soft, soft, scabN - 0.49 + 0.32 * (n1 - 0.5) + 0.25 * (n0 - 0.5));
  float scabB = smoothstep(-soft, soft, scabN - 0.57 + 0.3 * (n0 - 0.5) - 0.2 * (n1 - 0.5));

  // ---- runs: ochre and black weeps down the sides
  vec3 rq = vec3(along, P.y, 0.0);
  float r1 = rNoise(rq * vec3(1.7, 0.13, 1.0) + 4.0);
  float r2 = sOct(rq * vec3(1.0, 0.055, 1.0), 6.1, 8.0);
  float r3 = sOct(rq * vec3(1.0, 0.05, 1.0), 21.0, 15.0);
  // Where one run has started more follow: whole stretches of side stream with rust, others are bare.
  float fall = 0.42 * r1 + 0.35 * r2 + 0.23 * r3 + 0.22 * (n0 - 0.5);
  float wet = side * smoothstep(0.5, 0.68, fall + 0.1 * (1.0 - smoothstep(0.0, 0.6, dv)) * seamFade - 0.05);
  float weep = side * smoothstep(0.47, 0.33, fall);
  float stain = 0.0, dirt = 0.0;
  if (vStain.x >= 0.0) {
    // The map holds where each run goes; the noise gives it its ragged edge.
    vec2 sm = texture2D(uStains, vStain + vec2((r3 - 0.5) * 0.0006, 0.0)).rg;
    stain = smoothstep(0.08, 0.75, sm.r * (0.55 + 0.9 * r3) * (0.75 + 0.5 * n3));
    dirt = sm.g;
  }

  vec3 iron = vec3(0.0105, 0.0078, 0.0066);
  vec3 umber = vec3(0.021, 0.0117, 0.0074);
  vec3 rust = vec3(0.037, 0.0178, 0.0095);
  vec3 ochre = vec3(0.088, 0.037, 0.0125);
  vec3 pale = vec3(0.066, 0.052, 0.036);
  float tone = 0.45 * n0 + 0.35 * n1 + 0.2 * n2 + 0.12 * (h1 - 0.5);
  vec3 c = mix(iron, umber, smoothstep(0.3, 0.55, tone));
  c = mix(c, rust, scabA * (0.55 + 0.45 * smoothstep(0.35, 0.65, tone)));
  c = mix(c, mix(rust, ochre, 0.15 + 0.7 * n1), scabB * 0.6);
  c = mix(c, ochre * (0.55 + 0.7 * n3), 0.62 * wet);
  c = mix(c, iron * 0.8, 0.5 * weep);
  // A film of pale silt in the lee of the crust.
  c = mix(c, pale, 0.34 * smoothstep(0.52, 0.72, 0.5 * n4 + 0.3 * n1 + 0.2 * n5) * (1.0 - scabB) * smoothstep(0.35, 0.6, n0));
  c *= (0.62 + 2.6 * min(lum, 0.32)) * sOpen;
  float eaten = smoothstep(0.44, 0.56, 0.45 * n1 + 0.35 * n2 + 0.2 * n3 + 0.12 * (h2 - 0.5));
  vec3 painted = mix(paint * (0.7 + 0.6 * n2), c, 0.22 + 0.78 * max(eaten, 0.7 * wet));
  c = mix(painted, c, 0.12 + 0.88 * warm);
  c = mix(c, mix(ochre, rust, 0.35 * n2) * (0.6 + 0.8 * n4), 0.85 * stain);
  c *= 1.0 - 0.75 * dirt;

  c *= 1.0 - seamFade * (0.6 * corner + 0.55 * butt);
  c *= 0.62 + 0.76 * mix(n4, n5, 0.45);
  c *= 1.0 + 0.4 * max(rv, 0.0) + 0.6 * min(rv, 0.0);
  c *= 1.0 - 0.18 * hollow * side;
  // Broad patches, and dark under an overhang, where nothing settles.
  c *= (0.2 + 1.55 * mix(n0, n1, 0.25)) * (1.0 + 0.7 * min(vHullN.y + 0.15, 0.0));
  float sFar = smoothstep(26.0, 60.0, length(vViewPosition));
  // From afar a side is read by its plates and by patches as broad as a deck: both stand out more there.
  c *= mix(1.0, 0.4 + 1.2 * smoothstep(0.28, 0.68, 0.6 * n0 + 0.4 * n1), sFar) * (1.0 - 0.45 * sFar * seamFade * corner);
  diffuseColor.rgb = c * mix(0.56 + 0.12 * h1, 0.36 + 0.5 * h1, sFar * side);

  // ---- heights, in metres
  sHeight = 0.05 * (n1 - 0.5) + 0.03 * (n2 - 0.5)
    + 0.016 * scabA + 0.016 * scabB + 0.011 * (n3 - 0.5) + 0.006 * (n4 - 0.5) + 0.0024 * (n5 - 0.5)
    + side * 0.006 * (r3 - 0.5) + 0.014 * stain
    + seamFade * (0.018 * step_ - 0.012 * butt) - 0.022 * hollow * side + 0.02 * rv;
  sRough = 0.97 - 0.32 * (1.0 - warm) * (1.0 - eaten) - 0.24 * weep * (1.0 - scabA) - 0.12 * wet;
}`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  float up = inverseTransformDirection(normal, viewMatrix).y;
  normal = rBump(-vViewPosition, normal, sHeight, 1.0);
  // Silt lies on whatever faces up, thickest in the hollows, and on the little ledges the crust makes.
  float drift = rNoise(vHull * vec3(0.5, 0.5, 0.5) + 2.0) * 0.6 + rNoise(vHull * 1.9 + 9.0) * 0.4;
  float silt = smoothstep(0.45, 0.9, up) * smoothstep(0.3, 0.55, drift - 2.0 * sHeight);
  // On the thin edge of a lap it only holds here and there.
  float lapAt = fract(vPlate.y * 4.0);
  if (min(lapAt, 1.0 - lapAt) < 0.003) {
    float held = smoothstep(0.45, 0.65, rNoise(vHull * 1.3 + 31.0) * 0.6 + rNoise(vHull * 6.0) * 0.4);
    silt *= 0.5 * held;
    diffuseColor.rgb *= 0.25 + 0.4 * held;
  }
  float ledge = 0.3 * smoothstep(0.3, 0.75, inverseTransformDirection(normal, viewMatrix).y);
  vec3 mud = vec3(0.05, 0.037, 0.025) * (0.55 + 0.9 * drift);
  diffuseColor.rgb = mix(diffuseColor.rgb, mud, max(0.88 * silt, ledge) * sOpen);
}`,
      )
      .replace('#include <lights_fragment_end>', drinksLight(0.3))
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
  mat.customProgramCacheKey = () => `wreck-steel-8-${fine}`;
  // Geometry without a place on a stain map says so.
  Object.assign(mat, { defaultAttributeValues: { uv1: [-1, -1] } });
}

let blank: THREE.DataTexture | null = null;
function noStains(): THREE.DataTexture {
  if (!blank) {
    blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    blank.needsUpdate = true;
  }
  return blank;
}

/** Rusted steel: vertex colours carry the paint, the shader the rust, plating and relief. */
export function steelMaterial(detail: WreckDetail): THREE.MeshStandardMaterial {
  const fine = detail.textureSize > 256;
  return cachedMat(`steel:${fine}`, () => newSteel(fine, null, false));
}

/** The same steel for one hull that carries its own stain map. Not cached: the map is its own. */
export function stainedSteel(
  detail: WreckDetail,
  stains: THREE.Texture,
  welded = false,
): THREE.MeshStandardMaterial {
  return newSteel(detail.textureSize > 256, stains, welded);
}

function newSteel(
  fine: boolean,
  stains: THREE.Texture | null,
  welded: boolean,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.08,
  });
  rustedPlates(mat, fine, stains, welded);
  mat.name = 'wreck-steel';
  return mat;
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
  vec3 P = vTimber;
  float px = length(fwidth(P));
  float f1 = 1.0 - smoothstep(0.03, 0.15, px);
  float f2 = 1.0 - smoothstep(0.01, 0.04, px);
  float side = 1.0 - smoothstep(0.4, 0.8, abs(vTimberN.y));
  // Planks run fore and aft: a hand's breadth on the hull's sides, narrower on deck.
  float across = (side > 0.5 ? P.y / 0.26 : P.x / 0.16) + 0.06 * (rNoise(vec3(P.z * 0.8, 3.0, 1.0)) - 0.5);
  float plank = floor(across), at = fract(across);
  float own = rHash(vec3(plank, 4.0, 2.0));
  float butts = P.z / 5.2 + own * 7.0;
  float own2 = rHash(vec3(plank, floor(butts), 8.0));
  float gap = 1.0 - smoothstep(0.03, 0.09 + fwidth(across), min(at, 1.0 - at));
  gap = max(gap, 1.0 - smoothstep(0.002, 0.004 + fwidth(butts), min(fract(butts), 1.0 - fract(butts))));
  gap *= f1 * (0.45 + 0.55 * smoothstep(0.3, 0.6, rNoise(vec3(P.z * 1.7, plank, 5.0))));
  // Noise is drawn out along the grain, each plank cut from its own tree.
  vec3 G = vec3(P.xy * 26.0 + own * 40.0, P.z * 1.3);
  float grain = mix(0.5, 0.6 * rNoise(G) + 0.4 * rNoise(G * vec3(3.1, 3.1, 2.3)), f1);
  float broad = rNoise(P * vec3(0.5, 0.7, 0.2) + 7.0);
  float mid = rNoise(P * vec3(3.1, 3.4, 0.9) + 3.0);
  float stain = smoothstep(0.35, 0.8, 0.45 * broad + 0.25 * mid + 0.3 * own2);
  diffuseColor.rgb *= mix(0.4, 0.13, stain) * (0.45 + 1.1 * grain) * (0.7 + 0.6 * own2);
  // Bare, bleached fibres where the surface has worn.
  float worn = smoothstep(0.55, 0.75, 0.6 * mid + 0.4 * grain) * (1.0 - stain);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.026, 0.0205), 0.5 * worn);
  float run = rNoise(vec3((P.x + P.z) * 3.2, P.y * 0.35, 9.0));
  diffuseColor.rgb *= 1.0 - 0.4 * side * smoothstep(0.5, 0.75, run);
  diffuseColor.rgb *= 1.0 - 0.7 * gap;
  float pit = mix(0.5, rNoise(P * vec3(40.0, 40.0, 15.0)), f2);
  tHeight = 0.012 * (grain - 0.5) + 0.016 * (own2 - 0.5) + 0.02 * (mid - 0.5) - 0.02 * gap + 0.004 * (pit - 0.5);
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
  mat.customProgramCacheKey = () => 'wreck-timber-7';
}

/** Wooden planking (Endurance hull and decks, Bismarck's teak). */
export function woodMaterial(detail: WreckDetail): THREE.MeshStandardMaterial {
  return cachedMat(`wood:${detail.textureSize}:${detail.normalMap}`, () => {
    const maps = woodMaps(detail.textureSize, detail.normalMap);
    return timberMaterial(maps?.map ?? null, maps?.normal ?? null);
  });
}

export function timberMaterial(
  map: THREE.Texture | null,
  normalMap: THREE.Texture | null,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map,
    normalMap,
    roughness: 0.95,
    metalness: 0,
  });
  if (mat.normalMap) mat.normalScale.set(0.6, 0.6);
  withMean(mat, mat.map);
  weatheredWood(mat);
  // Not 'wreck-wood': the wreck preset clones that name to tint it, and a clone loses the shader.
  mat.name = 'wreck-timber';
  return mat;
}

/** Untextured vertex-coloured material for small instanced fittings, debris and railings. */
export function fittingMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('fitting', () => plainSurface({ roughness: 0.88, metalness: 0.15 }));
}

/** Mud and slide blocks: vertex-coloured, fully rough, not metallic. */
export function sedimentMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('sediment', () => plainSurface({ roughness: 1, metalness: 0 }));
}

/** Sessile animals: soft, matte, vertex + instance coloured. */
export function growthMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('growth', () => plainSurface({ roughness: 0.97, metalness: 0 }));
}

/** Rusticles: the hull's own iron, eaten and hung out to dry by bacteria. */
export function rusticleMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('rusticle', () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
    });
    // Rusticles are porous and layered: bands of ochre and near-black, a crumbling skin.
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrow;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
#ifdef USE_INSTANCING
  vGrow = mat3(instanceMatrix) * position + fract(instanceMatrix[3].xyz * 0.317) * 30.0;
#else
  vGrow = position;
#endif`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 vGrow;\n${RELIC_GLSL}\nfloat gH;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float px = length(fwidth(vGrow));
  float a = mix(0.5, rNoise(vGrow * vec3(16.0, 5.0, 16.0)), 1.0 - smoothstep(0.02, 0.06, px));
  float b = mix(0.5, rNoise(vGrow * vec3(46.0, 30.0, 46.0)), 1.0 - smoothstep(0.008, 0.024, px));
  diffuseColor.rgb *= (0.35 + 1.3 * a) * (0.6 + 0.8 * b);
  gH = 0.03 * (a - 0.5) + 0.012 * (b - 0.5);
}`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\nnormal = rBump(-vViewPosition, normal, gH, 1.0);',
        )
        .replace('#include <lights_fragment_end>', drinksLight(0.25));
    };
    m.customProgramCacheKey = () => 'wreck-rusticle-2';
    m.name = 'wreck-rusticle';
    return m;
  });
}

/**
 * Portholes and windows with depth: the panel is one flat piece on the plating, and the shader
 * follows the line of sight in through it to the wall of the recess or the glass at its back.
 */
export function openingMaterial(): THREE.MeshStandardMaterial {
  return cachedMat('opening', () => {
    const m = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.1,
    });
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float aHole;
varying float vHole;
varying float vOwn;
varying vec3 vIn;
varying vec3 vInDir;
varying vec3 vAx;
varying vec3 vAy;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
{
  mat4 im = modelMatrix;
  #ifdef USE_INSTANCING
    im = modelMatrix * instanceMatrix;
  #endif
  vHole = aHole;
  vOwn = fract(sin(dot(im[3].xyz, vec3(12.9, 78.2, 37.7))) * 437.5);
  vIn = position;
  vec3 eye = cameraPosition - (im * vec4(position, 1.0)).xyz;
  // Into the panel's own (scaled) frame.
  vInDir = -vec3(dot(im[0].xyz, eye) / dot(im[0].xyz, im[0].xyz), dot(im[1].xyz, eye) / dot(im[1].xyz, im[1].xyz), dot(im[2].xyz, eye) / dot(im[2].xyz, im[2].xyz));
  vAx = normalize(mat3(viewMatrix) * im[0].xyz);
  vAy = normalize(mat3(viewMatrix) * im[1].xyz);
}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_fragment_end>', drinksLight(0.12))
        .replace(
          '#include <common>',
          `#include <common>
varying float vHole;
varying float vOwn;
varying vec3 vIn;
varying vec3 vInDir;
varying vec3 vAx;
varying vec3 vAy;
${RELIC_GLSL}
vec2 oWall;
float oRough;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  oWall = vec2(0.0);
  oRough = 0.9;
  vec3 q = vIn * 9.0 + vOwn * 50.0;
  if (vHole > 0.5) {
    vec3 d = normalize(vInDir);
    d.z = min(d.z, -0.02);
    float deep = vHole > 1.5 ? 0.42 : 0.55;
    float t;
    vec2 wall;
    if (vHole > 1.5) {
      vec2 k = (sign(d.xy) * 0.43 - vIn.xy) / (d.xy + sign(d.xy) * 1e-4);
      t = min(k.x, k.y);
      wall = k.x < k.y ? vec2(-sign(d.x), 0.0) : vec2(0.0, -sign(d.y));
    } else {
      float a = dot(d.xy, d.xy) + 1e-5, b = dot(vIn.xy, d.xy), c = dot(vIn.xy, vIn.xy) - 0.1764;
      t = (-b + sqrt(max(0.0, b * b - a * c))) / a;
      wall = -normalize(vIn.xy + d.xy * t + 1e-5);
    }
    float z = -t * d.z;
    if (z < deep) {
      vec3 at = vIn + d * t;
      float crust = rNoise(at * 11.0 + vOwn * 50.0);
      // The sill of the recess has caught a century of silt.
      vec3 skin = mix(vec3(0.024, 0.0125, 0.0075), vec3(0.034, 0.028, 0.021), smoothstep(0.4, 0.9, wall.y));
      diffuseColor.rgb = skin * (0.5 + crust) * (1.0 - 0.75 * z / deep);
      oWall = wall;
    } else {
      vec2 at = vIn.xy + d.xy * (deep / -d.z);
      if (vOwn < 0.45) {
        // Glass still in it, filmed over from below.
        float film = smoothstep(0.1, -0.35, at.y + 0.3 * (rNoise(vec3(at * 7.0, vOwn * 40.0)) - 0.5));
        diffuseColor.rgb = mix(vec3(0.0035, 0.0045, 0.005), vec3(0.03, 0.026, 0.02), 0.75 * film);
        oRough = mix(0.14, 0.9, film);
      } else diffuseColor.rgb = vec3(0.0012, 0.0011, 0.001);
    }
  } else diffuseColor.rgb *= 0.2 + 1.5 * rNoise(q) * rNoise(q * 3.7 + 4.0);
}`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = oRough;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
if (dot(oWall, oWall) > 0.1) normal = normalize(vAx * oWall.x + vAy * oWall.y + 0.35 * normal);`,
        );
    };
    m.customProgramCacheKey = () => 'wreck-opening-2';
    m.name = 'wreck-opening';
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
  return cachedMat(`sil:${color}`, () => plainSurface({ color, roughness: 0.95, metalness: 0.05 }));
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
