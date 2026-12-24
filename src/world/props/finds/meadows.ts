/** Fields of living things: coral thickets, sea pens, squid eggs, drift kelp, hadal grazers. */

import * as THREE from 'three';
import { boxCH, smooth } from '../geo/shared.js';
import {
  S,
  SurfaceBin,
  brokenBlock,
  fbm3,
  mod,
  trs,
  tube,
  v3,
  type FindContext,
  type Surface,
} from './kit.js';
import {
  anemone,
  crinoid,
  glassSponge,
  seaPig,
  squatLobster,
  stalkedCrinoid,
  stonyCoral,
  tubeworms,
} from './life.js';
import { blob, box, cone, noise2, sculpt, type Prim } from './sculpt.js';
import { crowd, limbs, perches, seat } from './surface.js';

const PI2 = Math.PI * 2;
const C = (hex: number): THREE.Color => new THREE.Color(hex);

// ------------------------------------------------------------ Blake Plateau

/** The dome a reef leaves under itself: its own dead branches, packed with mud. */
function rubbleDome(
  c: FindContext,
  W: number,
  D: number,
  H: number,
  reach: number,
  hill = false,
): THREE.BufferGeometry {
  const { ground, seed, rnd } = c;
  const y0 = ground(0, 0);
  const o: Prim[] = hill
    ? // A hill, not a dome: a wide apron, a crooked crest along it and spurs running off.
      [
        blob([0, y0 - H * 0.3, 0], W * 0.52, H * 0.72, D * 0.52, 0.6),
        blob([-W * 0.12, y0 + H * 0.12, D * 0.02], W * 0.24, H * 0.86, D * 0.2, 1.3),
        blob([W * 0.11, y0 + H * 0.05, -D * 0.09], W * 0.21, H * 0.72, D * 0.19, 1.3),
        blob([W * 0.29, y0 - H * 0.05, D * 0.05], W * 0.14, H * 0.52, D * 0.15, 1.1),
        blob([-W * 0.2, y0 - H * 0.1, D * 0.25], W * 0.12, H * 0.5, D * 0.18, 1),
      ]
    : [blob([0, y0 - H * 0.15, 0], W * 0.5, H * 1.02, D * 0.5, 0.5)];
  for (let i = 0; i < (hill ? 0 : 9); i++) {
    const a = i * 2.4;
    const q = 0.25 + rnd() * 0.45;
    const x = Math.cos(a) * W * 0.5 * q;
    const z = Math.sin(a) * D * 0.5 * q;
    o.push(blob([x, ground(x, z) + H * 0.5 * (1 - q), z], W * 0.13, H * 0.42, D * 0.15, 0.7));
  }
  const g = sculpt(o, {
    min: [-W * 0.62, y0 - H - 1.2, -D * 0.62],
    max: [W * 0.62, y0 + H * 1.5, D * 0.62],
    cell: Math.max(0.13, W / (c.detail > 0.6 ? 90 : 55)),
    displace: (x, y, z) =>
      (hill ? 0.5 * (noise2(x / 1.9, y / 1.9, z / 1.9, seed ^ 8) - 0.5) : 0) +
      0.34 * (noise2(x / 0.8, y / 0.8, z / 0.8, seed) - 0.5) +
      0.34 * (noise2(x / 0.3, y / 0.3, z / 0.3, seed ^ 3) - 0.5),
    amp: hill ? 0.5 : 0.3,
    floor: (x, z) => ground(x, z) - 0.4,
  });
  // A heap of sticks is mottled as finely as the sticks are thick.
  const mottle = hill ? 5.5 : 1.7;
  const dark = C(0x17130f);
  const pale = C(0x6d6557);
  const live = alive(c, H, reach);
  c.big.add(
    g.clone(),
    mod(S.coralDead, { color: 0x3b3329, relief: 0.06, freq: 9, worn: 0.7 }),
    undefined,
    (x, y, z, k) => {
      k.lerp(dark, smooth(0.35, 0.65, noise2(x * mottle, y * mottle, z * mottle, seed ^ 9)));
      // Snapped branch ends show pale through the mud.
      k.lerp(pale, 0.7 * smooth(0.62, 0.72, noise2(x * 7, y * 7, z * 7, seed ^ 2)));
      // Under a living canopy the framework is in shade.
      k.multiplyScalar(1 - 0.55 * smooth(-0.05, 0.12, live(x, y, z)));
    },
  );
  c.solids.push(boxCH(0, y0 + H * 0.4, 0, W * 0.34, H * 0.5, D * 0.34));
  return g;
}

/** Where the reef is alive, > 0: the crest and the shoulders that face the current. */
const alive =
  ({ ground, seed }: FindContext, H: number, reach: number) =>
  (x: number, y: number, z: number): number =>
    noise2(x * 0.32, 2, z * 0.32, seed ^ 0x44) * 0.8 + ((y - ground(x, z)) / H) * 0.5 - 1 + reach;

function thicket(
  c: FindContext,
  cover: number,
  dome: THREE.BufferGeometry,
  H: number,
  reach: number,
): void {
  const { rnd, seed } = c;
  const live = alive(c, H, reach);
  const kinds = c.detail > 0.6 ? 4 : 2;
  // Each fork doubles a bush; only High can afford the last one everywhere.
  const depth = c.detail > 0.9 ? 3 : 2;
  const bushes = Array.from({ length: kinds }, (_, i) =>
    stonyCoral(1, seed + i, depth, rnd).geometry()!,
  );
  const lists: THREE.Matrix4[][] = bushes.map(() => []);
  const tints: THREE.Color[][] = bushes.map(() => []);
  const spots = perches(
    dome,
    Math.round(cover * c.detail),
    0.52,
    rnd,
    (p, n) => n.y > 0.05 && live(p.x, p.y, p.z) > 0,
  );
  spots.forEach((q, i) => {
    const k = i % kinds;
    lists[k]!.push(seat(q, 0.8 + rnd() * 0.65, rnd() * PI2, 0.35, 0.1));
    // Mostly white; here and there an orange colony.
    tints[k]!.push(rnd() < 0.1 ? C(0xffb27a) : new THREE.Color().setScalar(0.85 + rnd() * 0.3));
  });
  bushes.forEach((g, i) => {
    const m = crowd(`thicket-${i}`, g, lists[i]!, tints[i]!);
    if (!m) return;
    m.userData.noShadow = true;
    c.extra.push(m);
  });
}

function coralThicket(c: FindContext): void {
  const { rnd } = c;
  const [W, D, H] = c.dims;
  const dome = rubbleDome(c, W, D, H, 0.72);
  thicket(c, Math.min(270, W * D * 1.9), dome, H, 0.72);
  const top = perches(
    dome,
    24,
    0.9,
    rnd,
    (p, n) => n.y > 0.4 && p.y > c.ground(p.x, p.z) + H * 0.35,
  );
  top.forEach((q, i) => {
    if (i % 3 === 0)
      squatLobster(c.fine, seat(q, 1, rnd() * PI2, 0.9).multiply(trs(0, 0.45, 0)), 0.08, 0xd9774a);
    else if (i % 3 === 1)
      crinoid(c.fine, seat(q, 1, rnd() * PI2, 0.9).multiply(trs(0, 0.35, 0)), 0.24, rnd, 0xd8b23a);
    else glassSponge(c.fine, seat(q, 1, rnd() * PI2, 0.8), 0.5 + rnd() * 0.4, rnd);
  });
}

/** A coral hill: broken dead branches heaped by the reefs before, capped with living white coral. */
function agedMound(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const [W, D, H] = c.dims;
  const dome = rubbleDome(c, W, D, H, 0, true);
  const height = (p: THREE.Vector3): number => (p.y - ground(p.x, p.z)) / H;
  // One set of bushes does for both: white and standing on the crest, brown and toppled below.
  const kinds = c.detail > 0.6 ? 3 : 2;
  const bushes = Array.from({ length: kinds }, (_, i) =>
    stonyCoral(1, seed + i, c.detail > 0.9 ? 3 : 2, rnd).geometry()!,
  );
  const lists: THREE.Matrix4[][] = bushes.map(() => []);
  const tints: THREE.Color[][] = bushes.map(() => []);
  const edge = (p: THREE.Vector3): number =>
    height(p) - 0.56 - 0.35 * (noise2(p.x * 0.45, 2, p.z * 0.45, seed ^ 0x44) - 0.5);
  // The big neighbours stand several to a view: fewer, larger bushes.
  const crowded = W > 15;
  const area = crowded ? 0.62 : 1;
  const grown = crowded ? 1.4 : 1;
  perches(
    dome,
    Math.round(125 * area * c.detail),
    0.44,
    rnd,
    (p, n) => n.y > 0 && edge(p) > 0,
  ).forEach((q, i) => {
    lists[i % kinds]!.push(seat(q, grown * (0.75 + rnd() * 0.75), rnd() * PI2, 0.4, 0.1));
    tints[i % kinds]!.push(
      rnd() < 0.06 ? C(0xffb27a) : new THREE.Color().setScalar(0.9 + rnd() * 0.25),
    );
  });
  perches(
    dome,
    Math.round(210 * area * c.detail),
    0.22,
    rnd,
    (p, n) => n.y > 0.1 && edge(p) < 0.04,
  ).forEach((q, i) => {
    const s = grown * (0.4 + rnd() * 0.55);
    lists[i % kinds]!.push(
      seat(q, 1, rnd() * PI2, 0.5, -0.04).multiply(
        trs(0, 0, 0, 1.2 + rnd() * 0.7, rnd() * PI2, 0, s, s, s),
      ),
    );
    tints[i % kinds]!.push(C(0xb8a07c).multiplyScalar(0.6 + rnd() * 0.7));
  });
  bushes.forEach((g, i) => {
    const m = crowd(`hill-coral-${i}`, g, lists[i]!, tints[i]!);
    if (!m) return;
    m.userData.noShadow = true;
    c.extra.push(m);
  });
  perches(dome, 9, 1.5, rnd, (p, n) => n.y > 0.4 && height(p) > 0.2).forEach((q, i) => {
    if (i % 2) glassSponge(c.fine, seat(q, 1, rnd() * PI2, 0.95, 0.05), 0.5 + rnd() * 0.4, rnd);
    else stalkedCrinoid(c.fine, seat(q, 1, rnd() * PI2, 0.95), 0.7 + rnd() * 0.3, 0xd9b84a, rnd);
  });
}

/** Between the mounds: broken branches spread over sand, and whoever makes do with them. */
function rubbleApron(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const [W, D] = c.dims;
  const parts = Array.from({ length: 3 }, (_, i) => stonyCoral(1, seed + i, 2, rnd).geometry()!);
  const lists: THREE.Matrix4[][] = parts.map(() => []);
  for (let i = 0; i < Math.round(330 * c.detail); i++) {
    const a = rnd() * PI2;
    const q = rnd() ** 0.65;
    const x = Math.cos(a) * W * 0.5 * q;
    const z = Math.sin(a) * D * 0.5 * q;
    if (fbm3(x * 0.4, 1, z * 0.4, seed, 2) < 0.42) continue;
    const s = 0.16 + rnd() * 0.3;
    lists[i % 3]!.push(
      trs(x, ground(x, z) + 0.03, z, 1.2 + rnd() * 0.7, rnd() * PI2, rnd() * 2, s, s, s),
    );
  }
  parts.forEach((g, i) => {
    const n = lists[i]!.length;
    const m = crowd(
      `rubble-${i}`,
      g,
      lists[i]!,
      Array.from({ length: n }, () => C(0x8a7452).multiplyScalar(0.7 + rnd() * 0.5)),
    );
    if (m) c.extra.push(m);
  });
  // One boulder caught in the channel, alive on its upstream side.
  const y = ground(0, 0);
  const rock = sculpt(
    [
      box([0, y + 0.35, 0], 1.1, 0.7, 0.8, 0.4, 0.3, 0.3, 0.12),
      box([0.9, y + 0.1, 0.4], 0.6, 0.4, 0.5, 1, 0.2, 0.2),
    ],
    {
      min: [-1.8, y - 0.9, -1.5],
      max: [2, y + 1.6, 1.6],
      cell: 0.085,
      displace: (px, py, pz) =>
        0.24 * (noise2(px * 1.8, py * 1.8, pz * 1.8, seed) - 0.5) +
        0.1 * (noise2(px * 6, py * 6, pz * 6, seed) - 0.5),
      amp: 0.18,
    },
  );
  const spots = perches(rock, 15, 0.32, rnd, (p, n) => n.y > 0.15 && p.y > ground(p.x, p.z) + 0.25);
  c.big.add(rock, mod(S.basalt, { color: 0x4a4238, relief: 0.03, freq: 8 }));
  const bush = stonyCoral(1, seed + 9, 3, rnd).geometry()!;
  const live = crowd(
    'channel-coral',
    bush,
    spots.slice(0, 9).map((q) => seat(q, 0.4 + rnd() * 0.35, rnd() * PI2, 0.4, 0.03)),
  );
  if (live) c.extra.push(live);
  spots
    .slice(9)
    .forEach((q) => anemone(c.fine, seat(q, 1, 0, 0.3), 0.08 + rnd() * 0.06, 0xe39a6a, rnd));
  squatLobster(c.fine, trs(-1.5, ground(-1.5, 0.9), 0.9, 0, 2.5, 0), 0.14, 0xd9774a);
  c.solids.push(boxCH(0, y + 0.5, 0, 1.1, 0.7, 0.8));
}

// ------------------------------------------------------------ Hudson: sea pens

/** A sea pen, 1 unit tall: a fleshy quill with polyp-bearing leaves, planted in mud. */
function seaPenGeometry(): THREE.BufferGeometry {
  const b = new SurfaceBin();
  const flesh: Surface = {
    color: 0xffffff,
    rough: 0.5,
    relief: 0.004,
    freq: 40,
    worn: 0.05,
    sway: 0.09,
  };
  b.add(
    tube([v3(0, -0.1, 0), v3(0, 0.3, 0), v3(0.02, 0.7, 0), v3(0.07, 1, 0)], 0.026, 10, 6),
    flesh,
  );
  const pos: number[] = [];
  const idx: number[] = [];
  const n = 13;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const y = 0.3 + t * 0.66;
    const w = 0.2 * Math.sin((0.16 + 0.8 * t) * Math.PI) + 0.02;
    for (const s of [-1, 1]) {
      const k = pos.length / 3;
      for (let j = 0; j <= 4; j++) {
        const u = j / 4;
        const z = s * (0.02 + w * u);
        const up = y + 0.1 * u + 0.05 * u * u;
        const curl = 0.05 * Math.sin(u * 3) + 0.02 * t;
        const h = 0.052 * Math.sin(Math.min(1, u + 0.25) * Math.PI * 0.8);
        pos.push(curl, up - h, z, curl + 0.012, up + h, z);
        if (j < 4)
          idx.push(
            k + j * 2,
            k + j * 2 + 1,
            k + j * 2 + 2,
            k + j * 2 + 1,
            k + j * 2 + 3,
            k + j * 2 + 2,
          );
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, flesh);
  return b.geometry()!;
}

function seaPenField(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const [W, D] = c.dims;
  const at: THREE.Matrix4[] = [];
  const tint: THREE.Color[] = [];
  for (let i = 0; i < Math.round(170 * c.detail); i++) {
    const x = i < 5 ? (i - 2) * 0.42 : (rnd() - 0.5) * W;
    const z = i < 5 ? (i % 2) * 0.5 - 0.2 : (rnd() - 0.5) * D;
    if (i >= 5 && noise2(x * 0.35, 4, z * 0.35, seed) < 0.42) continue;
    const s = 0.32 + rnd() * 0.38;
    // All of them lean the same way: that is the current.
    at.push(
      trs(
        x,
        ground(x, z),
        z,
        0.05 * rnd(),
        0.7 + (rnd() - 0.5) * 0.5,
        -0.24 - rnd() * 0.16,
        s,
        s,
        s,
      ),
    );
    tint.push(C([0xd9654a, 0xe88f5a, 0xb8455a, 0xeac7a4][Math.floor(rnd() * 4)]!));
  }
  const m = crowd('sea-pens', seaPenGeometry(), at, tint);
  if (m) c.extra.push(m);
  for (let i = 0; i < 6; i++) {
    const x = (rnd() - 0.5) * W * 0.6;
    const z = (rnd() - 0.5) * D * 0.6;
    if (i % 2) squatLobster(c.fine, trs(x, ground(x, z), z, 0, rnd() * PI2, 0), 0.11, 0xd4693c);
    else anemone(c.fine, trs(x, ground(x, z) - 0.02, z), 0.12 + rnd() * 0.06, 0xe0b08a, rnd);
  }
}

/** Blocks come down off the canyon's walls and lie on its floor, each a small island. */
function fallenBlocks(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const o: Prim[] = [];
  for (const [x, z, s, yaw, tip] of [
    [0, 0, 1.9, 0.5, 0.24],
    [3.2, 1, 1.15, 1.4, -0.3],
    [-3, 0.9, 1.3, -0.4, 0.38],
    [1.4, 2.7, 0.6, 0.2, 0.1],
    [-1.6, 2.4, 0.5, 2, -0.2],
    [5, -0.8, 0.7, 0.9, 0.2],
  ] as const) {
    const y = ground(x, z);
    o.push(box([x, y + s * 0.36, z], s, s * 0.7, s * 0.8, yaw, 0.09, 0.05, tip));
    if (s > 0.9) c.solids.push(boxCH(x, y + s * 0.5, z, s * 0.8, s * 0.7, s * 0.7));
  }
  const y0 = ground(0, 0);
  const g = sculpt(o, {
    min: [-5.4, y0 - 2.6, -3],
    max: [6.4, y0 + 3.8, 4],
    cell: c.detail > 0.8 ? 0.115 : 0.152,
    displace: (x, y, z) =>
      0.42 * (noise2(x / 1.1, y / 0.5, z / 1.1, seed) - 0.5) +
      0.22 * (noise2(x / 0.35, y / 0.14, z / 0.35, seed ^ 2) - 0.5),
    amp: 0.32,
    floor: (x, z) => ground(x, z) - 0.4,
  });
  const spots = perches(g, 60, 0.34, rnd, (p, n) => p.y > ground(p.x, p.z) + 0.3 && n.y > -0.4);
  c.big.add(
    g,
    mod(S.basalt, { color: 0x5a5245, relief: -0.05, freq: 5, worn: 0.45 }),
    undefined,
    (x, y, z, k) => k.multiplyScalar(0.6 + 0.8 * noise2(x * 0.5, y * 5, z * 0.5, seed)),
  );
  spots.forEach((q, i) => {
    // Sponges and feathers grow up toward the current, whatever they are rooted on.
    const upright = i % 9 === 0 || i % 7 === 0;
    const at = seat(q, 1, rnd() * PI2, upright ? 0.93 : 0.1, upright ? 0.05 : 0);
    if (i % 9 === 0) glassSponge(c.fine, at, 0.4 + rnd() * 0.3, rnd);
    else if (i % 7 === 0) crinoid(c.fine, at, 0.2, rnd, 0xd9a83c);
    else anemone(c.fine, at, 0.06 + rnd() * 0.09, rnd() < 0.5 ? 0xe2cdb8 : 0xcf7f52, rnd);
  });
}

// ------------------------------------------------------------ Monterey: kelp and squid eggs

/** Giant kelp torn loose by a storm and carried down the canyon, among a bed of squid egg cases. */
function driftKelp(c: FindContext): void {
  const { rnd, ground } = c;
  const y0 = ground(0, 0);
  const green: Surface = {
    color: 0x6a5218,
    rough: 0.38,
    relief: 0.006,
    freq: 24,
    worn: 0.12,
    sway: 0.03,
  };
  // The holdfast: a knot of roots still gripping the stone it was torn up with.
  const roots: THREE.Vector3[][] = [];
  for (let i = 0; i < 40; i++) {
    const a = rnd() * PI2;
    const e = rnd() * 1.4;
    const r = 0.32 + rnd() * 0.18;
    const end = v3(Math.cos(a) * r, 0.42 - Math.sin(e) * 0.42, Math.sin(a) * r);
    roots.push([
      v3(0, 0.42, 0),
      end
        .clone()
        .multiplyScalar(0.55)
        .add(v3(0, 0.2, 0)),
      end,
    ]);
  }
  const hold = trs(-1.5, y0 + 0.08, 0.35, 0.7, 0.4, 0.9);
  for (const r of roots)
    c.big.add(tube(r, 0.02, 7, 5), mod(green, { color: 0x4a3312, sway: 0 }), hold);
  // Stipes trail off down-slope; every blade hangs from its own gas bladder.
  const pos: number[] = [];
  const idx: number[] = [];
  const blade = (p: THREE.Vector3, dir: THREE.Vector3, l: number, w: number): void => {
    const side = new THREE.Vector3().crossVectors(dir, v3(0, 1, 0)).normalize();
    const k = pos.length / 3;
    const n = 7;
    const ph = rnd() * 9;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const q = p.clone().addScaledVector(dir, l * t);
      q.y = Math.max(
        ground(q.x, q.z) + 0.02,
        q.y + 0.1 * Math.sin(t * 5 + ph) * (1 - t * 0.4) - t * t * 0.3 * l,
      );
      const hw = w * Math.sin(Math.min(1, t * 1.6 + 0.12) * Math.PI * 0.55) * (1 - t ** 3 * 0.9);
      for (const s of [-1, 0, 1]) {
        const ruffle = s * 0.035 * Math.sin(t * 22 + ph + s);
        pos.push(
          q.x + side.x * hw * s,
          q.y + Math.abs(ruffle) + (s ? 0.012 : 0),
          q.z + side.z * hw * s,
        );
      }
      if (i < n)
        for (const o of [0, 1]) {
          const a = k + i * 3 + o;
          idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
        }
    }
  };
  for (let i = 0; i < 8; i++) {
    const yaw = -0.35 + (i / 7) * 0.8;
    const pts: THREE.Vector3[] = [];
    const len = 4 + rnd() * 2.6;
    for (let k = 0; k <= 9; k++) {
      const t = k / 9;
      const x = -1.2 + Math.cos(yaw) * len * t + 0.2 * Math.sin(t * 6 + i);
      const z = 0.3 + Math.sin(yaw) * len * t + 0.25 * Math.sin(t * 5 + i * 2);
      pts.push(
        v3(
          x,
          ground(x, z) +
            0.05 +
            0.75 * Math.sin(t * Math.PI) ** 1.5 * (0.35 + rnd() * 0.15) * (i % 3 ? 1 : 2.1),
          z,
        ),
      );
    }
    c.big.add(tube(pts, 0.013, 46, 5), green);
    const curve = new THREE.CatmullRomCurve3(pts);
    const n = Math.round(17 * c.detail);
    for (let k = 1; k < n; k++) {
      const p = curve.getPointAt(k / n);
      const a = yaw + (k % 2 ? 1 : -1) * (0.7 + rnd() * 0.6);
      const d = v3(Math.cos(a), 0.12, Math.sin(a)).normalize();
      c.fine.add(
        new THREE.SphereGeometry(0.034, 8, 6).scale(1.7, 1, 1),
        green,
        trs(p.x + d.x * 0.05, p.y, p.z + d.z * 0.05, 0, -a, 0),
      );
      blade(p.clone().addScaledVector(d, 0.1), d, 0.5 + rnd() * 0.4, 0.075);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const gold = C(0xa27a22);
  c.big.add(g, green, undefined, (x, _y, z, k) => k.lerp(gold, 0.7 * fbm3(x * 2, 1, z * 2, 5, 2)));
  // Market squid lay on this sand: white fingers in mops, each holding hundreds of eggs.
  const mop = new SurfaceBin();
  const jelly: Surface = {
    color: 0xf3efe2,
    rough: 0.18,
    relief: 0.002,
    freq: 60,
    worn: 0.05,
    sway: 0.12,
  };
  for (let i = 0; i < 30; i++) {
    const a = i * 2.4;
    const q = 0.1 * Math.sqrt(i / 30);
    const lean = 0.2 + q * 8;
    const l = 0.1 + rnd() * 0.07;
    const p = v3(Math.cos(a) * q * 0.7, 0, Math.sin(a) * q * 0.7);
    const e = p.clone().add(v3(Math.cos(a) * l * lean * 0.7, l, Math.sin(a) * l * lean * 0.7));
    mop.add(
      limbs(
        [
          [p, p.clone().lerp(e, 0.4), 0.004, 0.011],
          [p.clone().lerp(e, 0.4), e, 0.011, 0.004],
        ],
        5,
      ),
      jelly,
    );
  }
  const mops: THREE.Matrix4[] = [];
  for (let i = 0; i < Math.round(120 * c.detail); i++) {
    const a = rnd() * PI2;
    const q = 0.6 + rnd() ** 0.7 * 5;
    const x = 0.8 + Math.cos(a) * q;
    const z = 1.5 + Math.sin(a) * q * 0.7;
    if (noise2(x * 0.5, 3, z * 0.5, 11) < 0.45) continue;
    const s = 0.9 + rnd() * 0.9;
    mops.push(trs(x, ground(x, z), z, 0, rnd() * PI2, 0, s, s, s));
  }
  const m = crowd('squid-eggs', mop.geometry()!, mops);
  if (m) c.extra.push(m);
}

// ------------------------------------------------------------ Challenger Deep

/** Sea cucumbers walking the mud in a loose herd, each with its own trail behind it. */
function seaPigHerd(c: FindContext): void {
  const { rnd, ground } = c;
  const b = new SurfaceBin();
  seaPig(b, new THREE.Matrix4(), 1, rnd);
  const g = b.geometry()!;
  const at: THREE.Matrix4[] = [];
  for (let i = 0; i < Math.round(26 * c.detail) + 5; i++) {
    const near = [
      [0, 0],
      [0.42, 0.28],
      [-0.46, 0.2],
      [0.1, 0.62],
      [-0.3, -0.42],
    ][i];
    const a = rnd() * PI2;
    const q = 0.8 + rnd() * 3.4;
    const x = near ? near[0]! : Math.cos(a) * q;
    const z = near ? near[1]! : Math.sin(a) * q;
    // They face up-current, near enough together.
    const s = 0.2 + rnd() * 0.12;
    at.push(trs(x, ground(x, z), z, 0, 0.5 + (rnd() - 0.5) * 1.3, 0, s, s, s));
  }
  const m = crowd('sea-pigs', g, at);
  if (m) c.extra.push(m);
}

/** Xenophyophores: single cells the size of a fist, folded like paper, collecting mud. */
function xenophyophores(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const make = (k: number): THREE.BufferGeometry => {
    const g = sculpt([blob([0, 0.32, 0], 0.42, 0.38, 0.42, 0.1)], {
      min: [-0.7, -0.2, -0.7],
      max: [0.7, 0.95, 0.7],
      cell: c.detail > 0.8 ? 0.07 : 0.095,
      // Folded plates: ridges of a warped noise, cut deep.
      displace: (x, y, z) => {
        const n = noise2(x * 3 + k * 7, y * 3, z * 3, seed);
        return 0.42 * (0.5 - Math.min(0.5, Math.abs(n - 0.5) * 5)) - 0.05;
      },
      amp: 0.24,
    });
    const b = new SurfaceBin();
    b.add(g, { color: 0x8d7a5c, rough: 1, relief: 0.03, freq: 20, worn: 0.4 });
    return b.geometry()!;
  };
  const kinds = [make(1), make(2)];
  const lists: THREE.Matrix4[][] = kinds.map(() => []);
  for (let i = 0; i < Math.round(75 * c.detail); i++) {
    const a = i * 2.39996;
    const q = i < 3 ? i * 0.26 : 0.35 + 3.6 * Math.sqrt(i / 75) + (rnd() - 0.5) * 0.4;
    const x = Math.cos(a) * q * 1.3;
    const z = Math.sin(a) * q;
    const s = 0.13 + rnd() * 0.12;
    lists[i % 2]!.push(trs(x, ground(x, z) - 0.01, z, 0, rnd() * PI2, 0, s, s, s));
  }
  kinds.forEach((g, i) => {
    const m = crowd(`xenophyophores-${i}`, g, lists[i]!);
    if (m) c.extra.push(m);
  });
}

// ------------------------------------------------------------ Axial, Hunga

/** Ridgeia bushes on warm rock, red plumes out, scale worms and limpets between the tubes. */
function wormBush(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const y0 = ground(0, 0);
  const rock = sculpt(
    [
      box([0, y0 + 0.2, -0.2], 1.5, 0.55, 0.9, 0.2, 0.3, 0.3, 0.15),
      blob([1.2, y0 + 0.2, 0.3], 0.8, 0.5, 0.7, 0.3),
      blob([-1.3, y0 + 0.1, 0.2], 0.7, 0.55, 0.6, 0.3),
      cone([-0.4, y0, -0.7], [-0.5, y0 + 1.5, -0.8], 0.4, 0.16, 0.3),
    ],
    {
      min: [-2.4, y0 - 0.9, -1.7],
      max: [2.4, y0 + 2, 1.4],
      cell: c.detail > 0.8 ? 0.07 : 0.09,
      displace: (x, y, z) =>
        0.6 * (noise2(x * 1.9, y * 1.7, z * 1.9, seed) - 0.5) +
        0.3 * (noise2(x * 6, y * 5, z * 6, seed) - 0.5),
      amp: 0.34,
    },
  );
  const white = C(0xc9c3b4);
  const spots = perches(rock, 13, 0.5, rnd, (p, n) => n.y > 0.35 && p.y > ground(p.x, p.z) + 0.15);
  c.big.add(
    rock,
    mod(S.sulfide, { color: 0x1c1715, relief: 0.05, freq: 9 }),
    undefined,
    (x, y, z, k) => {
      // Bacterial film bleaches the rock wherever warm water seeps.
      k.multiplyScalar(0.6).lerp(
        white,
        0.25 * smooth(0.56, 0.74, noise2(x * 3.4, y * 2.2, z * 3.4, seed ^ 4)),
      );
    },
  );
  c.jobs.push(
    (function* () {
      for (let i = 0; i < spots.length; i++) {
        if (i > 0 && i % 2 === 0) yield;
        const q = spots[i]!;
        tubeworms(
          c.big,
          seat(q, 1, rnd() * PI2, 0.75),
          0.6 + rnd() * 0.55,
          i < 6 ? 17 : 10,
          rnd,
          0.24,
        );
      }
      yield;
      for (let i = 0; i < 7; i++) {
        const a = rnd() * PI2;
        const x = Math.cos(a) * 1.9;
        const z = Math.sin(a) * 1.5;
        if (i % 3 === 0) squatLobster(c.fine, trs(x, ground(x, z), z, 0, rnd() * PI2, 0), 0.12);
        else anemone(c.fine, trs(x, ground(x, z), z), 0.07, 0xe9ddcc, rnd);
      }
    })(),
  );
  c.solids.push(boxCH(0, y0 + 0.4, 0, 1.6, 0.6, 1));
}

/** The caldera floor: pumice and ash bombs dropped by the eruptions, and a seep of warm gas. */
function pumiceField(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const kinds = [0, 1, 2].map((k) => {
    const b = new SurfaceBin();
    const g = sculpt([blob([0, 0, 0], 0.5, 0.36, 0.42, 0.1)], {
      min: [-0.75, -0.65, -0.75],
      max: [0.75, 0.65, 0.75],
      cell: c.detail > 0.8 ? 0.085 : 0.115,
      displace: (x, y, z) =>
        0.3 * (noise2(x * 2 + k * 9, y * 2, z * 2, seed) - 0.5) -
        0.13 * Math.max(0, noise2(x * 7 + k, y * 7, z * 7, seed) - 0.5) * 2,
      amp: 0.24,
    });
    b.add(
      g,
      k === 2
        ? mod(S.basalt, { relief: 0.02, freq: 11 })
        : mod(S.pumice, { relief: 0.025, freq: 13 }),
    );
    return b.geometry()!;
  });
  const lists: THREE.Matrix4[][] = kinds.map(() => []);
  for (let i = 0; i < Math.round(230 * c.detail); i++) {
    const a = rnd() * PI2;
    const q = 0.7 + rnd() ** 0.6 * 9;
    const big = i < 6;
    const x = big ? [0, 2.6, -2.9, 1.2, -1.4, 4.6][i]! : Math.cos(a) * q * 1.2;
    const z = big ? [0, -0.9, -0.5, 1.9, 2, 0.8][i]! : Math.sin(a) * q;
    const s = big ? [2.5, 1.7, 1.5, 0.8, 0.7, 1.2][i]! : 0.12 + rnd() ** 2.4 * 0.9;
    lists[i % 3]!.push(
      trs(
        x,
        ground(x, z) + s * 0.2,
        z,
        (rnd() - 0.5) * 0.6,
        rnd() * PI2,
        (rnd() - 0.5) * 0.6,
        s,
        s,
        s,
      ),
    );
    if (big && s > 1)
      c.solids.push(boxCH(x, ground(x, z) + s * 0.25, z, s * 0.45, s * 0.35, s * 0.4));
  }
  kinds.forEach((g, i) => {
    const m = crowd(`pumice-${i}`, g, lists[i]!);
    if (m) c.extra.push(m);
  });
  for (let i = 0; i < 12; i++) {
    const s = 0.2 + rnd() * 0.5;
    const x = (rnd() - 0.5) * 9;
    const z = (rnd() - 0.5) * 6;
    c.fine.add(
      brokenBlock(s, s * 0.6, s, seed + i, 0.4),
      mod(S.basalt, { worn: 0.5 }),
      trs(x, ground(x, z) + s * 0.1, z, rnd(), rnd() * 6, 0),
    );
  }
}

/** Where the hull ploughed: walls of clay heaped to either side, with her plating trodden into it. */
function ploughedScar(c: FindContext): void {
  const { rnd, ground, seed } = c;
  const [L, W, H] = c.dims;
  const o: Prim[] = [];
  for (const side of [-1, 1])
    for (let i = 0; i < 64; i++) {
      const t = i / 63;
      const z = (t - 0.5) * L;
      const x = side * W * (0.36 + 0.08 * Math.sin(t * 5 + side)) + (rnd() - 0.5) * W * 0.24;
      const s = H * (0.22 + rnd() * 0.42) * (0.4 + 0.8 * Math.sin(Math.PI * Math.min(1, t + 0.12)));
      o.push(
        box(
          [x, ground(x, z) + s * 0.25, z],
          s * (0.9 + rnd() * 0.6),
          s * 0.75,
          s * (0.8 + rnd() * 0.6),
          rnd() * PI2,
          0.22,
          0.25,
          (rnd() - 0.5) * 0.9,
        ),
      );
    }
  const y0 = ground(0, 0);
  let lo = y0;
  let hi = y0;
  for (const z of [-L / 2, 0, L / 2])
    for (const x of [-W / 2, W / 2]) {
      lo = Math.min(lo, ground(x, z));
      hi = Math.max(hi, ground(x, z));
    }
  c.big.add(
    sculpt(o, {
      min: [-W * 0.75, lo - 1, -L * 0.56],
      max: [W * 0.75, hi + H * 1.7, L * 0.56],
      cell: c.detail > 0.8 ? 0.24 : 0.32,
      displace: (x, y, z) =>
        0.55 * (noise2(x / 1.3, y / 1.3, z / 1.3, seed) - 0.5) +
        0.3 * (noise2(x / 0.5, y / 0.5, z / 0.5, seed ^ 6) - 0.5),
      amp: 0.45,
      floor: (x, z) => ground(x, z) - 0.5,
    }),
    mod(S.mud, { color: 0x6b5f4c, relief: 0.05, freq: 4, worn: 0.5 }),
    undefined,
    (x, y, z, k) => k.multiplyScalar(0.65 + 0.7 * noise2(x * 0.7, y * 0.9, z * 0.7, seed ^ 0x61)),
  );
  // Torn plate and frames, bent the way she was travelling.
  for (let i = 0; i < Math.round(16 * c.detail); i++) {
    const w = 0.8 + rnd() * 2.4;
    const l = 1 + rnd() * 2.8;
    const g = new THREE.BoxGeometry(w, 0.035, l, 8, 1, 10);
    const p = g.getAttribute('position');
    const bend = (rnd() - 0.3) * 0.7;
    for (let k = 0; k < p.count; k++) {
      const [x, z] = [p.getX(k), p.getZ(k)];
      const rag =
        Math.abs(x) > w * 0.42 || Math.abs(z) > l * 0.42
          ? (fbm3(x * 3, i, z * 3, seed, 2) - 0.5) * 0.6
          : 0;
      p.setXYZ(
        k,
        x + rag,
        p.getY(k) + bend * (z / l + 0.5) ** 2 + 0.05 * Math.sin(x * 4 + i),
        z + rag,
      );
    }
    g.computeVertexNormals();
    const x = (rnd() - 0.5) * W * 0.62;
    const z = (rnd() - 0.5) * L * 0.8;
    c.big.add(
      g,
      mod(S.rust, { relief: 0.015, freq: 9 }),
      trs(x, ground(x, z) + 0.12, z, (rnd() - 0.5) * 0.5, rnd() * PI2, (rnd() - 0.5) * 0.6),
    );
  }
}

export const MEADOW_SETS = {
  'coral-thicket': coralThicket,
  'aged-mound': agedMound,
  'rubble-apron': rubbleApron,
  'sea-pens': seaPenField,
  'fallen-blocks': fallenBlocks,
  'drift-kelp': driftKelp,
  'sea-pig-herd': seaPigHerd,
  xenophyophores,
  'worm-bush': wormBush,
  'pumice-field': pumiceField,
  'ploughed-scar': ploughedScar,
};
