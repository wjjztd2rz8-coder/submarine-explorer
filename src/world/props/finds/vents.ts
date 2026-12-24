/**
 * Hot-spring stone: sulfide chimneys grown on their own rubble, and what lives on them.
 *
 *   beebe   black-brown stacks fused like organ pipes, white shrimp massed on their shoulders
 *   ashes   Axial: knobbly stacks with pale anhydrite tips, red-plumed tubeworm bushes
 *   iron    Kamaʻehuakanaloa: no sulfide to speak of; low vents buried in rust-orange bacterial mat
 *
 * Used for every `procedural:chimney` but the carbonate ones. dims = [mound length, mound width,
 * tallest chimney]; a lone chimney has no mound. `full.userData.ventTop` is the main orifice, where
 * the vent preset starts its smoke.
 */

import * as THREE from 'three';
import { sliced, type Steps } from '../../../util/slices.js';
import { boxCH, mulberry32, smooth, type BuiltProp } from '../geo/shared.js';
import { geoDetail } from '../geo/detail.js';
import { shimmerPlume } from '../geo/plume.js';
import type { GeoBuildInput } from '../geo/types.js';
import {
  S,
  SurfaceBin,
  brokenBlock,
  mod,
  rock,
  roughen,
  trs,
  type FindContext,
  type Surface,
} from './kit.js';
import { billows } from './billow.js';
import { anemone, squatLobster, tubeworms } from './life.js';
import { blob, box, carve, cone, flange, noise2, sculpt, type Prim } from './sculpt.js';
import { crowd, perches, seat, ventShrimp } from './surface.js';

type P3 = [number, number, number];
type Ground = (x: number, z: number) => number;
export type VentStyle = 'beebe' | 'ashes' | 'iron';

const PI2 = Math.PI * 2;
const fall = (lo: number, hi: number, v: number): number => 1 - smooth(lo, hi, v);
const C = (hex: number): THREE.Color => new THREE.Color(hex);
const BLACK = C(0x15110f);
const GREY = C(0x3d3834);
const RUST = C(0x3a2417);
const OCHRE = C(0x6a4c26);
const WHITE = C(0xaaa598);
const MAT_BRIGHT = C(0x4a2f1b);
const MAT_DARK = C(0x21160e);
const LAVA = C(0x25211f);

interface Tip {
  p: P3;
  r: number;
}
interface Plan {
  prims: Prim[];
  tips: Tip[];
  cuts: Prim[];
  solids: THREE.Box3[];
}
const plan = (): Plan => ({ prims: [], tips: [], cuts: [], solids: [] });

/**
 * One chimney: three crooked lengths, each narrower, swollen where flow once paused, with pipes
 * budding off its sides and an open bore at the top.
 */
function chimney(
  o: Plan,
  rnd: () => number,
  x: number,
  y0: number,
  z: number,
  h: number,
  r0: number,
  pipes: number,
  taper = 0.42,
): void {
  const pts: P3[] = [[x, y0 - r0 * 0.6, z]];
  const n = Math.max(3, Math.min(6, Math.round(h / (r0 * 2.2))));
  for (let i = 1; i <= n; i++) {
    const q = pts[i - 1]!;
    pts.push([
      q[0] + (rnd() - 0.5) * r0 * 0.75,
      y0 + (h * i) / n,
      q[2] + (rnd() - 0.5) * r0 * 0.75,
    ]);
  }
  const rad = (t: number): number => r0 * (1 - (1 - taper) * t ** 0.8);
  for (let i = 0; i < n; i++) {
    const a = rad(i / n);
    const b = rad((i + 1) / n);
    o.prims.push(cone(pts[i]!, pts[i + 1]!, i ? a : r0 * 1.35, b, a * 0.35));
    // Swollen joints and stubby ledges break the line of the trunk.
    if (i) {
      const w = 0.35 + rnd() * 0.35;
      const s = rnd() * PI2;
      o.prims.push(
        blob(
          [pts[i]![0] + Math.cos(s) * a * w, pts[i]![1], pts[i]![2] + Math.sin(s) * a * w],
          a * 0.95,
          a * (0.45 + rnd() * 0.3),
          a * 0.95,
          a * 0.22,
        ),
      );
    }
    o.solids.push(
      boxCH(
        (pts[i]![0] + pts[i + 1]![0]) / 2,
        (pts[i]![1] + pts[i + 1]![1]) / 2,
        (pts[i]![2] + pts[i + 1]![2]) / 2,
        a * 0.8,
        h / n / 2,
        a * 0.8,
      ),
    );
  }
  const top = pts[n]!;
  const rt = rad(1);
  const mouth = (p: P3, r: number): void => {
    o.cuts.push(
      carve(
        cone([p[0], p[1] - r * 1.4, p[2]], [p[0], p[1] + r * 2, p[2]], r * 0.45, r * 0.72, 0.1),
      ),
    );
    o.tips.push({ p, r });
  };
  mouth(top, rt);
  for (let i = 0; i < pipes; i++) {
    const f = 0.12 + (0.78 * (i + rnd() * 0.8)) / pipes;
    const j = Math.min(n - 1, Math.floor(f * n));
    const k = f * n - j;
    const c = [0, 1, 2].map((q) => pts[j]![q]! + (pts[j + 1]![q]! - pts[j]![q]!) * k) as P3;
    const r = rad(f);
    const a = i * 2.4 + rnd();
    const pr = r * (0.3 + rnd() * 0.22);
    const len = r * (1.3 + rnd() * 2.4);
    const s: P3 = [c[0] + Math.cos(a) * r * 1.08, c[1] + r * 0.2, c[2] + Math.sin(a) * r * 1.08];
    const e: P3 = [
      s[0] + Math.cos(a) * r * 0.25 + (rnd() - 0.5) * r * 0.4,
      s[1] + len,
      s[2] + Math.sin(a) * r * 0.25 + (rnd() - 0.5) * r * 0.4,
    ];
    o.prims.push(
      cone([c[0], c[1] - r * 0.4, c[2]], s, pr * 1.2, pr, pr * 0.8),
      cone(s, e, pr, pr * 0.55, pr * 0.4),
    );
    if (pr > 0.16) mouth(e, pr * 0.55);
  }
}

/** Chunks of fallen chimney lying against the foot of the stacks. */
function heap(o: Plan, g: Ground, rnd: () => number, L: number, W: number, h: number): void {
  // One dome draped over the slope, whatever that is, its edge ragged.
  const s1 = rnd() * 50;
  const tall = Math.max(
    1,
    Math.abs(g(L * 0.4, 0) - g(-L * 0.4, 0)),
    Math.abs(g(0, W * 0.4) - g(0, -W * 0.4)),
  );
  o.prims.push({
    d: (x, y, z) => {
      const q = Math.hypot(x / L, z / W) / 0.4;
      const e = q * (0.8 + 0.45 * noise2(x * 0.35, 3, z * 0.35, s1));
      const up = h * (1.15 * Math.max(0, 1 - e * e) - 0.5 * smooth(0.9, 1.3, e));
      return (y - g(x, z) - up) * (tall > 5 ? 0.6 : 0.8);
    },
    c: [0, g(0, 0), 0],
    r: Math.max(L, W) * 0.48 + tall * 0.5,
    k: h * 0.5,
  });
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4 + rnd();
    const f = 0.35 + rnd() * 0.5;
    const x = Math.cos(a) * L * 0.42 * f;
    const z = Math.sin(a) * W * 0.42 * f;
    const r = h * (0.3 + rnd() * 0.45);
    const yy = g(x, z) + h * Math.sqrt(1 - f * f) * 0.75;
    const q = rnd() * PI2;
    o.prims.push(
      cone(
        [x - Math.cos(q) * r, yy - r * 0.2, z - Math.sin(q) * r],
        [x + Math.cos(q) * r, yy + r * 0.3, z + Math.sin(q) * r],
        r * 0.6,
        r * 0.45,
        r * 0.35,
      ),
    );
  }
}

function boundsOf(o: Plan): { min: P3; max: P3 } {
  const min: P3 = [Infinity, Infinity, Infinity];
  const max: P3 = [-Infinity, -Infinity, -Infinity];
  for (const p of o.prims)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, p.c[i]! - p.r - 0.3);
      max[i] = Math.max(max[i]!, p.c[i]! + p.r + 0.3);
    }
  return { min, max };
}

/** Accretion relief at scale `u`: knobs, runs and thin terraces. */
const crust =
  (u: number, seed: number) =>
  (x: number, y: number, z: number): number =>
    u *
    (1.5 * (noise2(x / u / 1.4, y / u / 2.2, z / u / 1.4, seed ^ 0x51) - 0.5) +
      0.9 * (noise2(x / u / 0.7, y / u / 0.7, z / u / 0.7, seed ^ 0x9d) - 0.5) +
      0.7 * (noise2(x / u / 8, y / u / 1.1, z / u / 8, seed ^ 0x3b) - 0.5));

type Tint = (x: number, y: number, z: number, c: THREE.Color) => void;

function paintVent(
  style: VentStyle,
  u: number,
  seed: number,
  g: Ground,
  tips: readonly Tip[],
): Tint {
  return (x, y, z, c) => {
    const broad = noise2(x / u / 9, y / u / 11, z / u / 9, seed ^ 0x77);
    const run = noise2(x / u / 1.8, y / u / 7, z / u / 1.8, seed ^ 0x51);
    const fine = noise2(x / u / 1.1, y / u / 1.1, z / u / 1.1, seed ^ 0x15);
    let hot = 0;
    for (const t of tips) {
      const d = Math.hypot(x - t.p[0], (y - t.p[1]) * 0.5, z - t.p[2]) / t.r;
      if (d < 2.2) hot = Math.max(hot, 1 - d / 2.2);
    }
    if (style === 'iron') {
      c.copy(MAT_DARK).lerp(MAT_BRIGHT, smooth(0.3, 0.62, broad * 0.5 + fine * 0.5));
      c.lerp(OCHRE, 0.45 * smooth(0.55, 0.75, fine) + 0.5 * hot);
      c.lerp(LAVA, 0.85 * fall(0.3, 0.42, broad) * fall(0.5, 1.4, y - g(x, z)));
      return;
    }
    c.copy(BLACK).lerp(GREY, 0.5 * smooth(0.4, 0.75, fine));
    c.lerp(RUST, (style === 'beebe' ? 0.8 : 0.6) * smooth(0.5, 0.72, broad));
    c.lerp(OCHRE, 0.6 * smooth(0.56, 0.74, run) * smooth(0.4, 0.6, broad));
    c.lerp(WHITE, (style === 'ashes' ? 0.95 : 0.55) * smooth(0.2, 0.75, hot + (run - 0.5) * 0.5));
    if (style === 'ashes') c.lerp(WHITE, 0.5 * smooth(0.62, 0.78, run));
    c.multiplyScalar(0.6);
  };
}

export function styleOf(input: GeoBuildInput): VentStyle {
  const f = input.def.raw.style;
  if (f === 'beebe' || f === 'ashes' || f === 'iron') return f;
  return input.def.materialHint === 'basalt' ? 'iron' : 'ashes';
}

export function buildVent(input: GeoBuildInput, lone = false): BuiltProp {
  const { dims, seed, tier } = input;
  const g = input.groundHeight() ?? ((): number => 0);
  const [L, W, H] = dims;
  const style = styleOf(input);
  const rnd = mulberry32(seed);
  const d = geoDetail(tier);
  const o = plan();
  const y0 = g(0, 0);
  const squat = style === 'iron';
  const form = input.def.raw.form;
  if (form === 'mushroom') {
    // A stout trunk under broad overhanging caps, hot water pooled beneath each.
    chimney(o, rnd, 0, y0, 0, H * 0.82, 0.62, 4, 0.62);
    chimney(o, rnd, 0.95, y0, 0.5, H * 0.5, 0.42, 3);
    chimney(o, rnd, -0.9, y0, 0.35, H * 0.38, 0.4, 2);
    for (const [x, h, z, r] of [
      [0.05, 0.84, 0.05, 1.45],
      [0.75, 0.6, 0.45, 1.05],
      [-0.7, 0.5, 0.3, 0.85],
      [0.1, 0.34, 0.85, 0.7],
    ] as const)
      o.prims.push(flange([x, y0 + H * h, z], r, r * 0.34, 0.16));
    chimney(o, rnd, 0.3, y0 + H * 0.88, 0, H * 0.24, 0.2, 2);
    chimney(o, rnd, -0.45, y0 + H * 0.86, 0.1, H * 0.16, 0.16, 1);
    o.prims.push(blob([0, y0 - 0.1, 0], 2.2, 0.7, 1.9, 0.5));
    o.tips.sort((a, b) => b.p[1] - a.p[1]);
  } else if (form === 'anhydrite') {
    // Virgin Mound: a white spire under a metre tall, thin as a candle.
    chimney(o, rnd, 0, y0, 0, H, 0.17, 6, 0.3);
    chimney(o, rnd, 0.24, y0, 0.1, H * 0.5, 0.11, 2, 0.35);
    chimney(o, rnd, -0.2, y0, 0.15, H * 0.36, 0.1, 1, 0.4);
    o.prims.push(blob([0, y0 - 0.02, 0], 0.62, 0.24, 0.55, 0.15));
  } else if (lone) {
    const r = Math.max(0.22, (L > 0 ? L : H * 0.32) * (squat ? 0.32 : 0.27));
    chimney(o, rnd, 0, y0, 0, H, r, 5, squat ? 0.6 : 0.45);
    chimney(o, rnd, r * 1.5, y0, r * 0.8, H * 0.52, r * 0.62, 2);
    chimney(o, rnd, -r * 1.3, y0, r * 0.6, H * 0.34, r * 0.6, 2);
    o.prims.push(blob([0, y0 - r * 0.2, 0], r * 3, r * 0.9, r * 2.7, r * 0.6));
  } else {
    const moundH = THREE.MathUtils.clamp(H * 0.2, 0.7, 3.4);
    heap(o, g, rnd, L, W, moundH);
    const r = 0.45 + H * (squat ? 0.12 : 0.085);
    const foot = y0 + moundH * 0.55;
    // A fused central group, then a few standing off on their own.
    chimney(o, rnd, 0, foot, 0, H - moundH * 0.55, r, 7);
    for (const [a, q, h, rr] of [
      [0.4, 1.75, 0.76, 0.8],
      [2.3, 1.7, 0.58, 0.78],
      [4.2, 1.8, 0.67, 0.72],
      [5.5, 2.9, 0.4, 0.62],
      [1.5, 3.4, 0.5, 0.66],
      [3.3, 3.6, 0.3, 0.6],
    ] as const) {
      const x = Math.cos(a + seed) * r * q;
      const z = Math.sin(a + seed) * r * q;
      chimney(
        o,
        rnd,
        x,
        g(x, z) + moundH * (0.55 - 0.2 * (q - 1.5)),
        z,
        H * h * (0.9 + rnd() * 0.2),
        r * rr,
        4,
      );
    }
    if (!squat)
      for (let i = 0; i < 5; i++) {
        const a = rnd() * PI2;
        o.prims.push(
          flange(
            [Math.cos(a) * r * 1.2, foot + H * (0.15 + 0.12 * i), Math.sin(a) * r * 1.2],
            r * (0.6 + rnd() * 0.4),
            r * 0.2,
            r * 0.2,
          ),
        );
      }
    o.solids.push(boxCH(0, y0 + moundH * 0.3, 0, L * 0.3, moundH * 0.4, W * 0.3));
  }
  const { min, max } = boundsOf(o);
  min[1] = Math.max(min[1], Math.min(y0, g(L / 2, 0), g(-L / 2, 0), g(0, W / 2), g(0, -W / 2)) - 1);
  const u = form === 'anhydrite' ? 0.035 : squat ? 0.2 + H * 0.012 : 0.1 + H * 0.018;
  const cell =
    (form === 'anhydrite' ? 0.022 : 0.055 + H * 0.0125) *
    (tier === 'low' ? 1.8 : tier === 'medium' ? 1.5 : 1);
  const shape = (cl: number) =>
    sculpt([...o.prims, ...o.cuts], {
      min,
      max,
      cell: cl,
      displace: crust(u, seed),
      amp: u * 0.8,
      floor: (x, z) => g(x, z) - 0.5,
    });
  const stone = paintVent(style, u, seed, g, o.tips);
  const tint: Tint =
    form === 'anhydrite'
      ? (x, y, z, c) =>
          c.copy(WHITE).lerp(GREY, 0.55 * smooth(0.5, 0.75, noise2(x * 9, y * 5, z * 9, seed)))
      : stone;
  const skin: Surface = squat
    ? mod(S.ironMat, { relief: u * 0.2, freq: 1.4 / u })
    : mod(S.sulfide, { color: 0xffffff, relief: u * 0.22, freq: 1.2 / u, worn: 0.5 });
  const rockSkin = shape(cell);
  const bin = new SurfaceBin();
  const full = new THREE.Group();
  full.name = lone ? 'chimney' : 'smoker-cluster';
  const top = o.tips[0]!.p[1];
  full.userData.ventTop = top;

  // ---- what lives on it
  const g01 = d.growth;
  if (style === 'beebe') {
    const at = perches(rockSkin, Math.round((lone ? 200 : 620) * g01), 0.05, rnd, (p, n) => {
      const h = (p.y - y0) / H;
      return (
        n.y > -0.5 &&
        h > 0.08 &&
        h < 0.72 &&
        noise2(p.x * 0.5, p.y * 0.42, p.z * 0.5, seed ^ 0x71) > 0.48
      );
    }).map((q) => seat(q, 0.17 + rnd() * 0.08, rnd() * PI2, 0));
    const m = crowd('shrimp', ventShrimp(), at);
    if (m) {
      m.userData.noShadow = true;
      full.add(m);
    }
  }
  bin.add(rockSkin, skin, undefined, tint);
  // Pre-sample tubeworms and talus random streams synchronously, then build their pieces in slices.
  const detailBin = sliced(
    function* (): Steps<SurfaceBin> {
      const part = new SurfaceBin();
      if (style === 'ashes' && form !== 'anhydrite' && tier !== 'low')
        for (let i = 0; i < Math.round((lone ? 4 : 6) * g01) + 1; i++) {
          if (i > 0) yield;
          const a = i * 2.1 + rnd();
          const r = (lone ? 0.55 + H * 0.09 : 0.9 + H * 0.25) * (1 + rnd() * 0.5);
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r;
          const rise = lone ? 0 : THREE.MathUtils.clamp(H * 0.2, 0.7, 3.4) * 0.6;
          tubeworms(part, trs(x, g(x, z) + rise, z), 0.8 + rnd() * 0.5, 12, rnd, 0.35);
        }
      yield;
      const talus = Math.round((lone ? 10 : 34) * g01);
      for (let i = 0; i < talus; i++) {
        if (i > 0 && i % 5 === 0) yield;
        const a = rnd() * PI2;
        const q =
          (lone ? 1.2 + rnd() * 2.2 : 0.4 + rnd() * 0.16) * (lone ? Math.max(1, H * 0.3) : 1);
        const x = Math.cos(a) * q * (lone ? 1 : L);
        const z = Math.sin(a) * q * (lone ? 1 : W);
        const s = 0.12 + rnd() ** 2.4 * 0.7;
        part.add(
          brokenBlock(s * (0.8 + rnd()), s * (0.5 + rnd() * 0.5), s, seed + i, 0.4),
          mod(squat ? S.basalt : S.sulfide, { relief: 0.02, freq: 8 }),
          trs(x, g(x, z) + s * 0.12, z, rnd() * 0.8, rnd() * PI2, rnd() * 0.8),
        );
      }
      return part;
    },
    (done) => done,
  );
  bin.addBin(detailBin);
  const body = bin.mesh('smoker-body')!;
  full.add(body);

  // ---- smoke and shimmer. The preset smokes the tallest; the next two carry their own.
  const tall = [...o.tips].sort((a, b) => b.p[1] - a.p[1]);
  const bounds = body.geometry.boundingBox!.clone();
  // Mushroom runs mostly clear, and Virgin entirely so.
  if (!squat && form !== 'anhydrite') {
    const thin = form === 'mushroom' ? 0.5 : 1;
    const smoke = billows(
      tall.slice(0, lone ? 1 : 4).map((t, i) => ({
        p: t.p,
        r: t.r * (i ? 0.9 : 1.1),
        h: THREE.MathUtils.clamp(H * (i ? 0.75 : 1.25) * thin + 3 * thin, 2, 26),
      })),
      d.growth,
    );
    if (smoke) {
      full.add(smoke);
    }
  }
  for (const [i, t] of tall.slice(squat ? 0 : 3, squat ? 2 : 5).entries()) {
    const s = shimmerPlume(2.6, Math.max(0.2, t.r), Math.round(36 * d.plume), seed + 900 + i);
    if (!s) continue;
    s.position.set(...t.p);
    full.add(s);
  }

  const far = new SurfaceBin();
  far.add(shape(cell * 2.7), mod(skin, { relief: 0 }), undefined, tint);
  const impostor = far.mesh('smoker-far')!;
  return { full, impostor, bounds, colliders: o.solids };
}

// ------------------------------------------------------------ finds at Beebe

/** An arm's length from the shrimp: a warm chimney shoulder carpeted with them. */
function shrimpWall(c: FindContext): void {
  const { rnd, seed, ground } = c;
  const o = plan();
  const y0 = ground(0, 0);
  chimney(o, rnd, 0, y0, -0.4, 3.3, 0.78, 5);
  chimney(o, rnd, 1.25, y0, -0.2, 2.1, 0.55, 4);
  chimney(o, rnd, -1.2, y0, 0, 1.6, 0.5, 3);
  o.prims.push(blob([0, y0 - 0.1, 0.1], 2.3, 0.75, 1.5, 0.4));
  const u = 0.11;
  const { min, max } = boundsOf(o);
  min[1] = y0 - 1;
  const g = sculpt([...o.prims, ...o.cuts], {
    min,
    max,
    cell: c.detail > 0.8 ? 0.06 : 0.08,
    displace: crust(u, seed),
    amp: u * 0.8,
    floor: (x, z) => ground(x, z) - 0.3,
  });
  const spots = perches(g, Math.round(1300 * c.detail), 0.045, rnd, (p, n) => {
    const h = p.y - y0;
    return (
      p.z > -0.9 &&
      n.y > -0.75 &&
      h > 0.1 &&
      h < 2.7 &&
      noise2(p.x * 1.6, p.y * 1.3, p.z * 1.6, seed ^ 0x71) +
        (n.y > 0.3 ? 0.08 : 0) +
        (p.z > 0 ? 0.1 : 0) >
        0.47
    );
  });
  const m = crowd(
    'vent-shrimp',
    ventShrimp(),
    spots.map((q) => seat(q, 0.12 + rnd() * 0.05, rnd() * PI2, 0)),
  );
  if (m) c.extra.push(m);
  c.big.add(
    g,
    mod(S.sulfide, { color: 0xffffff, relief: 0.022, freq: 11, worn: 0.5 }),
    undefined,
    paintVent('beebe', u, seed, ground, o.tips),
  );
  // White anemones and a squat lobster keep to the cooler skirt.
  for (let i = 0; i < 7; i++) {
    const a = 0.4 + (i / 7) * 2.4;
    const x = Math.cos(a) * (2.1 + rnd() * 0.5);
    const z = Math.sin(a) * (1.5 + rnd() * 0.5);
    anemone(c.fine, trs(x, ground(x, z) - 0.02, z), 0.07 + rnd() * 0.05, 0xe9ddd2, rnd);
  }
  squatLobster(c.fine, trs(1.5, ground(1.5, 1.75), 1.75, 0, 2.4, 0), 0.16);
  for (const [i, t] of o.tips.slice(0, 3).entries()) {
    const s = shimmerPlume(2.2, t.r, Math.round(40 * c.detail), seed + i);
    if (!s) continue;
    s.position.set(...t.p);
    c.extra.push(s);
  }
  c.solids.push(...o.solids);
}

/**
 * A length of chimney, broken off: crusted outside, and on the snapped ends the zones it grew in,
 * grey anhydrite, dark sulfide, then a thin lining of brassy chalcopyrite round the bore.
 */
function pipe(
  b: SurfaceBin,
  m: THREE.Matrix4,
  len: number,
  r: number,
  seed: number,
  rnd: () => number,
): void {
  const seg = 30;
  const rings = Math.max(5, Math.round(len / (r * 0.35)));
  const rim = (a: number, y: number): number =>
    r *
    (0.8 +
      0.45 * noise2(Math.cos(a) * 1.5 + 4, y / r / 1.6, Math.sin(a) * 1.5 + 4, seed) +
      0.1 * noise2(Math.cos(a) * 5, y / r / 0.4, Math.sin(a) * 5, seed ^ 5));
  const jag = Array.from({ length: seg + 1 }, (_, i) => {
    const a = (i % seg) / seg;
    return (
      r * 0.9 * (noise2(Math.cos(a * PI2) * 1.6 + 9, seed, Math.sin(a * PI2) * 1.6, seed) - 0.5)
    );
  });
  const pos: number[] = [];
  const idx: number[] = [];
  const zone: number[] = [];
  // Profile: bore end, lining, sulfide, out to the crust, along the wall, and back in.
  const prof: [number, number, number][] = [
    [0.24, len / 2 - r * 0.9, 0],
    [0.27, len / 2, 1],
    [0.4, len / 2 + r * 0.03, 1],
    [0.42, len / 2 + r * 0.02, 2],
    [0.7, len / 2, 2],
    [0.72, len / 2, 3],
    [0.98, len / 2 - r * 0.04, 3],
  ];
  const rows: [number, number, number, number][] = prof.map(([f, y, z]) => [f, y, z, 1]);
  for (let i = 0; i <= rings; i++) rows.push([1, (0.5 - i / rings) * len, 4, 1 - (2 * i) / rings]);
  for (const [f, y, z] of [...prof].reverse()) rows.push([f, -y, z, -1]);
  for (const [f, y, z, e] of rows)
    for (let j = 0; j <= seg; j++) {
      const a = ((j % seg) / seg) * PI2;
      const q = rim(a, y) * f;
      pos.push(Math.cos(a) * q, y + jag[j]! * e, Math.sin(a) * q);
      zone.push(z);
    }
  const n = seg + 1;
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < seg; j++) {
      const k = i * n + j;
      idx.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const Z = [C(0x0a0806), C(0x8f6a2c), C(0x3b332c), C(0x5f594f)];
  const crustTint = C(0);
  b.add(
    g,
    mod(S.sulfide, {
      color: 0xffffff,
      rough: 0.55,
      metal: 0.3,
      relief: 0.03,
      freq: 5 / r,
      worn: 0.35,
    }),
    m,
    (x, y, z, c, i) => {
      const q = zone[i]!;
      if (q < 4) {
        c.copy(Z[q]!);
        return;
      }
      const f = noise2(x * 1.6, y * 1.6, z * 1.6, seed ^ 0x33);
      crustTint.copy(BLACK).lerp(RUST, smooth(0.42, 0.66, f));
      c.copy(crustTint).lerp(OCHRE, 0.4 * smooth(0.6, 0.75, f));
    },
  );
  void rnd;
}

/** The western mound: generations of chimneys, standing, toppled and broken small. */
function fallenChimneys(c: FindContext): void {
  const { rnd, seed, ground } = c;
  const lay = (
    x: number,
    z: number,
    len: number,
    r: number,
    yaw: number,
    tip: number,
    lift = 0.5,
  ): void => {
    pipe(
      c.big,
      new THREE.Matrix4()
        .makeTranslation(x, ground(x, z) + r * lift, z)
        .multiply(new THREE.Matrix4().makeRotationY(yaw))
        .multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2 - tip)),
      len,
      r,
      seed + Math.round(x * 7 + z * 13),
      rnd,
    );
    c.solids.push(boxCH(x, ground(x, z) + r * 0.5, z, r * 1.6, r, r * 1.6));
  };
  lay(-0.6, 1.4, 5.2, 0.85, -0.5, 0.06, 0.62);
  lay(3.9, 0.2, 3, 0.78, 0.75, 0.12, 0.66);
  lay(-4.6, 0.6, 2.1, 0.62, 1.2, -0.16, 0.6);
  lay(1.7, 3.5, 1.5, 0.5, 2.3, 0.2, 0.6);
  lay(-2.6, 3.7, 1, 0.42, 0.2, 0.42, 0.6);
  lay(5.6, 3, 0.9, 0.36, 1.9, -0.1, 0.6);
  // Behind them the stump they fell from, already growing again.
  const o = plan();
  const y0 = ground(0, -3);
  chimney(o, rnd, 0.6, y0, -3.2, 4.6, 1.05, 5, 0.62);
  chimney(o, rnd, -1.7, y0, -3.6, 2.7, 0.8, 3, 0.6);
  chimney(o, rnd, 2.9, y0, -2.9, 1.7, 0.7, 3, 0.65);
  o.prims.push(blob([0.4, y0 - 0.4, -3.2], 5, 1.4, 2.8, 0.7));
  const { min, max } = boundsOf(o);
  min[1] = y0 - 1.6;
  const u = 0.17;
  c.big.add(
    sculpt([...o.prims, ...o.cuts], {
      min,
      max,
      cell: c.detail > 0.8 ? 0.1 : 0.135,
      displace: crust(u, seed),
      amp: u * 0.8,
      floor: (x, z) => ground(x, z) - 0.4,
    }),
    mod(S.sulfide, { color: 0xffffff, relief: 0.035, freq: 7, worn: 0.5 }),
    undefined,
    paintVent('beebe', u, seed, ground, o.tips),
  );
  for (let i = 0; i < Math.round(80 * c.detail); i++) {
    const a = rnd() * PI2;
    const q = 1 + rnd() * 7.5;
    const x = Math.cos(a) * q;
    const z = Math.sin(a) * q * 0.7 + 1;
    const s = 0.08 + rnd() ** 2.2 * 0.6;
    c.fine.add(
      brokenBlock(s * (0.8 + rnd() * 0.8), s * 0.7, s, seed + i, 0.4),
      mod(rnd() < 0.14 ? S.bronze : S.sulfide, { relief: 0.012, freq: 14, rough: 0.7 }),
      trs(x, ground(x, z) + s * 0.18, z, rnd(), rnd() * PI2, rnd()),
    );
  }
  const smoke = billows(
    [...o.tips]
      .sort((p, q) => q.p[1] - p.p[1])
      .slice(0, 1)
      .map((t) => ({ p: t.p, r: t.r * 0.8, h: 7 })),
    c.detail,
  );
  if (smoke) c.extra.push(smoke);
  c.solids.push(...o.solids);
}

/**
 * Where the plates part: a swell of pillow lava split along its crest. Lava pillows drape down both
 * flanks; inside the gash their cut faces show glassy rinds.
 */
function splitRidge(c: FindContext): void {
  const { rnd, seed, ground } = c;
  const [L, , H] = c.dims;
  const wide = L * 0.24;
  const o: Prim[] = [];
  const line = (x: number): number => 0.9 * Math.sin(x * 0.28 + 1) + 0.4 * Math.sin(x * 0.8);
  const crest = (x: number): number => H * Math.sqrt(Math.max(0.03, 1 - (x / (L * 0.52)) ** 2));
  for (let i = 0; i < 9; i++) {
    const x = (i / 8 - 0.5) * L * 0.86;
    const h = crest(x);
    o.push(blob([x, ground(x, line(x)) - 0.2, line(x)], L * 0.11, h * 0.86, wide * 0.8, 0.7));
  }
  const n = Math.round(150 * (c.detail > 0.6 ? 1 : 0.7));
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * L * 0.98;
    const side = i % 2 ? 1 : -1;
    const f = rnd() ** 0.8;
    const h = crest(x);
    const at = (q: number): P3 => {
      const z = line(x) + side * wide * q;
      return [x + (q - f) * 0.9, ground(x, z) + h * 0.86 * Math.sqrt(Math.max(0, 1 - q * q)), z];
    };
    const r = 0.3 + rnd() * 0.32;
    // Each pillow is a toe of lava that ran downhill and swelled at its end.
    const a = at(Math.min(1, f));
    const b = at(Math.min(1.12, f + 0.16 + rnd() * 0.2));
    o.push(cone(a, b, r * 0.8, r, 0.07));
  }
  // The gash, narrowing downward, wandering with the crest.
  for (let i = 0; i < 12; i++) {
    const x = (i / 11 - 0.5) * L * 0.92;
    const y = ground(x, line(x));
    const w = 0.42 + 0.5 * (1 - (x / (L * 0.5)) ** 2);
    const slope = Math.cos(x * 0.28 + 1) * 0.25 + Math.cos(x * 0.8) * 0.32;
    o.push(
      carve(box([x, y + H * 0.62, line(x)], L * 0.055, H * 0.85, w, -Math.atan(slope), 0.12, 0.12)),
    );
  }
  const g = sculpt(o, {
    min: [-L * 0.56, ground(0, 0) - 2.4, -wide * 1.6],
    max: [L * 0.56, ground(0, 0) + H + 1.6, wide * 1.6],
    cell: c.detail > 0.8 ? 0.16 : 0.21,
    displace: (x, y, z) => 0.09 * (noise2(x * 1.4, y * 1.4, z * 1.4, seed) - 0.5) * 2,
    amp: 0.1,
    floor: (x, z) => ground(x, z) - 0.5,
  });
  c.big.add(
    g,
    mod(S.basaltGlass, { rough: 0.74, relief: 0.075, freq: 3.2, worn: 0.75 }),
    undefined,
    (x, y, z, k) => {
      const inside = Math.abs(z - line(x)) < 1 && y - ground(x, z) < crest(x) * 0.7;
      const f = noise2(x * 1.7, y * 1.7, z * 1.7, seed ^ 0x12);
      k.set(0x2a2624).lerp(GREY, 0.4 * smooth(0.45, 0.75, f));
      if (inside) k.lerp(RUST, 0.5 * smooth(0.45, 0.7, f));
    },
  );
  for (let i = 0; i < Math.round(40 * c.detail); i++) {
    const x = (rnd() - 0.5) * L;
    const z = (rnd() < 0.5 ? -1 : 1) * wide * (1.05 + rnd() * 0.7);
    const s = 0.15 + rnd() ** 2 * 0.5;
    c.fine.add(
      rnd() < 0.5
        ? brokenBlock(s * 1.3, s * 0.8, s, seed + i, 0.35)
        : roughen(new THREE.IcosahedronGeometry(s * 0.7, 2), s * 0.1, 3, seed + i),
      mod(S.basaltGlass, { relief: 0.02, freq: 6, worn: 0.6 }),
      trs(x, ground(x, z) + s * 0.15, z, rnd(), rnd() * PI2, 0),
    );
  }
  for (const s of [-1, 1])
    for (let i = -2; i <= 2; i++) {
      const x = i * L * 0.18;
      const z = line(x) + s * wide * 0.5;
      c.solids.push(
        boxCH(x, ground(x, z) + crest(x) * 0.35, z, L * 0.09, crest(x) * 0.4, wide * 0.3),
      );
    }
  void rock;
}

export const VENT_SETS = {
  'vent-shrimp': shrimpWall,
  'fallen-chimneys': fallenChimneys,
  'split-ridge': splitRidge,
};
