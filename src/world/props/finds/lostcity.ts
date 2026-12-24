/**
 * Lost City's carbonate towers: chalk-white pinnacles that grew the way candle wax drips, melted
 * into one edifice, with shelves (flanges) hollowed beneath where hot water pools upside down.
 *
 *   Poseidon   four main pinnacles in a line, the tallest about 60 m, crowded with side spires
 *   IMAX       the flange tower: mirror pools under its shelves, water spilling up off the lips
 *   Beehive    a metre-high ribbed dome over the hottest outlet
 *   the rest   lesser multi-pinnacled spires (`material_hint: "carbonate"`)
 *
 * `form` in props.json picks one; positions of individual spires and shelves are composed.
 */

import * as THREE from 'three';
import { boxCH, mulberry32, smooth, type BuiltProp } from '../geo/shared.js';
import { shimmerPlume } from '../geo/plume.js';
import { geoDetail } from '../geo/detail.js';
import type { GeoBuildInput } from '../geo/types.js';
import { S, SurfaceBin, mod, trs, tube, v3, type FindContext } from './kit.js';
import { RELIC_GLSL } from './material.js';
import { blob, cone, flange, noise2, sculpt, type Prim } from './sculpt.js';

type Form = 'poseidon' | 'imax' | 'beehive' | 'spire';
type P3 = [number, number, number];

const PI2 = Math.PI * 2;
/** 1 below `lo`, 0 above `hi`. */
const fall = (lo: number, hi: number, v: number): number => 1 - smooth(lo, hi, v);
const FRESH = new THREE.Color(0xd6d3ca);
const OLD = new THREE.Color(0x8b8579);
const SOOT = new THREE.Color(0x45413a);
const SAND = new THREE.Color(0x8b8676);

const CARBONATE = mod(S.carbonate, { color: 0xcfcbc0, relief: 0.05, freq: 3.4, worn: 0.42 });

interface Plan {
  prims: Prim[];
  /** Vent mouths, tallest first. */
  tips: { p: P3; r: number }[];
  /** Mirror pools under shelves: centre, radius. */
  pools: { p: P3; r: number }[];
  solids: THREE.Box3[];
}

export function buildCarbonateTower(input: GeoBuildInput, lone = false): BuiltProp {
  const { dims, seed, tier } = input;
  const g = input.groundHeight() ?? ((): number => 0);
  const H = dims[2];
  const raw = input.def.raw?.form;
  const form: Form = raw === 'imax' || raw === 'beehive' ? raw : lone ? 'spire' : 'poseidon';
  const rnd = mulberry32(seed);
  const plan: Plan = { prims: [], tips: [], pools: [], solids: [] };
  if (form === 'beehive') beehive(plan, H, g);
  else if (form === 'imax') imax(plan, H, g, rnd);
  else if (form === 'poseidon') poseidon(plan, H, g, rnd);
  else spire(plan, H, g, rnd);

  const min: P3 = [Infinity, Infinity, Infinity];
  const max: P3 = [-Infinity, -Infinity, -Infinity];
  for (const p of plan.prims)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, p.c[i]! - p.r - 0.5);
      max[i] = Math.max(max[i]!, p.c[i]! + p.r + 0.5);
    }
  let low = Infinity;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * PI2;
    low = Math.min(low, g(Math.cos(a) * max[0], Math.sin(a) * max[2]));
  }
  min[1] = Math.max(min[1], Math.min(low, g(0, 0)) - H * 0.12 - 1);
  const top = plan.tips[0]!.p[1];
  max[1] = Math.min(max[1], top + 1);

  // Wax runs: relief drawn out vertically, with small terraces where flow paused.
  const u = form === 'beehive' ? 0.045 : form === 'imax' ? 0.22 : Math.min(1, 0.35 + H / 90);
  const amp = u * 0.75;
  const drip = (x: number, y: number, z: number): number => {
    const run = noise2(x / (u * 1.5), y / (u * 9), z / (u * 1.5), seed ^ 0x51);
    const knob = noise2(x / (u * 0.9), y / (u * 1.6), z / (u * 0.9), seed ^ 0x9d);
    const step = noise2(x / (u * 9), y / (u * 2.2), z / (u * 9), seed ^ 0x3b);
    return u * (1.5 * (run - 0.5) + 0.8 * (knob - 0.45) + 1.1 * (step - 0.5));
  };
  const cellBase =
    form === 'beehive' ? 0.022 : form === 'imax' ? 0.13 : H > 45 && !lone ? 0.56 : 0.2 + H / 95;
  const cell = cellBase * (tier === 'low' ? 1.9 : tier === 'medium' ? 1.2 : 1);
  const mesh = (cl: number) =>
    sculpt(plan.prims, {
      min,
      max,
      cell: cl,
      displace: drip,
      amp,
      floor: (x, z) => g(x, z) - (form === 'beehive' ? 0.2 : 1),
    });

  const tint = (x: number, y: number, z: number, c: THREE.Color): void => {
    const h = (y - g(x, z)) / Math.max(1, H);
    const n = noise2(x / (u * 14), y / (u * 22), z / (u * 14), seed ^ 0x77);
    const run = noise2(x / (u * 1.5), y / (u * 9), z / (u * 1.5), seed ^ 0x51);
    // Active stone is white; old stone greys from the foot, and soot-dark runs collect in it.
    const age = fall(0.02, 0.45, h + (n - 0.5) * 0.9);
    c.copy(FRESH).lerp(OLD, 0.75 * age);
    c.lerp(SOOT, 0.55 * fall(0.34, 0.5, run) * (0.35 + 0.65 * age));
    c.lerp(SAND, fall(0, 0.04, h) * 0.7);
  };
  const bin = new SurfaceBin();
  bin.add(
    mesh(cell),
    form === 'beehive'
      ? mod(CARBONATE, { relief: 0.006, freq: 28 })
      : form === 'imax'
        ? mod(CARBONATE, { relief: 0.025, freq: 7 })
        : CARBONATE,
    undefined,
    tint,
  );
  if (form === 'beehive') {
    // It grew on the shoulder of something far bigger: old spires stand close behind it.
    const near: Plan = { prims: [], tips: [], pools: [], solids: [] };
    for (const [x, z, h, r] of [
      [-2.7, -1.5, 3.9, 0.8],
      [-3.7, 1, 5.4, 1.05],
      [-2.1, 2.9, 2.3, 0.6],
      [-1.9, -3.4, 1.7, 0.5],
    ] as const)
      pinnacle(near, g, rnd, x, z, g(x, z) + h, r, 5);
    for (const [x, z] of [
      [-3, -0.4],
      [-2.4, 1.6],
    ] as const)
      near.prims.push(blob([x, g(x, z), z], 1.5, 0.8, 1.4, 0.6));
    shelf(near, -2.2, g(-2.7, -1.5) + 1.3, -1, 0.6);
    shelf(near, -2.9, g(-3.7, 1) + 1.9, 0.7, 0.75);
    const wax = (x: number, y: number, z: number): number =>
      0.16 *
      (1.5 * (noise2(x / 0.2, y / 1.3, z / 0.2, seed) - 0.5) +
        (noise2(x / 1.2, y / 0.3, z / 1.2, seed ^ 5) - 0.5));
    bin.add(
      sculpt(near.prims, {
        min: [-6, g(-3, 0) - 3, -5],
        max: [0, g(-3.7, 1) + 6.5, 4.6],
        cell: tier === 'low' ? 0.2 : 0.095,
        displace: wax,
        amp: 0.12,
        floor: (x, z) => g(x, z) - 0.5,
      }),
      mod(CARBONATE, { relief: 0.02, freq: 8 }),
      undefined,
      (x, y, z, c) => {
        const run = noise2(x / 0.2, y / 1.3, z / 0.2, seed);
        c.copy(OLD).lerp(FRESH, 0.6 * smooth(0.5, 0.75, noise2(x, y * 0.5, z, seed ^ 8)));
        c.lerp(SOOT, 0.7 * fall(0.34, 0.5, run));
      },
    );
    plan.solids.push(...near.solids);
  }
  // Icicles of fresh carbonate under every shelf lip.
  if (tier !== 'low')
    for (const pool of plan.pools)
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * PI2 + rnd() * 0.2;
        const r = pool.r * (1 + rnd() * 0.08);
        const l = pool.r * (0.06 + rnd() ** 2 * 0.24);
        bin.add(
          new THREE.ConeGeometry(l * 0.16, l, 5).rotateX(Math.PI),
          mod(CARBONATE, { relief: 0 }),
          trs(pool.p[0] + Math.cos(a) * r, pool.p[1] - l * 0.3, pool.p[2] + Math.sin(a) * r),
        );
      }
  const body = bin.mesh('carbonate')!;
  const full = new THREE.Group();
  full.name = 'carbonate-tower';
  full.add(body);
  full.userData.ventTop = top;

  if (plan.pools.length) full.add(mirrorPools(plan.pools));
  const d = geoDetail(tier);
  for (const [i, t] of plan.tips.slice(0, lone ? 1 : 3).entries()) {
    const ph = form === 'beehive' ? 1.6 : Math.min(12, H * 0.2 + 2);
    const haze = shimmerPlume(ph, t.r * 0.8, d.carbonatePlumeParticles, seed + 700 + i);
    if (!haze) continue;
    haze.position.set(...t.p);
    full.add(haze);
  }

  const farBin = new SurfaceBin();
  farBin.add(mesh(Math.max(cell * 2.6, 0.06)), mod(CARBONATE, { relief: 0 }), undefined, tint);
  const impostor = farBin.mesh('carbonate-far')!;
  // The camera frames the hive, not the spires behind it.
  const bounds =
    form === 'beehive'
      ? boxCH(0, g(0, 0) + H / 2, 0, 0.8, H / 2, 0.8)
      : body.geometry.boundingBox!.clone();
  return { full, impostor, bounds, colliders: plan.solids };
}

/** One pinnacle, thick-footed, slightly crooked, with side spires budding off it. */
function pinnacle(
  o: Plan,
  g: (x: number, z: number) => number,
  rnd: () => number,
  x: number,
  z: number,
  top: number,
  r0: number,
  buds: number,
): void {
  const y0 = g(x, z) - r0 * 0.7;
  const h = top - y0;
  const lean = (): number => (rnd() - 0.5) * h * 0.07;
  const m: P3 = [x + lean(), y0 + h * 0.52, z + lean()];
  const t: P3 = [m[0] + lean(), top, m[2] + lean()];
  const rm = r0 * 0.52;
  const rt = Math.max(0.1, r0 * 0.13);
  o.prims.push(cone([x, y0, z], m, r0, rm, r0 * 0.7, 1.5), cone(m, t, rm, rt, rm * 0.7));
  o.tips.push({ p: t, r: rt });
  const box = (a: P3, b: P3, r: number) =>
    o.solids.push(
      boxCH((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, r, (b[1] - a[1]) / 2, r),
    );
  box([x, y0, z], m, r0 * 0.68);
  box(m, t, rm * 0.6);
  for (let i = 0; i < buds; i++) {
    const f = 0.12 + 0.72 * ((i + rnd() * 0.7) / buds);
    const a = i * 2.4 + rnd();
    const lo = f < 0.52;
    const k = lo ? f / 0.52 : (f - 0.52) / 0.48;
    const [p, q, rp, rq] = lo ? [[x, y0, z], m, r0, rm] : [m, t, rm, rt];
    const c = [0, 1, 2].map((j) => p[j]! + (q[j]! - p[j]!) * k) as P3;
    const r = rp + (rq - rp) * k;
    const bh = h * (0.1 + rnd() * 0.17) * (1.15 - f);
    const br = Math.max(rt * 0.8, r * (0.2 + rnd() * 0.16));
    const out = r * (0.85 + rnd() * 0.25);
    const s: P3 = [c[0] + Math.cos(a) * out, c[1], c[2] + Math.sin(a) * out];
    // A bud starts inside the wall, swings out, then grows straight up beside it.
    o.prims.push(
      cone(
        [c[0] + Math.cos(a) * r * 0.4, c[1] - br * 2, c[2] + Math.sin(a) * r * 0.4],
        s,
        br * 1.2,
        br,
        br,
      ),
      cone(s, [s[0] + lean() * 0.3, s[1] + bh, s[2] + lean() * 0.3], br, br * 0.16, br * 0.6),
    );
    if (i % 2 === 0) {
      const e = 0.35 + rnd() * 0.3;
      o.prims.push(
        cone(
          [s[0], s[1] + bh * 0.25, s[2]],
          [
            s[0] + Math.cos(a + 1) * br * 1.6,
            s[1] + bh * (0.5 + e * 0.5),
            s[2] + Math.sin(a + 1) * br * 1.6,
          ],
          br * 0.6,
          br * 0.1,
          br * 0.4,
        ),
      );
    }
  }
}

/** Shelves standing out of a wall at (x, z), each a hollow half-dish. */
function shelf(o: Plan, x: number, y: number, z: number, r: number, k = r * 0.18): void {
  o.prims.push(flange([x, y, z], r, r * 0.3, k));
}

function poseidon(
  o: Plan,
  H: number,
  g: (x: number, z: number) => number,
  rnd: () => number,
): void {
  const top = g(0, 0) + H;
  // A wall of four pinnacles, tallest second, on one long root.
  pinnacle(o, g, rnd, 0, 0, top, 10.5, 11);
  pinnacle(o, g, rnd, -13, 5, top - H * 0.3, 7.5, 7);
  pinnacle(o, g, rnd, 13.5, -4, top - H * 0.18, 8, 8);
  pinnacle(o, g, rnd, 25, 1, top - H * 0.5, 6.5, 5);
  pinnacle(o, g, rnd, -23, -1, top - H * 0.62, 5.5, 4);
  pinnacle(o, g, rnd, 4, 12, top - H * 0.58, 5, 4);
  pinnacle(o, g, rnd, -5, -12, top - H * 0.66, 4.8, 4);
  for (let i = 0; i < 9; i++) {
    const a = rnd() * PI2;
    const x = Math.cos(a) * (17 + rnd() * 16);
    const z = Math.sin(a) * (11 + rnd() * 7);
    const h = 4 + rnd() * 9;
    pinnacle(o, g, rnd, x, z, g(x, z) + h, 1.3 + h * 0.13, 2);
  }
  for (const [x, z] of [
    [-6, 3],
    [8, -2],
    [18, -1],
    [-17, 2],
  ] as const)
    o.prims.push(blob([x, g(x, z) + 1, z], 10, 8, 8, 5));
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4;
    const f = 0.1 + (i / 16) * 0.58;
    const y = g(0, 0) + H * f;
    const r = 10.5 * (1 - f * 0.92) * 0.95;
    shelf(o, Math.cos(a) * r, y, Math.sin(a) * r, 1.6 + rnd() * 2.2);
  }
  o.tips.sort((a, b) => b.p[1] - a.p[1]);
}

function spire(o: Plan, H: number, g: (x: number, z: number) => number, rnd: () => number): void {
  const top = g(0, 0) + H;
  const r = 0.7 + H * 0.115;
  pinnacle(o, g, rnd, 0, 0, top, r, 7);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + rnd();
    const x = Math.cos(a) * r * (0.9 + rnd() * 0.5);
    const z = Math.sin(a) * r * (0.9 + rnd() * 0.5);
    pinnacle(o, g, rnd, x, z, g(0, 0) + H * (0.25 + rnd() * 0.45), r * 0.5, 3);
  }
  for (let i = 0; i < 5; i++) {
    const a = rnd() * PI2;
    const f = 0.15 + i * 0.12;
    const w = r * (1 - f * 0.85);
    shelf(o, Math.cos(a) * w, g(0, 0) + H * f, Math.sin(a) * w, r * (0.28 + rnd() * 0.25));
  }
  o.tips.sort((a, b) => b.p[1] - a.p[1]);
}

function imax(o: Plan, H: number, g: (x: number, z: number) => number, rnd: () => number): void {
  const y0 = g(0, 0);
  pinnacle(o, g, rnd, 0, 0, y0 + H, 1.75, 6);
  pinnacle(o, g, rnd, 1.6, -1.1, y0 + H * 0.68, 1.15, 4);
  pinnacle(o, g, rnd, -1.7, -0.7, y0 + H * 0.5, 1, 3);
  // The shelves that give the tower its fame, all on the open side (+z).
  for (const [x, y, z, r] of [
    [0.5, 0.42, 1.15, 1.75],
    [-1.35, 0.56, 0.75, 1.25],
    [1.5, 0.63, 0.35, 1.05],
    [-0.2, 0.74, 0.75, 0.8],
    [-0.9, 0.27, 1.5, 0.95],
  ] as const) {
    const p: P3 = [x, y0 + y * H, z];
    shelf(o, ...p, r, 0.28);
    o.pools.push({ p: [p[0], p[1] - r * 0.24, p[2]], r: r * 0.86 });
  }
  o.tips.sort((a, b) => b.p[1] - a.p[1]);
}

function beehive(o: Plan, H: number, g: (x: number, z: number) => number): void {
  const y0 = g(0, 0);
  // A skep: stacked rolls narrowing to a round crown, flared where it meets the rock.
  o.prims.push(cone([0, y0 - 0.35, 0], [0, y0 + 0.3, 0], 0.62, 0.3, 0.2));
  const rolls = 9;
  for (let i = 0; i < rolls; i++) {
    const t = i / (rolls - 1);
    const r = 0.36 * Math.sqrt(Math.max(0.08, 1 - (t * 0.93) ** 2.2));
    const y = y0 + 0.1 + t * (H - 0.18);
    o.prims.push(blob([0.02 * Math.sin(i * 2.1), y, 0.02 * Math.cos(i * 1.7)], r, 0.075, r, 0.035));
  }
  o.prims.push(cone([0, y0, 0], [0, y0 + H - 0.14, 0], 0.3, 0.1, 0.05));
  for (const [x, z, h, r] of [
    [0.46, 0.2, 0.36, 0.11],
    [-0.43, 0.3, 0.24, 0.1],
    [-0.3, -0.42, 0.46, 0.12],
    [0.62, -0.24, 0.2, 0.09],
  ] as const) {
    o.prims.push(cone([x, y0 - 0.1, z], [x * 1.04, y0 + h, z], r, r * 0.35, 0.06));
    o.tips.push({ p: [x * 1.04, y0 + h, z], r: 0.03 });
  }
  o.tips.unshift({ p: [0, y0 + H - 0.06, 0], r: 0.07 });
  o.solids.push(boxCH(0, y0 + H / 2, 0, 0.4, H / 2, 0.4));
}

/**
 * The upside-down pools: hot water, lighter than the sea, held under a shelf. Where the two meet
 * light bends so sharply that the surface is a mirror; it trembles, and spills up over the lip.
 */
function mirrorPools(pools: Plan['pools']): THREE.Mesh {
  const parts: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const seg = 40;
  for (const { p, r } of pools) {
    const base = parts.length / 3;
    parts.push(...p);
    uv.push(0, 0);
    for (const [f, dy] of [
      [0.6, 0],
      [1.02, 0.01],
      [1.16, 0.2],
      [1.1, 0.55],
    ] as const)
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * PI2;
        parts.push(p[0] + Math.cos(a) * r * f, p[1] + dy * r, p[2] + Math.sin(a) * r * f);
        uv.push(f, a);
      }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      idx.push(base, base + 1 + i, base + 1 + j);
      for (let q = 0; q < 3; q++) {
        const a = base + 1 + q * seg;
        idx.push(a + i, a + seg + i, a + seg + j, a + i, a + seg + j, a + j);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(parts, 3));
  geo.setAttribute('pool', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, poolMaterial());
  mesh.name = 'mirror-pools';
  mesh.renderOrder = 2;
  return mesh;
}

export function poolMaterial(): THREE.MeshStandardMaterial {
  const time = { value: 0 };
  const m = new THREE.MeshStandardMaterial({
    color: 0x9fb6bb,
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  m.name = 'mirror-pool';
  m.onBeforeRender = () => {
    time.value = performance.now() / 1000;
  };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPoolTime = time;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 pool;\nvarying vec2 vPool;\nvarying vec3 vPoolP;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPool = pool; vPoolP = position;',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uPoolTime;\nvarying vec2 vPool;\nvarying vec3 vPoolP;\n${RELIC_GLSL}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
float pt = uPoolTime;
float spill = smoothstep(1.0, 1.06, vPool.x);
vec3 pq = vPoolP * vec3(3.2, 1.4, 3.2) - vec3(0.0, spill * pt * 1.1, 0.0);
float ph = rNoise(pq + vec3(pt * 0.35, 0.0, pt * 0.2)) + 0.5 * rNoise(pq * 2.3 - vec3(0.0, pt * 0.3, pt * 0.4));
normal = rBump(-vViewPosition, normal, ph * 0.05, 1.0);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `// A mirror under the shelf: it shows the lit white stone and dark water beneath it, bent.
vec3 pv = normalize(vViewPosition);
float graze = pow(1.0 - abs(dot(pv, normal)), 1.5);
float band = smoothstep(0.55, 0.95, ph);
float lum = dot(outgoingLight, vec3(0.333));
outgoingLight = outgoingLight * (0.35 + 1.3 * band) + vec3(0.55, 0.62, 0.62) * min(lum, 0.5) * graze;
diffuseColor.a = mix(0.86, 0.3 * smoothstep(0.62, 1.0, ph) * (1.0 - smoothstep(1.1, 1.16, vPool.x) * 0.3), spill);
#include <opaque_fragment>`,
      );
  };
  return m;
}

/** A lesser carbonate chimney (`material_hint: carbonate`). */
export function buildCarbonateChimney(input: GeoBuildInput): BuiltProp {
  return buildCarbonateTower(input, true);
}

/** Microbes at the ledge: a carbonate shelf hung with white strands that stream in the warm water. */
function biofilm(c: FindContext): void {
  const { rnd, seed, ground } = c;
  const o: Plan = { prims: [], tips: [], pools: [], solids: [] };
  const y0 = ground(0, 0);
  pinnacle(o, ground, rnd, -0.6, -1.3, y0 + 4.2, 1.35, 5);
  pinnacle(o, ground, rnd, 1.5, -1.5, y0 + 2.7, 0.95, 4);
  pinnacle(o, ground, rnd, -2.3, -0.7, y0 + 1.9, 0.75, 3);
  const shelves: [number, number, number, number][] = [
    [-0.1, 1.55, -0.25, 1.15],
    [1.35, 1.95, -0.75, 0.75],
    [-1.35, 0.95, 0, 0.8],
  ];
  for (const [x, y, z, r] of shelves) shelf(o, x, y0 + y, z, r, 0.22);
  const u = 0.16;
  const drip = (x: number, y: number, z: number): number =>
    u *
    (1.5 * (noise2(x / 0.24, y / 1.4, z / 0.24, seed) - 0.5) +
      0.9 * (noise2(x / 0.15, y / 0.25, z / 0.15, seed ^ 7) - 0.45));
  const g = sculpt(o.prims, {
    min: [-4, y0 - 1.6, -3.4],
    max: [3.4, y0 + 4.8, 1.8],
    cell: c.detail > 0.6 ? 0.075 : 0.14,
    displace: drip,
    amp: 0.13,
    floor: (x, z) => ground(x, z) - 0.4,
  });
  c.big.add(
    g,
    mod(CARBONATE, { relief: 0.016, freq: 11, worn: 0.35 }),
    undefined,
    (x, y, z, col) => {
      const n = noise2(x * 1.1, y * 0.6, z * 1.1, seed ^ 0x31);
      col
        .copy(FRESH)
        .lerp(OLD, 0.7 * fall(0.35, 0.6, n))
        .lerp(SAND, fall(0, 0.25, y - ground(x, z)) * 0.7);
    },
  );
  const strand = (p: THREE.Vector3, l: number, r: number): void => {
    const a = rnd() * PI2;
    const sway = 0.35 * l;
    const q = [
      p,
      v3(
        p.x + Math.cos(a) * sway * 0.25,
        p.y - l * 0.35,
        p.z + Math.sin(a) * sway * 0.25 + l * 0.08,
      ),
      v3(
        p.x + Math.cos(a + 1) * sway * 0.5,
        p.y - l * 0.7,
        p.z + Math.sin(a + 1) * sway * 0.5 + l * 0.22,
      ),
      v3(
        p.x + Math.cos(a + 1.6) * sway * 0.8,
        p.y - l,
        p.z + Math.sin(a + 1.6) * sway * 0.8 + l * 0.42,
      ),
    ];
    c.fine.add(
      tube(q, r, 7, 4),
      { color: 0xf3f4ee, rough: 0.55, relief: 0, worn: 0.05, sway: 0.09 },
      trs(0, 0, 0),
    );
  };
  const n = Math.round(90 * c.detail);
  for (const [x, y, z, r] of shelves)
    for (let i = 0; i < n; i++) {
      const a = (rnd() - 0.5) * 3.6 + Math.PI / 2;
      const q = r * (0.72 + rnd() * 0.32);
      strand(
        v3(x + Math.cos(a) * q, y0 + y - r * 0.16 + (q > r * 0.95 ? 0.04 : 0), z + Math.sin(a) * q),
        0.18 + rnd() ** 2 * 0.62 * r,
        0.004 + rnd() * 0.008,
      );
    }
  o.pools.push(
    ...shelves.map(([x, y, z, r]) => ({ p: [x, y0 + y - r * 0.24, z] as P3, r: r * 0.86 })),
  );
  c.extra.push(mirrorPools(o.pools));
  c.solids.push(...o.solids);
}

export const LOST_CITY_SETS = { 'lost-city-biofilm': biofilm };
