/**
 * `feature: "stalactite-cluster"` (Great Blue Hole): a drowned karst alcove, a
 * curved limestone wall with a scalloped overhanging ceiling whose underside
 * carries clusters of fluted stalactites, fallen blocks blending the foot of
 * the wall into the seabed,. The
 * stalactites formed in air-filled caves during glacial sea-level lows and now
 * sit at roughly 40–50 m depth. dims = [width, ledge projection, height].
 */

import * as THREE from 'three';
import type { PropsConfig } from '../../../core/Config.js';
import { propManifest } from '../../../core/SiteManifest.js';
import { sliced, type Steps } from '../../../util/slices.js';
import { geoDetail } from './detail.js';
import { geoMaterial as baseGeoMaterial, rockSurface, vertexGlow } from './materials.js';
import {
  endRatio,
  pinchScale,
  endSink,
  extrudeProfile,
  copyBoxes,
  talusColliders,
  wallColliders,
  wallEnvelope,
} from './scarp.js';
import {
  boxCH,
  fbm3,
  impostorFromBoxes,
  lump,
  mergeAll,
  mulberry32,
  paint,
  place,
  projectUVs,
  smooth,
  type BuiltProp,
} from './shared.js';
import {
  buildTalusMesh,
  placeRocks,
  rockMatrix,
  talusBedLevel,
  talusMeshSampler,
  talusSurface,
  type TalusShape,
} from './talus.js';
import type { GeoBuildInput } from './types.js';

const WALL = new THREE.Color(0x9b9482);
const WALL_DARK = new THREE.Color(0x5b5648);
const TIP = new THREE.Color(0xd2c6a6);
const AMBER = new THREE.Color(0xb59a6a);
const OCHRE = new THREE.Color(0xc79a52);
const GREY_BROWN = new THREE.Color(0x6a604f);
const DRAPE = new THREE.Color(0x8c8470);
const BED_WARM = new THREE.Color(0xb39a68);
const BED_COOL = new THREE.Color(0x7d8179);
/** Cool teal-grey of the water-filled depths: the apron and lower wall grade toward it. */
const BLUE_GREY = new THREE.Color(0x4e6c80);
const CREAM_OCHRE = new THREE.Color(0xd4b57e);
const DEEP_TEAL = new THREE.Color(0x5f817f);
/** The cliff face's warm brown, which the roof top takes so it is not a separate pale slab. */
const STRATA = new THREE.Color(0x7a6444);
/** Shadow inside an undercut gallery: close to the wall tone, a little cooler. */
const CAVE_DARK = new THREE.Color(0x2e3a40);

const EDGE_START = 0.55;

/** Sunlit pale limestone: the shared rock albedo (kept dark for vents and tuff) is lifted. */
const LIMESTONE_LIFT = 2.7;
const geoMaterial: typeof baseGeoMaterial = (kind, d, o) => {
  const m = baseGeoMaterial(kind, d, o);
  m.color.multiplyScalar(LIMESTONE_LIFT);
  // Scattered light keeps the shelf pale tan like the hole's walls, not a dark silhouette.
  vertexGlow(m, 0.1, 0xc4d2c6, 0.35);
  return m;
};

/** Light from the mouth of an undercut fades with depth into it: whole from z = `edge.y` out, gone at `edge.x`. */
export function openingLight(m: THREE.MeshStandardMaterial, edge: THREE.Vector2): void {
  const opening = { value: edge };
  const inherited = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    inherited.call(m, shader, renderer);
    shader.uniforms.uOpening = opening;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGrottoDepth;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrottoDepth = position.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vGrottoDepth;\nuniform vec2 uOpening;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\nfloat openingLight = 1.0 - smoothstep(uOpening.x, uOpening.y, vGrottoDepth);\ntotalEmissiveRadiance *= 0.2 + 0.8 * openingLight;`,
      );
  };
  m.customProgramCacheKey = () => `${key}-opening`;
}

/** Terraced silt: beds shaded by height, ripples, grain and a roughness of their own. */
export function sedimentBeds(
  m: THREE.MeshStandardMaterial,
  sediment: PropsConfig['blueHoleApron'],
): void {
  const inherited = m.onBeforeCompile;
  const cacheKey = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    inherited.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float sedimentRoughness;\nattribute float bedLevel;\nvarying float vSedimentRoughness;\nvarying float vBedLevel;\nvarying vec2 vSilt;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSedimentRoughness = sedimentRoughness;\nvBedLevel = bedLevel;\nvSilt = position.xy;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vSedimentRoughness;\nvarying float vBedLevel;\nvarying vec2 vSilt;',
      )
      // Terraces are contours of height: shade each bed per pixel (lit lip, silted foot) so the
      // steps read at any triangle density, including Low's coarse grid.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float bedF = fract(vBedLevel);
float bedRise = smoothstep(0.04, 0.3, bedF) * (1.0 - smoothstep(0.7, 0.96, bedF));
diffuseColor.rgb *= 1.0 - ${sediment.riserShade.toFixed(3)} * bedRise + ${sediment.lipLight.toFixed(3)} * smoothstep(0.86, 0.99, bedF);
// Silt: faint current ripples along the slope and a fine per-pixel grain.
float siltRipple = sin(vSilt.x * 2.1 + 2.6 * sin(vSilt.y * 0.55 + vSilt.x * 0.17));
float siltGrain = fract(sin(dot(floor(vSilt * 7.0), vec2(12.9898, 78.233))) * 43758.5453);
diffuseColor.rgb *= 1.0 + 0.05 * siltRipple + 0.1 * (siltGrain - 0.5);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + vSedimentRoughness, 0.0, 1.0);',
      );
  };
  m.customProgramCacheKey = () => `${cacheKey}-sediment-beds`;
}

/**
 * A solution notch beneath a low limestone roof. The rear returns into the
 * rising terrain instead of forming a tall exposed crest. Shelf projection
 * and pendant lengths retain the original gallery footprint.
 */
const PROFILE: [number, number][] = [
  [0.1, -0.05],
  [0.3, -0.02],
  [0.48, 0],
  [0.5, -0.12],
  [0.51, -0.5],
  [0.535, -0.85],
  [0.57, -1.0],
  [0.63, -0.98],
  [0.66, -0.5],
  [0.7, -0.04],
  [0.7, 0.45],
  [0.7, 0.9],
  [0.3, 1.3],
  [-0.12, 1.75],
];

/** Underside of the shelf: (projection fraction of the lip, height fraction of H). */
const UNDERSIDE: [number, number][] = [
  [0.12, 0.5],
  [0.5, 0.51],
  [0.85, 0.535],
  [1, 0.57],
];

function undersideY(f: number): number {
  for (let i = 1; i < UNDERSIDE.length; i++) {
    const [f0, y0] = UNDERSIDE[i - 1]!;
    const [f1, y1] = UNDERSIDE[i]!;
    if (f <= f1) return y0 + (y1 - y0) * Math.max(0, (f - f0) / (f1 - f0));
  }
  return UNDERSIDE[UNDERSIDE.length - 1]![1];
}

/**
 * One pendant standing on y = 0 (the shelf end, wide) up to a thin tip at y = h.
 * Unlike a smooth cone: a concave taper with a needle tip, drip rings that
 * swell and pinch the radius, uneven flutes, and a slight lateral bend that
 * stays inside the foot's footprint. Indexed and smooth-shaded.
 */
function pendant(o: {
  h: number;
  r0: number;
  seed: number;
  /** Body thickness multiplier; the foot keeps the original footprint. */
  girth?: number;
  segs: number;
  rings: number;
}): THREE.BufferGeometry {
  const rnd = mulberry32(o.seed ^ 0x5a17);
  const g = new THREE.CylinderGeometry(
    o.r0 * 0.07,
    o.r0,
    o.h,
    Math.max(6, Math.round(o.segs)),
    Math.max(6, Math.round(o.rings)),
  );
  g.translate(0, o.h / 2, 0);
  const p = g.getAttribute('position');
  const concave = 1.05 + rnd() * 0.9;
  const bendDir = rnd() * 6.28;
  const bend = Math.min(o.r0 * 1.3, o.h * 0.1) * (0.4 + rnd() * 0.8);
  const ringFreq = 5 + rnd() * 6;
  const ringPhase = rnd() * 6.28;
  const flutes = 7 + Math.floor(rnd() * 6);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const t = y / o.h;
    const ang = Math.atan2(z, x);
    const n = fbm3(Math.cos(ang) * 1.6 + 3, t * 5, Math.sin(ang) * 1.6 + 3, o.seed, 3);
    // Concave taper (thick throat, needle tip) with a flared foot into the shelf.
    let f = Math.pow(1 - t * 0.94, concave);
    f *= 1 + 0.7 * (1 - smooth(0, 0.18, t));
    // Drip rings: radius swells and pinches along the length, more toward the tip.
    f *= 1 + 0.13 * Math.sin(t * ringFreq * 6.28 + ringPhase + n * 3) * (0.4 + 0.6 * t);
    f *= 1 + (n - 0.5) * 0.85;
    f *= 1 + 0.16 * Math.sin(ang * flutes + n * 7 + t * 3);
    // The foot keeps the original gallery's footprint: it grows out of the shelf.
    const n0 = fbm3(
      Math.cos(ang) * 1.4 + 3,
      y * (0.5 / Math.max(1, o.h / 12)) * 4,
      Math.sin(ang) * 1.4 + 3,
      o.seed,
      3,
    );
    const foot = (1 + (n0 - 0.5) * 0.6) * (1 + 0.16 * Math.sin(ang * 11 + n0 * 6)) * 1.7;
    f = Math.min(f * (o.girth ?? 1), foot * 0.94);
    f = foot + (f - foot) * smooth(0, 0.12, t);
    const bx = Math.cos(bendDir) * bend * t * t;
    const bz = Math.sin(bendDir) * bend * t * t;
    // The cylinder's own taper is part of its radius; divide it out, then apply ours.
    const base = 1 - (1 - 0.07) * t;
    p.setXYZ(i, (x / base) * f + bx, y, (z / base) * f + bz);
  }
  g.computeVertexNormals();
  return g;
}

/** Conservative columns of the rendered rock, including its cut roof and bent pendants. */
const rockColliders = (mesh: THREE.BufferGeometry): THREE.Box3[] =>
  sliced(() => rockColliderSteps(mesh), copyBoxes);

function* rockColliderSteps(mesh: THREE.BufferGeometry): Steps<THREE.Box3[]> {
  const positions = mesh.getAttribute('position');
  const index = mesh.index;
  const cells = new Map<string, THREE.Box3>();
  const cellM = 1;
  for (let i = 0; i < (index?.count ?? positions.count); i += 3) {
    if (i % 300 === 0) yield;
    const triangle = [0, 1, 2].map((j) =>
      new THREE.Vector3().fromBufferAttribute(positions, index ? index.getX(i + j) : i + j),
    );
    const bounds = new THREE.Box3().setFromPoints(triangle);
    for (let x = Math.floor(bounds.min.x / cellM); x <= Math.floor(bounds.max.x / cellM); x++) {
      for (let z = Math.floor(bounds.min.z / cellM); z <= Math.floor(bounds.max.z / cellM); z++) {
        let polygon = triangle;
        // Clip before taking heights: neighbouring high roof faces must not fill a lowered gap.
        for (const [axis, edge, sign] of [
          ['x', x * cellM, 1],
          ['x', (x + 1) * cellM, -1],
          ['z', z * cellM, 1],
          ['z', (z + 1) * cellM, -1],
        ] as const) {
          const clipped: THREE.Vector3[] = [];
          for (let j = 0; j < polygon.length; j++) {
            const a = polygon[j],
              b = polygon[(j + 1) % polygon.length];
            const da = sign * (a[axis] - edge),
              db = sign * (b[axis] - edge);
            if (da >= 0) clipped.push(a);
            if (da >= 0 !== db >= 0) clipped.push(a.clone().lerp(b, da / (da - db)));
          }
          polygon = clipped;
        }
        if (!polygon.length) continue;
        const key = `${x},${z}`;
        const box = cells.get(key) ?? new THREE.Box3();
        for (const point of polygon) box.expandByPoint(point);
        cells.set(key, box);
      }
    }
  }
  // Neighbours of nearly the same height make one longer box, or a whole wall is thousands of them.
  const out: THREE.Box3[] = [];
  const open = new Map<number, { z: number; box: THREE.Box3 }>();
  const columns = [...cells].map(([key, box]) => ({ at: key.split(',').map(Number), box }));
  columns.sort((a, b) => a.at[0]! - b.at[0]! || a.at[1]! - b.at[1]!);
  for (const { at, box } of columns) {
    const [x, z] = at as [number, number];
    const run = open.get(x);
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;
    if (run?.z === z - 1 && near(run.box.min.y, box.min.y) && near(run.box.max.y, box.max.y)) {
      run.box.union(box);
      run.z = z;
    } else {
      out.push(box);
      open.set(x, { z, box });
    }
  }
  return out;
}

const FULL_LIGHT = new THREE.Vector2(1e4, 2e4);

export function buildStalactiteCluster(input: GeoBuildInput): BuiltProp {
  const { dims, seed, tier } = input;
  const hood = propManifest(input.def.id)?.grotto === 'hood';
  const gnd = input.groundHeight() ?? ((): number => 0);
  const d = geoDetail(tier);
  const [W, D, H] = dims;
  const rnd = mulberry32(seed);
  const vr = mulberry32(seed ^ 0x7e11);
  // A continuous, thicker lip frames the east mouth; retain the west alcove's scallops.
  const mouthProfile = hood
    ? PROFILE.map(([y, z]): [number, number] =>
        y === 0.63 ? [0.65, -1.02] : y === 0.66 ? [0.69, -0.5] : [y, z],
      )
    : PROFILE;
  const rawProfile = mouthProfile.map(([y, z]): [number, number] => [y * H, z * D]);
  const joinY = PROFILE[0]![0] * H;
  const footZ = rawProfile[0]![1];
  const profile: [number, number][] = [[joinY - 0.09 * H, footZ + 0.025 * D], ...rawProfile];
  const scale = Math.max(0.6, H / 30);

  // Plan: the alcove is a curved bay, ends swinging toward the viewer.
  const plan = (x: number): number => {
    const u = x / (W / 2);
    return D * (-0.5 * u * u + 0.08 * Math.sin(u * 2.4 + 0.7));
  };
  const footAt = (x: number): number => {
    const { edge } = wallEnvelope(x, W, EDGE_START);
    return footZ * (1 - edge * 0.55) + plan(x);
  };
  const scaleAt = (x: number): number => {
    const { edge, skyline } = wallEnvelope(x, W, EDGE_START);
    return pinchScale(edge) * skyline;
  };
  const sinkAt = (x: number): number => endSink(x, W, H);
  const liftAt = (x: number): number => gnd(x, footAt(x));

  /** How far the shelf projects at x (1 = the profile's lip): scalloped, in places hardly at all. */
  const shelf = (x: number): number => {
    const scallop = smooth(0.32, 0.62, fbm3(x * 0.075 + 4, 1, seed + 61, seed + 8, 3));
    // The shelf draws back into the wall toward both ends instead of cantilevering over the slope.
    const ends = 1 - 0.85 * smooth(0.7, 1, endRatio(x, W));
    // Never by much: a deep scallop reads as a row of giant tongues, not as a ledge.
    return (hood ? 0.88 + 0.3 * scallop : 0.86 + 0.24 * scallop) * ends;
  };

  // Opening light multiplies the banded vertex glow, preserving the strata and
  // underside shading without a new light or transparent fog plane.
  const surfaceMaterial: typeof geoMaterial = (kind, detail, opts) => {
    const m = geoMaterial(kind, detail, { ...opts, side: THREE.DoubleSide });
    if (opts?.side !== THREE.DoubleSide) m.shadowSide = THREE.BackSide;
    // Without a hood nothing is far enough in to lose the light.
    openingLight(m, hood ? new THREE.Vector2(-D * 0.95, -D * 0.12) : FULL_LIGHT);
    return m;
  };

  const ledgeBed = (x: number, y: number): { bedI: number; bedF: number } => {
    const bedY = y / (2.1 * scale) + 0.9 * fbm3(x * 0.04, 3, seed + 9, seed + 4, 2) + x * 0.045;
    const bedI = Math.floor(bedY);
    return { bedI, bedF: bedY - bedI };
  };

  const disp = (x: number, y: number, z: number): number => {
    const env = smooth(joinY, joinY + 0.15 * H, y);
    const rill = 1 - Math.abs(2 * fbm3(x * 0.4, y * 0.09, seed + 2, seed, 3) - 1);
    const bulge = (fbm3(x * 0.2, y * 0.08, seed, seed + 2, 4) - 0.5) * 2 * 1.8;
    const flute = (Math.pow(rill, 2.5) - 0.25) * -0.9;
    // The shelf window: scale the projection of everything between the underside and the top.
    const win = smooth(0.46 * H, 0.5 * H, y) * (1 - smooth(0.66 * H, 0.7 * H, y));
    // Stratified ledges: each bed projects a lip that returns into a recess, with uneven bed
    // thickness, so the face reads as stacked limestone in silhouette. Off across the shelf window.
    const { bedI, bedF } = ledgeBed(x, y);
    const bedAmp = (0.35 + 0.65 * fbm3(bedI * 2.7, 5, seed + 17, seed + 6, 2)) * 1.15 * scale;
    const lipOut = 1 - smooth(0, 0.32, bedF);
    const ledges = -bedAmp * lipOut * (1 - win) * env;
    // Shallow solution notches: a few recessed bands at fixed fractions of the face, partial in x.
    let notch = 0;
    for (const [fy, hw, depth, fx] of [
      [0.82, 0.035, 1.1, 0.05],
      [0.97, 0.03, 0.9, 0.11],
      [1.2, 0.04, 1.2, 0.17],
      [0.3, 0.04, 0.8, 0.23],
    ] as const) {
      const m = smooth(0.38, 0.62, fbm3(x * 0.07 + fx * 40, 2, seed + 71, seed + 3, 3));
      notch += depth * scale * m * Math.exp(-(((y - fy * H) / (hw * H)) ** 2));
    }
    return (bulge + flute) * env + z * (shelf(x) - 1) * win + ledges + notch * (1 - win) * env;
  };

  // Broken roof edge: the lip is chipped back by solution pockets, so its silhouette is never
  // one rolled tube. Only the wall surface and its colliders see it; pendants hang from `disp`.
  const wallDisp = (x: number, y: number, z: number): number => {
    const win = smooth(0.46 * H, 0.5 * H, y) * (1 - smooth(0.66 * H, 0.7 * H, y));
    const lipZone = smooth(0.5, 0.95, -z / D) * win;
    const chip = (fbm3(x * 0.3, y * 0.5, seed + 83, seed + 12, 3) - 0.34) * 2.4;
    // The roof nose juts continuously past the recessed underside by an uneven reach, so a dark
    // undercut shows beneath a thin edge. The underside itself stays put for the pendants.
    const jut = hood
      ? 0.07 * D * noseAt(x) * smooth(0.6 * H, 0.66 * H, y) * smooth(0.5, 0.9, -z / D)
      : 0;
    // Hood: vertical ribs scallop the lip so its edge is a ragged fringe, not one smooth hem.
    const rib = hood
      ? lipZone * smooth(0.45, 0.8, fbm3(x * 0.55 + 51, 2, seed + 37, seed + 9, 3)) * 0.12 * D
      : 0;
    return disp(x, y, z) - lipZone * Math.max(0, chip) * 1.6 * scale - jut - rib;
  };

  /**
   * Narrow fissures running across the roof: 0..1 per x, peaked on thin ridged lines at uneven
   * spacing. They cut the roof top down and darken the face and underside beneath them.
   */
  const crackAt = (x: number): number => {
    const ridge = 1 - Math.abs(2 * fbm3(x * 0.11 + 21, 6, seed + 41, seed + 19, 3) - 1);
    return smooth(0.8, 0.92, ridge);
  };
  /** Continuous nose reach 0..1 per x: the edge overhangs far in places and hardly at all in others. */
  const noseAt = (x: number): number =>
    smooth(0.2, 0.8, fbm3(x * 0.16 + 33, 8, seed + 53, seed + 23, 3)) *
    (1 - smooth(0.6, 1, endRatio(x, W)));
  /** Two or three breaks in the thin roof: 0..1 per x, the first being the widest. */
  const gapCentres = [-0.12, 0.175, -0.4].map((u) => u * W);
  const gapAt = (x: number): number => {
    let g = 0;
    gapCentres.forEach((c, i) => {
      const w = (i === 0 ? 0.075 : 0.04) * W;
      g = Math.max(g, 1 - smooth(0.45 * w, w, Math.abs(x - c)));
    });
    return hood ? g * (1 - smooth(0.6, 1, endRatio(x, W))) : 0;
  };
  const roofZone = (y: number, z: number, x: number): number =>
    smooth(0.56 * H, 0.64 * H, y) *
    smooth(0.25, 0.8, -z / D) *
    (1 - smooth(0.6, 1, endRatio(x, W)));
  /** Roof top: a low, smoothly varying crown cut by fissures; the lip stays a thin edge. */
  const roofRise = (x: number, y: number, z: number): number => {
    if (!hood) return 0;
    const top = smooth(0.58 * H, 0.64 * H, y);
    const crown = 0.1 * H * fbm3(x * 0.05 + 9, 4, seed + 97, seed + 14, 3);
    return roofZone(y, z, x) * top * (crown - H * 0.15 * crackAt(x) - H * 0.3 * gapAt(x));
  };

  // --- the wall
  // Beds of uneven strength: two to five metres of limestone over the mouth, broken in steps.
  const roof = {
    from: 0.47 * H,
    to: 0.568 * H,
    thick: (x: number, z: number): number => {
      const bed = Math.floor(x / 3.1 + 1.4 * fbm3(x * 0.2, z * 0.2, 2, seed + 67, 2));
      const block = fbm3(bed * 2.3, 4, seed + 73, seed + 21, 2);
      return scale * (2.4 + 3.6 * block + 1.8 * (fbm3(x * 0.35, z * 0.35, 9, seed + 79, 3) - 0.5));
    },
  };
  const wall = extrudeProfile(
    profile,
    W,
    Math.min(200, Math.round(W * 3 * d.meshDensity)),
    Math.min(140, Math.round(H * 3 * d.meshDensity)),
    wallDisp,
    H,
    (x) => liftAt(x),
    EDGE_START,
    { plan, sink: sinkAt, ground: gnd, uvTile: [6, 6], rise: roofRise, roof },
  );
  paint(wall, (x, yAbs, z, ny, out) => {
    const y = yAbs - liftAt(x);
    const n = fbm3(x * 0.25, y * 0.22, z * 0.25, seed ^ 0x21, 4);
    out.copy(WALL).lerp(WALL_DARK, smooth(0.5, 0.9, n) * 0.6);
    out.multiplyScalar(0.8 + 0.5 * n);
    if (ny > 0.6) {
      // Shelf tops and ledges: silted, mottled grey-tan with darker pockets, never a flat pale slab.
      const m = fbm3(x * 0.09, z * 0.09, 5, seed ^ 0x3c, 4);
      out.multiplyScalar(0.86).lerp(BED_WARM, smooth(0.35, 0.7, m) * 0.4);
      out.multiplyScalar(0.8 + 0.45 * smooth(0.25, 0.75, m));
    }
    out.lerp(AMBER, smooth(0.6, 0.9, fbm3(x * 0.5, y * 0.5, z * 0.5, seed ^ 0x5, 3)) * 0.35);
    // Horizontal solution notches and a darker, stained shelf underside.
    out.multiplyScalar(1 - 0.18 * smooth(0.7, 1, Math.sin(y * 0.9 + n * 4)));
    if (y > H * 0.48 && y < H * 0.64 && ny < -0.3) out.multiplyScalar(0.78);
    // Strata: uneven warm and grey beds with a dark joint between, so the face is not one flat tone.
    const bed =
      y / (2.6 * scale) + 1.3 * fbm3(x * 0.05, 1, z * 0.05, seed ^ 0x77, 2) - x * 0.035 + z * 0.02;
    const bh = fbm3(Math.floor(bed) * 3.1, 7, 1, seed ^ 0x13, 2);
    out.lerp(BED_WARM, smooth(0.45, 0.75, bh) * 0.45).lerp(BED_COOL, smooth(0.45, 0.2, bh) * 0.4);
    out.multiplyScalar(0.72 + 0.28 * smooth(0, 0.12, bed - Math.floor(bed)));
    out.lerp(DRAPE, (1 - smooth(joinY, joinY + 0.12 * H, y)) * 0.4);
    // Documentary-still contrast: ochre beds high on the face, grey-brown lower down, dark
    // joints and a shadowed foot and underside, so the wall reads as stacked limestone.
    const hf = clamp(y / (0.62 * H));
    out.lerp(OCHRE, 0.34 * smooth(0.25, 0.9, hf) * (0.5 + bh));
    out.lerp(GREY_BROWN, 0.3 * (1 - smooth(0.05, 0.75, hf)));
    out.lerp(DEEP_TEAL, 0.1 * (1 - smooth(0.1, 0.8, hf)));
    out.multiplyScalar(0.62 + 0.5 * smooth(0, 0.14, bed - Math.floor(bed)));
    out.multiplyScalar(0.78 + 0.22 * smooth(0, 0.22, hf));
    if (ny < -0.35) out.multiplyScalar(0.82);
    // Wall read: cream-ochre near the lip grading to cool blue-grey below the halocline, with
    // each ledge lip catching light and the recess under it falling into shadow. Floors keep
    // the tone readable (never below ~0.55 of the base).
    const { bedI, bedF } = ledgeBed(x, y);
    const face = 1 - smooth(0.2, 0.55, ny < 0 ? -ny : ny); // steep faces only
    const depthF = 1 - smooth(0.12, 0.62, hf);
    out.lerp(BLUE_GREY, 0.3 * depthF * (0.4 + 0.6 * face));
    out.lerp(CREAM_OCHRE, 0.3 * smooth(0.45, 0.95, hf) * face);
    const bedTone = 0.72 + 0.5 * fbm3(bedI * 3.3, 9, seed + 29, seed + 7, 2);
    const lipLight = 1 + 0.3 * (1 - smooth(0, 0.22, bedF));
    const recess = 1 - 0.45 * smooth(0.3, 0.55, bedF) * (1 - smooth(0.7, 1, bedF));
    out.multiplyScalar(bedTone * lipLight * recess);
    // End walls and cavity: stained streaks run down the ends, warm limestone near the lip
    // grades to cool shadow deep in the bay, so the sides are not one flat slate.
    const endF = smooth(0.35, 0.95, endRatio(x, W));
    const stain = fbm3(x * 0.9, y * 0.07, z * 0.9, seed ^ 0x6d, 3);
    out.lerp(CREAM_OCHRE, 0.3 * endF);
    out.lerp(OCHRE, 0.5 * endF * smooth(0.35, 0.65, stain) * (0.5 + 0.5 * hf));
    out.lerp(WALL_DARK, 0.45 * endF * smooth(0.5, 0.3, stain));
    const bay = smooth(-0.9 * D, -0.05 * D, z);
    out.lerp(CREAM_OCHRE, 0.18 * (1 - bay) * smooth(0.3, 0.8, hf));
    out.multiplyScalar(0.88 + 0.22 * (1 - bay) + 0.12 * endF * (stain - 0.5));
    // The roof lip is mottled with silt pockets and grey-brown stain, not one clean cream roll.
    const lipM = smooth(0.7, 0.95, -z / D) * smooth(0.4 * H, 0.5 * H, y);
    const pit = fbm3(x * 0.7, y * 0.9, z * 0.7, seed ^ 0x3a, 3);
    out.lerp(GREY_BROWN, 0.6 * lipM * smooth(0.45, 0.62, pit));
    out.multiplyScalar(1 - 0.2 * lipM * smooth(0.3, 0.45, pit));
    // Hood: a darker, cracked, uneven-toned roof. Tone steps with the plateau, fissures run dark,
    // and the underside is shadowed and mottled in the same way (floors keep it readable).
    if (hood) {
      const roof = smooth(0.46 * H, 0.56 * H, y) * (1 - 0.6 * smooth(0.45, 0.8, endRatio(x, W)));
      const plateau = 0.95;
      const mottle = 0.62 + 0.6 * fbm3(x * 0.35, y * 0.3, z * 0.35, seed ^ 0x2f, 4);
      const under = ny < -0.3 ? 0.7 : 1;
      const crackTone =
        1 - 0.88 * crackAt(x + 0.4 * Math.sin(y * 0.5)) * smooth(0.5 * H, 0.6 * H, y);
      out.multiplyScalar(1 - roof * (1 - 0.5 * plateau * mottle * under * crackTone));
      out.lerp(GREY_BROWN, 0.45 * roof * smooth(0.35, 0.65, pit));
      // The roof top and lip stay in the wall's strata tone, not a paler separate slab.
      out.lerp(STRATA, 0.6 * roof * smooth(0.1, 0.5, ny));
      // Underside and cavity fall into cool shadow, darkest deep in the bay.
      const shade =
        smooth(0.2, -0.4, ny) * smooth(0.4 * H, 0.52 * H, y) * (1 - smooth(0.62 * H, 0.7 * H, y));
      // The lip's outer face catches the light that the underside never gets.
      out.multiplyScalar(
        1 +
          0.22 *
            smooth(0.5 * H, 0.64 * H, y) *
            smooth(0.7, 0.95, -z / D) *
            (1 - smooth(0.2, 0.6, Math.abs(ny))),
      );
      if (ny < -0.2 && y > 0.4 * H && y < 0.7 * H) out.multiplyScalar(0.55);
      out.lerp(
        CAVE_DARK,
        0.75 *
          Math.max(
            shade,
            (1 - bay) * (1 - smooth(0.5 * H, 0.64 * H, y)) * smooth(0.4, -0.2, ny) * 0.8,
          ),
      );
    }
  });
  wall.computeBoundingBox();
  const full = new THREE.Group();
  full.name = 'stalactite-cluster';
  const wallMesh = new THREE.Mesh(
    wall,
    surfaceMaterial('rock', d, { roughness: 0.9, side: THREE.DoubleSide }),
  );
  wallMesh.name = 'grotto-overhang';
  // Same squiggle-contour problem as the apron: the wall is painted in vertex colour, so no map.
  const wallMat = wallMesh.material as THREE.MeshStandardMaterial;
  wallMat.map = null;
  wallMat.bumpMap = null;
  wallMat.color.multiplyScalar(hood ? 0.62 : 0.8);
  rockSurface(wallMat, {
    depth: d.bump ? 0.16 : 0,
    beds: 0.7,
    pits: 0.8,
    cracks: 0.5,
    drip: 0,
    silt: 0.7,
  });
  full.add(wallMesh);

  // --- fallen blocks and sediment blending the foot into the seabed
  const talus: TalusShape = {
    gnd,
    foot: footAt,
    reach: (x) => {
      const lobes = 0.5 + 1.0 * fbm3(x * 0.09, 2, seed + 31, seed + 5, 4);
      return 0.5 * D * lobes * (1 - smooth(0.5, 1, endRatio(x, W)));
    },
    top: (x) => Math.max(0.3, joinY * scaleAt(x) - sinkAt(x)),
    seed,
    terraces: input.cfg.blueHoleApron,
  };
  const sediment = input.cfg.blueHoleApron;
  const baseColumns = Math.min(160, Math.round(W * 1.2 * d.meshDensity));
  const baseRows = Math.round(Math.max(12, (0.5 * D * 1.5) / 0.8) * d.meshDensity);
  // More samples across each riser remove long triangular wedges. Low keeps its
  // original grid and budget; filtered surface normals soften its coarse folds.
  const apronRows = d.rubble ? Math.round(baseRows * sediment.rowDensity) : baseRows;
  const apronColumns = d.rubble ? Math.round(baseColumns * sediment.columnDensity) : baseColumns;
  const bedTone = (level: number): number => {
    const bi = Math.floor(level);
    return 0.5 + 0.5 * Math.sin(bi * 12.9898 + 2.3) * Math.cos(bi * 5.17);
  };
  const apron = buildTalusMesh(
    talus,
    W,
    apronColumns,
    apronRows,
    5,
    (x, y, z, u, out) => {
      const n = fbm3(x * 0.2, z * 0.2, y * 0.1, seed ^ 0x52, 4);
      out
        .copy(WALL)
        .lerp(WALL_DARK, 0.3)
        .lerp(DRAPE, smooth(0.05, 0.9, u) * 0.45);
      // Sediment tone drifts between warm sand, grey silt and darker fallen debris; no flat cream.
      const t = fbm3(x * 0.07, z * 0.07, 3, seed ^ 0x91, 3);
      out.lerp(BED_WARM, smooth(0.5, 0.8, t) * 0.55).lerp(BED_COOL, smooth(0.5, 0.2, t) * 0.3);
      out.multiplyScalar(0.6 + 0.95 * n);
      // Streaks of fallen debris running down the slope, and a shadowed contact with the wall.
      const streak = fbm3(x * 0.45, z * 0.09, 6, seed ^ 0x63, 3);
      out.multiplyScalar(0.78 + 0.45 * smooth(0.3, 0.7, streak));
      out.lerp(OCHRE, 0.1 * smooth(0.45, 0.8, t));
      // Away from the wall the apron sinks toward the cool blue-green of the deep water.
      out.lerp(DEEP_TEAL, (0.3 + 0.35 * smooth(0.2, 0.9, u)) * (0.7 + 0.5 * (1 - t)));
      out.multiplyScalar(0.5 + 0.5 * smooth(0, 0.4, u));
      if (hood) out.lerp(CAVE_DARK, 0.4 + 0.2 * (1 - u)).multiplyScalar(0.85);
      // Broad, light sediment beds follow actual apron terraces. Thin painted
      // joints drew contour lines even when the shared rock map was disabled.
      out.multiplyScalar(1.03 + 0.3 * bedTone(talusBedLevel(talus, x, y)));
      // Concave riser feet trap silt; shade their soft contact, rather than drawing
      // a contour stripe across every tread. Feather away from the buried joins.
      const e = sediment.normalSampleM;
      const curvature =
        talusSurface(talus, x, z - e) +
        talusSurface(talus, x, z + e) -
        2 * talusSurface(talus, x, z);
      const contact =
        smooth(0.02, 0.45, curvature) * smooth(0.08, 0.2, u) * (1 - smooth(0.75, 0.95, u));
      out.multiplyScalar(1 - sediment.contactShade * contact);
      const hollow = fbm3(x * 0.05, z * 0.05, 9, seed ^ 0x2b, 3);
      out.multiplyScalar(1 - 0.3 * smooth(0.55, 0.3, hollow));
      out.lerp(TIP, 0.22 * smooth(0.6, 0.78, hollow));
    },
    sediment.normalSampleM,
  );
  apron.computeBoundingBox();
  // The shared rock detail map draws grey squiggle contours across the whole shelf; the apron's
  // banding is baked in vertex colour instead, so drop the map (albedo scale is kept).
  const apronMaterial = surfaceMaterial('rock', d, { roughness: 0.92 });
  apronMaterial.map = null;
  apronMaterial.bumpMap = null;
  apronMaterial.flatShading = false;
  apronMaterial.color.multiplyScalar(0.58);
  // Interpolated bed roughness keeps broad sediment shelves from sharing one
  // plastic sheen; retain the inherited scattered/opening-light shader.
  const positions = apron.getAttribute('position');
  const roughness = new Float32Array(positions.count);
  const bedLevel = new Float32Array(positions.count);
  for (let i = 0; i < positions.count; i++) {
    bedLevel[i] = talusBedLevel(talus, positions.getX(i), positions.getY(i));
    roughness[i] = (bedTone(bedLevel[i]!) - 0.5) * sediment.roughnessVariation;
  }
  apron.setAttribute('sedimentRoughness', new THREE.BufferAttribute(roughness, 1));
  apron.setAttribute('bedLevel', new THREE.BufferAttribute(bedLevel, 1));
  sedimentBeds(apronMaterial, sediment);
  const apronMesh = new THREE.Mesh(apron, apronMaterial);
  apronMesh.name = 'grotto-sediment-apron';
  full.add(apronMesh);
  if (d.rubble) {
    const spots = placeRocks(talus, W, Math.round(120 * d.growth), seed, {
      size: 0.7 * scale,
      blocks: 0.04,
      span: 0.44,
    });
    const g = lump(d.sphereDetail, seed + 9, 0.36, 2.2);
    paint(g, (_x, y, _z, _n, out) => out.setScalar(0.5 + 0.5 * smooth(-1, 0.5, y)));
    projectUVs(g, 1.2);
    const bm = geoMaterial('rock', d, { roughness: 0.94 });
    bm.flatShading = true;
    rockSurface(bm, {
      depth: d.bump ? 0.08 : 0,
      beds: 0.3,
      pits: 0.6,
      cracks: 0.3,
      drip: 0,
      silt: 0.7,
    });
    const rocks = new THREE.InstancedMesh(g, bm, Math.max(1, spots.length));
    const m = new THREE.Matrix4();
    const rockVariation = new THREE.Matrix4();
    const c = new THREE.Color();
    const apronHeight = talusMeshSampler(apron, apronColumns, apronRows);
    const vertices = g.getAttribute('position');
    const point = new THREE.Vector3();
    spots.forEach((spot, i) => {
      rockMatrix(spot, rnd() * 6.28, 0.55 + rnd() * 0.3, m);
      // One lump shape serves every block, so vary the outline: elongated or squat, and a wide
      // spread of size (most are cobbles, a few are boulders).
      // Hashed from the spot, not drawn from `rnd`, so the rest of the gallery's stream is unchanged.
      const h1 = Math.abs(Math.sin(i * 12.9898 + seed) * 43758.5453) % 1;
      const h2 = Math.abs(Math.sin(i * 78.233 + seed) * 24634.6345) % 1;
      const stretch = 0.7 + 0.7 * h1;
      const size = 0.6 + 0.9 * h1 * h2;
      m.multiply(rockVariation.makeScale(stretch * size, size, size / stretch));
      // The analytic tread can stand above its interpolated triangles. Lower
      // only detached blocks until their actual geometry touches the apron.
      let gap = Infinity;
      for (let j = 0; j < vertices.count; j++) {
        point.fromBufferAttribute(vertices, j).applyMatrix4(m);
        const height = apronHeight(point.x, point.z);
        if (height !== undefined) gap = Math.min(gap, point.y - height);
      }
      if (Number.isFinite(gap) && gap > 0) m.elements[13] -= gap;
      c.copy(WALL)
        .lerp(DRAPE, rnd() * 0.3 + 0.3 * spot.u)
        .multiplyScalar(0.8 + rnd() * 0.3 - 0.15 * h2);
      rocks.setMatrixAt(i, m);
      rocks.setColorAt(i, c);
    });
    rocks.count = spots.length;
    rocks.frustumCulled = false;
    rocks.name = 'fallen-blocks';
    if (spots.length) full.add(rocks);
  }

  // --- stalactites: clusters of fluted pendants hung from the underside of the shelf
  const colliders = wallColliders(profile, W, D, H, 12, gnd, {
    disp: wallDisp,
    edgeStart: EDGE_START,
    plan,
    liftAt,
    sinkAt,
  });
  const wallBoxCount = colliders.length;
  colliders.push(...talusColliders(talus, W));
  const pendantSpecs: Array<{
    shape: Parameters<typeof pendant>[0];
    at: { x: number; y: number; z: number; rx: number; ry: number; rz: number };
  }> = [];
  let galleryGeometry: THREE.BufferGeometry | undefined;
  const longest: { x: number; z: number; y: number; len: number; r: number }[] = [];
  const clusters = Math.max(4, Math.round((hood ? 10 : 8) * Math.sqrt(d.growth)));
  /** Hang one pendant at plan fraction f (0 = rear, 1 = lip) from the underside at x. */
  const hang = (o: {
    x: number;
    f: number;
    len?: number;
    main: boolean;
    id: number;
    stub: boolean;
  }): void => {
    const { x, main } = o;
    const f = Math.min(0.97, Math.max(0.15, o.f));
    // Where the underside really is at this x: the profile's own point, displaced like the mesh.
    const z0 = -f * D;
    const sc = shelf(x);
    if (sc * f < 0.12) return; // no shelf here: nothing to hang from
    const yBase = undersideY(f) * H;
    const { edge } = wallEnvelope(x, W, EDGE_START);
    const z = hood
      ? (z0 + disp(x, yBase, z0) * (1 - edge * 0.6)) * (1 - edge * 0.55) + plan(x)
      : z0 + disp(x, yBase, z0) + plan(x);
    const yTop = yBase * scaleAt(x) + liftAt(x) + 0.5 - (hood ? sinkAt(x) : 0);
    const generatedLength =
      (1.4 + rnd() * rnd() * 0.36 * H) *
      (main ? 1.35 : 0.55 + rnd() * 0.5) *
      (0.6 + 0.4 * scaleAt(x));
    // Hood: authored feature pendants carry their own length; the rest are short stubs.
    const clump = smooth(0.35, 0.65, fbm3(x * 0.09 + 12, 3, seed + 47, seed + 15, 3));
    const wanted = o.len ?? H * (0.03 + 0.1 * clump * (0.3 + 0.7 * rnd()));
    const len = hood ? Math.min(wanted, yTop - gnd(x, z) - 0.7) : generatedLength;
    if (hood && (len < 0.5 || (o.stub && gapAt(x) > 0.02))) return;
    // Variation draws use their own stream, so the placement of the original gallery is unchanged.
    const lean = main ? 0 : 0.05 + vr() * 0.14;
    const leanDir = vr() * 6.28;
    const r = len * 0.12 + 0.22;
    // Feature pendants are slender cones; stubs and the original gallery vary in girth.
    const girth =
      o.stub || !hood ? (1 + vr() * 1.4) * (hood ? 1 + 0.5 * clump : 1) : 0.8 + 0.5 * vr();
    pendantSpecs.push({
      shape: {
        h: len,
        r0: r,
        girth,
        seed: seed + o.id * 3,
        segs: 10 * d.meshDensity + 4,
        rings: 8 + 6 * d.meshDensity,
      },
      at: {
        x,
        y: yTop,
        z,
        rx: Math.PI + lean * Math.cos(leanDir),
        ry: rnd() * 6.28,
        rz: (rnd() - 0.5) * 0.1 + lean * Math.sin(leanDir),
      },
    });
    longest.push({ x, z, y: yTop, len, r });
  };
  for (let k = 0; k < clusters; k++) {
    const cx = hood
      ? ((k + 0.25 + rnd() * 0.5) / clusters - 0.5) * W * 0.62
      : (rnd() - 0.5) * W * 0.5;
    // Alternate lip silhouettes and recessed clusters, leaving water between them.
    const cf = hood ? (k % 3 === 0 ? 0.84 : k % 3 === 1 ? 0.57 : 0.32) : 0.25 + rnd() * 0.65;
    const members = (hood ? 1 : 2) + Math.floor(rnd() * (hood ? 3 : 4));
    for (let i = 0; i < members; i++)
      hang({
        x: cx + (rnd() - 0.5) * 3.2,
        f: cf + (rnd() - 0.5) * 0.18,
        main: i === 0,
        id: k * 7 + i,
        stub: true,
      });
  }
  // Hood: the site's authored stalactites, a few clearly long cones of different lengths.
  (propManifest(input.def.id)?.pendants ?? []).forEach(([u, f, len], i) =>
    hang({ x: u * W, f, len: len * H, main: true, id: 100 + i, stub: false }),
  );
  if (pendantSpecs.length) {
    const stal = sliced(
      function* (): Steps<THREE.BufferGeometry> {
        const parts: THREE.BufferGeometry[] = [];
        for (let i = 0; i < pendantSpecs.length; i++) {
          if (i > 0 && i % 2 === 0) yield;
          const spec = pendantSpecs[i]!;
          parts.push(place(pendant(spec.shape), spec.at));
        }
        yield;
        return mergeAll(parts);
      },
      (g) => g.clone(),
    );
    galleryGeometry = stal;
    // Cream at the tips, amber-stained toward the ceiling where each flares into the shelf.
    paint(stal, (x, y, z, ny, out) => {
      const n = fbm3(x * 0.8, y * 0.4, z * 0.8, seed ^ 0x44, 3);
      const t = clamp((y - H * 0.3) / (H * 0.3));
      out
        .copy(TIP)
        .lerp(AMBER, t * 0.7)
        .lerp(WALL_DARK, smooth(0.62, 0.85, t) * 0.35)
        .multiplyScalar(0.8 + 0.4 * n);
      // Hood: pendants take the rock's warm grey, darker toward the tip's shadowed side.
      if (hood) out.lerp(GREY_BROWN, 0.55).multiplyScalar(0.8);
      void ny;
    });
    projectUVs(stal, 2);
    const dripstone = surfaceMaterial('flow', d, { roughness: 0.75 });
    dripstone.map = null;
    dripstone.bumpMap = null;
    rockSurface(dripstone, {
      depth: d.bump ? 0.07 : 0,
      beds: 0,
      pits: 0.35,
      cracks: 0.2,
      drip: 1,
      silt: 0.2,
    });
    const gallery = new THREE.Mesh(stal, dripstone);
    gallery.name = 'stalactite-gallery';
    full.add(gallery);
  }
  longest.sort((a, b) => b.len - a.len);
  for (const s of longest.slice(0, 7)) {
    colliders.push(boxCH(s.x, s.y - s.len * 0.42, s.z, s.r * 0.7, s.len * 0.42, s.r * 0.7));
  }

  const bounds = wall.boundingBox!.clone().union(apron.boundingBox!);
  bounds.min.y = Math.min(bounds.min.y, -0.1 * H);
  // The distant visual proxy keeps its authored shape; only physics follows the rock as drawn.
  const impostor = impostorFromBoxes(colliders, bounds, 0x8f8878);
  colliders.splice(
    0,
    wallBoxCount,
    ...rockColliders(wall),
    ...(galleryGeometry ? rockColliders(galleryGeometry) : []),
  );
  return {
    full,
    impostor,
    bounds,
    colliders,
    collisionSurfaces: [apronMesh],
  };
}

const clamp = (v: number): number => Math.min(1, Math.max(0, v));
