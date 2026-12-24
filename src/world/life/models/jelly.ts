/**
 * Gelatinous animals: medusae (bell, oral arms, tentacles), ctenophores
 * (egg body with eight comb rows that shimmer) and the siphonophore chain.
 * Model space: bell apex up, margin at y = 0, tentacles hang toward -Y.
 */

import type * as THREE from 'three';
import { Builder, curvePoint, lerp, mixRgb, scaleRgb, smooth, type V3 } from './kit.js';
import { col, num, type Look } from './look.js';

/**
 * A crown jelly (Atolla): a smooth central disc cut off by the deep groove the order is named for, a
 * ring of thick radial blocks (pedalia), then the thin scalloped skirt of lappets. One tentacle
 * leaves each notch between blocks, rises over the rim and trails; one more is far longer than the
 * rest. The gut shows blood red through clear tissue, hiding the glow of what it has eaten.
 */
function buildCrown(look: Look, size: number, detail: 0 | 1 | 2): THREE.BufferGeometry {
  const R = size / 2;
  const H = num(look, 'H', 0.6) * R;
  const cBell = col(look, 'cBell', 0xa04a5a);
  const cRim = col(look, 'cRim', 0xb8737c);
  const cGut = col(look, 'cGonad', 0x7a0d18);
  const cTent = col(look, 'cTent', 0xa51c2e);
  const glow = num(look, 'glowRim', 1);
  const lobes = num(look, 'lobes', 20);
  const per = [3, 4, 6][detail]!;
  const sides = lobes * per;
  const b = new Builder();
  const PI2 = Math.PI * 2;

  // Gut and gonads first, so the clear bell is blended over them.
  const gut = [6, 9, 12][detail]!;
  b.sweep({
    path: Array.from({ length: gut }, (_, k): V3 => [0, H * (0.74 - 0.98 * (k / (gut - 1))), 0]),
    rings: gut,
    sides: Math.max(12, sides / 3),
    up: [0, 0, 1],
    radius: (t, a) =>
      R *
      0.47 *
      Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)) ** 0.6 *
      (1 - 0.45 * t) *
      (1 + 0.12 * Math.cos(a * 8) * smooth(0.2, 0.6, t)),
    color: (t) => mixRgb(cGut, scaleRgb(cGut, 0.45), t),
    anim: (t) => [0.35 * t, 0, 0],
  });

  // The bell in one skin: [share of the radius, height as a share of H].
  const profile: [number, number][] = [
    [0, 1],
    [0.1, 0.993],
    [0.2, 0.968],
    [0.29, 0.92],
    [0.36, 0.862],
    [0.42, 0.785],
    [0.47, 0.7],
    [0.53, 0.56],
    [0.56, 0.44],
    [0.6, 0.5],
    [0.67, 0.5],
    [0.76, 0.4],
    [0.83, 0.24],
    [0.87, 0.12],
    [0.93, -0.02],
    [1, -0.16],
  ];
  let prev: number[] = [];
  profile.forEach(([r, h], k) => {
    const row: number[] = [];
    const block = smooth(0.56, 0.64, r) * (1 - smooth(0.84, 0.9, r));
    const skirt = smooth(0.84, 1, r);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * PI2;
      // 0 in the notch between two blocks, 1 along the middle of each.
      const crown = Math.abs(Math.sin((a * lobes) / 2));
      const lappet = Math.abs(Math.sin(a * lobes));
      const rr = R * r * (1 - 0.1 * skirt * (1 - lappet ** 0.6) - 0.02 * block * (1 - crown));
      const y = H * (h + 0.13 * block * (crown ** 0.5 - 0.6));
      let c = mixRgb(cBell, cRim, skirt);
      c = scaleRgb(
        c,
        1 - 0.6 * block * (1 - crown) ** 2 - 0.5 * smooth(0.06, 0, Math.abs(r - 0.56)),
      );
      // Fine canals fan across the disc.
      c = scaleRgb(
        c,
        1 - 0.22 * smooth(0.15, 0.4, r) * (1 - skirt) * (0.5 + 0.5 * Math.cos(a * lobes * 2)),
      );
      const light =
        glow *
        (0.035 + 0.3 * block * (1 - crown) ** 3 + 0.3 * smooth(0.9, 1, r) * (1 - lappet) ** 2);
      row.push(b.vertex([Math.cos(a) * rr, y, Math.sin(a) * rr], c, [r ** 1.6, 0, light]));
    }
    if (k)
      for (let j = 0; j < sides; j++) {
        const n = (j + 1) % sides;
        b.tri(prev[j]!, prev[n]!, row[j]!);
        b.tri(prev[n]!, row[n]!, row[j]!);
      }
    prev = row;
  });

  const step = detail === 0 ? 2 : 1;
  for (let i = 0; i < lobes; i += step) {
    const a = (i / lobes) * PI2;
    const long = i === 0;
    const len = R * (long ? 3.6 : 1.5 + 1.1 * hashed(i + 1));
    const flare = long ? 0.1 : 0.28 + 0.3 * hashed(i + 7);
    const path: V3[] = [];
    for (let k = 0; k <= 10; k++) {
      const u = k / 10;
      // Out over the rim in one easy arch, then down and in behind the bell, each with its own bend.
      const arch = Math.sin(Math.PI * Math.min(1, u * 1.15) ** 0.62);
      const out = R * (0.8 + flare * arch * 1.15 - 0.12 * u);
      const turn = a + 0.4 * u * u * (hashed(i + 3) - 0.5) + 0.09 * Math.sin(u * 7 + i * 1.9) * u;
      const y = H * (0.2 + 0.32 * Math.sin(Math.PI * Math.min(1, u * 3.2))) - len * u ** 1.7;
      path.push([Math.cos(turn) * out, y, Math.sin(turn) * out]);
    }
    b.sweep({
      path,
      rings: [12, 18, 28][detail]!,
      sides: detail === 0 ? 3 : 5,
      radius: (t) => R * (long ? 0.034 : 0.027) * (1 - 0.8 * t) + R * 0.002,
      color: (t) => mixRgb(cTent, cRim, 0.55 * t),
      // The root moves with the rim; the rest lags and trails.
      anim: (t) => [0.75 * (1 - 0.7 * t), t, glow * (0.03 + 0.1 * smooth(0.5, 1, t))],
    });
  }
  return b.toGeometry();
}

export function buildMedusa(look: Look, size: number, detail: 0 | 1 | 2): THREE.BufferGeometry {
  if (num(look, 'crown', 0) > 0) return buildCrown(look, size, detail);
  const R = size / 2;
  const H = num(look, 'H', 0.7) * R;
  const cBell = col(look, 'cBell', 0xc7d9e6);
  const cRim = col(look, 'cRim', 0xa9c2d6);
  const cCanal = col(look, 'cCanal', 0x8fa8be);
  const cGonad = col(look, 'cGonad', 0xd98a6b);
  const cArm = col(look, 'cArm', 0xd9c3b3);
  const cTent = col(look, 'cTent', 0xd9d2cc);
  const canals = num(look, 'canals', 8);
  const lobes = num(look, 'lobes', 16);
  const arms = num(look, 'arms', 4);
  const armLen = num(look, 'armLen', 1.1) * R;
  const tentN = Math.round(num(look, 'tent', 16) * [0.45, 0.75, 1][detail]!);
  const tentLen = num(look, 'tentLen', 1.8) * R;
  const glowRim = num(look, 'glowRim', 0);
  const gonadRing = num(look, 'gonad', 1);
  const sides = [12, 18, 28][detail]!;
  const rings = [7, 10, 14][detail]!;
  const b = new Builder();

  // Bell.
  const bellPath: V3[] = [];
  for (let k = 0; k < rings; k++) {
    const th = (Math.PI / 2) * (k / (rings - 1));
    bellPath.push([0, H * Math.cos(th) * 0.98, 0]);
  }
  const rProf = (t: number): number =>
    R * Math.sin((Math.PI / 2) * t) * (1 + 0.05 * Math.sin(Math.PI * t));
  b.sweep({
    path: bellPath,
    rings,
    sides,
    up: [0, 0, 1],
    radius: (t, ang) => {
      const lob = t > 0.93 ? 0.05 * Math.cos(ang * lobes) : 0;
      return rProf(t) * (1 + lob);
    },
    color: (t, _s, _c, p) => {
      const ang = Math.atan2(p[2], p[0]);
      const can = Math.pow(Math.abs(Math.cos((ang * canals) / 2)), 40) * smooth(0.15, 0.6, t);
      let c = mixRgb(cBell, cRim, smooth(0.65, 1, t));
      c = mixRgb(c, cCanal, can * 0.75);
      return scaleRgb(c, 0.94 + 0.12 * Math.sin(ang * 3 + t * 5));
    },
    anim: (t) => [Math.pow(t, 1.25), 0, t > 0.9 ? glowRim : 0],
  });
  // Subumbrella / gonad ring seen through the bell.
  if (gonadRing > 0) {
    const gp: V3[] = [];
    for (let k = 0; k < 6; k++) gp.push([0, H * 0.75 * Math.cos((Math.PI / 2) * (k / 5)), 0]);
    b.sweep({
      path: gp,
      rings: 6,
      sides: Math.max(8, sides / 2),
      up: [0, 0, 1],
      radius: (t) => R * 0.62 * Math.sin((Math.PI / 2) * t) + 1e-4,
      color: (t) => mixRgb(cBell, cGonad, smooth(0.3, 0.8, t)),
      anim: (t) => [Math.pow(t, 1.2) * 0.8, 0, 0.35 * glowRim],
    });
  }
  // Oral arms.
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + 0.4;
    const path: V3[] = [];
    for (let k = 0; k <= 4; k++) {
      const u = k / 4;
      path.push([
        Math.cos(a) * R * 0.14 * (1 + u * 1.2) + Math.sin(u * 5 + i) * R * 0.04,
        H * 0.1 - u * armLen,
        Math.sin(a) * R * 0.14 * (1 + u * 1.2) + Math.cos(u * 4 + i) * R * 0.04,
      ]);
    }
    b.sweep({
      path,
      rings: [6, 9, 12][detail]!,
      sides: 5,
      radius: (t) => R * 0.085 * (0.55 + 0.45 * Math.abs(Math.sin(t * 14 + i))) * (1 - 0.5 * t),
      color: (t) => scaleRgb(cArm, 0.85 + 0.25 * t),
      anim: (t) => [0.15, Math.min(1, t * 1.2), 0],
      caps: true,
    });
  }
  // Marginal tentacles.
  for (let i = 0; i < tentN; i++) {
    const a = (i / tentN) * Math.PI * 2;
    const len = tentLen * (0.75 + 0.5 * Math.abs(Math.sin(i * 2.3)));
    const path: V3[] = [];
    for (let k = 0; k <= 4; k++) {
      const u = k / 4;
      path.push([
        Math.cos(a) * R * (0.98 - 0.05 * u) + Math.sin(u * 5 + i) * len * 0.05 * u,
        -len * u,
        Math.sin(a) * R * (0.98 - 0.05 * u) + Math.cos(u * 4 + i * 1.7) * len * 0.05 * u,
      ]);
    }
    b.sweep({
      path,
      rings: [5, 7, 10][detail]!,
      sides: 3,
      radius: (t) => R * 0.018 * (1 - 0.75 * t) + 1e-4,
      color: (t) => scaleRgb(cTent, 0.9 + 0.3 * (1 - t)),
      anim: (t) => [0.05, Math.max(0.1, t), glowRim * t * t],
    });
  }
  return b.toGeometry();
}

export function buildComb(look: Look, size: number, detail: 0 | 1 | 2): THREE.BufferGeometry {
  const H = size / 2;
  const R = H * num(look, 'W', 0.6);
  const cBody = col(look, 'cBody', 0xb9d6e4);
  const cGut = col(look, 'cGut', 0xe7f4fa);
  const sides = [16, 24, 32][detail]!;
  const rings = [10, 14, 20][detail]!;
  const b = new Builder();
  // Outline from mouth (0) to crown (1): egg-shaped, flattened, drawn in above the lobes.
  const prof = (t: number): number =>
    Math.pow(Math.sin(Math.PI * (0.13 + 0.86 * t)), 0.72) * (0.78 + 0.22 * smooth(0, 0.55, t));
  const y = (t: number): number => H * (-0.62 + 1.6 * t);
  const path: V3[] = [];
  for (let k = 0; k < rings; k++) path.push([0, y(k / (rings - 1)), 0]);
  b.sweep({
    path,
    rings,
    sides,
    up: [0, 0, 1],
    radius: (t) => [prof(t) * R, prof(t) * R * 0.74],
    color: (t) => mixRgb(cBody, cGut, 0.25 * smooth(0.7, 1, t)),
    anim: (t) => [0, 0.3 * (1 - t), 0],
  });
  // The gut down the middle, the one solid thing in it.
  b.ellipsoid([0, H * 0.02, 0], [R * 0.16, H * 0.5, R * 0.09], 8, 8, cGut, [0, 0.1, 0]);
  // Eight comb rows: narrow raised ribbons, long down the lobes and short between them.
  const n = [12, 20, 30][detail]!;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const long = Math.abs(Math.cos(a)) > 0.7;
    const t0 = long ? 0.06 : 0.34;
    let prev: number[] = [];
    for (let k = 0; k <= n; k++) {
      const t = t0 + (0.95 - t0) * (k / n);
      const w = 0.05 * Math.sin(Math.PI * (0.12 + 0.76 * (k / n)));
      const row: number[] = [];
      for (const e of [-1, 0, 1]) {
        const q = a + e * w;
        const lift = e === 0 ? 1.03 : 1.006;
        row.push(
          b.vertex(
            [Math.cos(q) * prof(t) * R * lift, y(t), Math.sin(q) * prof(t) * R * 0.74 * lift],
            cBody,
            [0, 0.3 * (1 - t), e === 0 ? 1.6 : 0.6],
          ),
        );
      }
      if (k)
        for (const e of [0, 1]) {
          b.tri(prev[e]!, row[e]!, prev[e + 1]!);
          b.tri(prev[e + 1]!, row[e]!, row[e + 1]!);
        }
      prev = row;
    }
  }
  // Two broad lobes cupped round the mouth, and four little curling auricles.
  const m = [6, 9, 12][detail]!;
  for (const sd of [-1, 1]) {
    const ids: number[][] = [];
    for (let i = 0; i <= m; i++) {
      const u = i / m;
      const row: number[] = [];
      for (let j = 0; j <= m; j++) {
        const v = j / m - 0.5;
        const wide = R * 0.9 * Math.sqrt(Math.sin(Math.PI * (0.25 + 0.735 * u)));
        const out = R * (0.66 + 0.42 * Math.sin(u * 2.4) - 0.9 * v * v);
        const p: V3 = [sd * out, H * (-0.12 - 0.98 * u + 0.35 * u * v * v * 4), wide * v * 2 * 0.8];
        row.push(b.vertex(p, mixRgb(cBody, cGut, 0.55 * u), [0, 0.35 + 0.65 * u, 0]));
      }
      ids.push(row);
    }
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        b.tri(ids[i]![j]!, ids[i + 1]![j]!, ids[i]![j + 1]!);
        b.tri(ids[i]![j + 1]!, ids[i + 1]![j]!, ids[i + 1]![j + 1]!);
      }
    for (const f of [-1, 1])
      b.sweep({
        path: [
          [sd * R * 0.25, -H * 0.5, f * R * 0.42],
          [sd * R * 0.3, -H * 0.75, f * R * 0.62],
          [sd * R * 0.22, -H * 0.98, f * R * 0.5],
        ],
        rings: 7,
        sides: 5,
        radius: (t) => R * 0.05 * (1 - 0.7 * t),
        color: cGut,
        anim: (t) => [0, 0.5 + 0.5 * t, 0.12],
      });
  }
  return b.toGeometry();
}

const hashed = (i: number): number => Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;

export function buildSiphonophore(
  look: Look,
  size: number,
  detail: 0 | 1 | 2,
): THREE.BufferGeometry {
  const L = size;
  const cNect = col(look, 'cNect', 0xd9ecf2);
  const cEdge = col(look, 'cEdge', 0xff9a6b);
  const cZooid = col(look, 'cZooid', 0xff6f3c);
  const cFloat = col(look, 'cFloat', 0xffc2a8);
  const pairs = [5, 8, 10][detail]!;
  const zooids = [6, 10, 16][detail]!;
  const b = new Builder();
  // Sinuous stem hanging from the float at +Y.
  const stem: V3[] = [];
  const N = 12;
  for (let k = 0; k <= N; k++) {
    const u = k / N;
    stem.push([Math.sin(u * 9) * L * 0.06 * u, L * (0.5 - u), Math.cos(u * 7.5) * L * 0.06 * u]);
  }
  const at = (u: number): V3 => curvePoint(stem, u);
  b.sweep({
    path: stem,
    rings: [14, 24, 36][detail]!,
    sides: 4,
    radius: (t) => L * 0.006 * (1 + 0.5 * t) + 1e-4,
    color: (t) => mixRgb(cEdge, cNect, 1 - t),
    anim: (t) => [t, 0, 0],
  });
  // Gas float.
  {
    const p = at(0);
    b.ellipsoid(
      [p[0], p[1] + L * 0.012, p[2]],
      [L * 0.02, L * 0.04, L * 0.02],
      8,
      6,
      cFloat,
      [0, 0, 0],
    );
  }
  // Swimming bells (nectophores): clear cups in two rows, opening outward, each with a red mouth.
  for (let i = 0; i < pairs; i++) {
    const u = 0.05 + (i / pairs) * 0.32;
    for (const sd of [-1, 1]) {
      const p = at(u + (sd > 0 ? 0.016 : 0));
      const big = 0.65 + 0.35 * smooth(0, 0.5, i / pairs);
      b.sweep({
        path: [
          [p[0], p[1] + L * 0.004, p[2]],
          [p[0] + sd * L * 0.02 * big, p[1] - L * 0.004, p[2]],
          [p[0] + sd * L * 0.044 * big, p[1] - L * 0.022 * big, p[2]],
        ],
        rings: 7,
        sides: 8,
        radius: (t) =>
          L *
          0.0185 *
          big *
          (t < 0.55 ? 0.35 + 1.18 * Math.sqrt(t / 0.55) * 0.55 : 1 - 1.05 * (t - 0.55) ** 1.5),
        color: (t) => mixRgb(cNect, cEdge, 0.9 * smooth(0.84, 1, t) + 0.5 * smooth(0.12, 0, t)),
        anim: (t) => [u, 0.8, 0.25 * smooth(0.8, 1, t)],
      });
    }
  }
  // Feeding polyps and bracts, with a few trailing tentacles.
  for (let i = 0; i < zooids; i++) {
    const u = 0.38 + (i / zooids) * 0.6;
    const p = at(u);
    const a = i * 2.4;
    const off: V3 = [p[0] + Math.cos(a) * L * 0.014, p[1], p[2] + Math.sin(a) * L * 0.014];
    b.ellipsoid(off, [L * 0.011, L * 0.02, L * 0.011], 6, 5, cZooid, [u, 0.4, 0]);
    b.ellipsoid(
      [p[0] - Math.cos(a) * L * 0.012, p[1] + L * 0.01, p[2] - Math.sin(a) * L * 0.012],
      [L * 0.008, L * 0.016, L * 0.008],
      5,
      4,
      mixRgb(cNect, [1, 1, 1], 0.3),
      [u, 0.3, 0],
    );
    if (i % 2 === 0) {
      const path: V3[] = [];
      for (let k = 0; k <= 3; k++) {
        const w = k / 3;
        path.push([
          off[0] + Math.sin(w * 6 + i) * L * 0.02,
          off[1] - L * (0.16 + 0.2 * hashed(i)) * w,
          off[2] + Math.cos(w * 5 + i) * L * 0.02,
        ]);
      }
      b.sweep({
        path,
        rings: [4, 6, 9][detail]!,
        sides: 3,
        radius: () => L * 0.0022,
        color: (t) => mixRgb(cZooid, cNect, t),
        anim: [lerp(u, 1, 0.3), 1, 0],
      });
    }
  }
  return b.toGeometry();
}
