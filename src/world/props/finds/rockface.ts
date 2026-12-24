/**
 * Rock faces worth stopping at: bedded walls, undercut ledges and fallen blocks, sculpted as one
 * skin on whatever slope they stand on, then settled by whatever truly lives there.
 *
 * Each face is built looking down the slope: +z is out into open water, x runs along the wall.
 */

import * as THREE from 'three';
import type { Steps } from '../../../util/slices.js';
import { boxCH, smooth } from '../geo/shared.js';
import { S, brokenBlock, mod, trs, v3, type FindContext, type Surface } from './kit.js';
import {
  anemone,
  barrelSponge,
  basketStar,
  bubblegum,
  crinoid,
  glassSponge,
  seaFan,
  squatLobster,
  stalkedCrinoid,
  tubeSponges,
  whipCoral,
} from './life.js';
import { blob, box, carve, cone, noise2, sculpt, type Prim } from './sculpt.js';
import { perches, seat, type Perch } from './surface.js';

const PI2 = Math.PI * 2;
const C = (hex: number): THREE.Color => new THREE.Color(hex);

export interface FaceStyle {
  /** Beds from the foot up; each is harder (juts) or softer (cut back). */
  beds: number;
  /** How far the beds step in and out (m). */
  jut: number;
  /** Vertical joints per 10 m. */
  joints: number;
  /** Roundness of block edges (m). */
  round: number;
  /** Relief added to the skin (m) and its scale (m). */
  relief: number;
  scale: number;
  skin: Surface;
  tint: (
    x: number,
    y: number,
    z: number,
    h: number,
    bed: number,
    c: THREE.Color,
    n: THREE.Color,
  ) => void;
  /** Blocks lying at the foot. */
  blocks: number;
  /** A bed lifted into a cave shelf: height fraction, or 0. */
  cave?: number;
}

export interface Face {
  geometry: THREE.BufferGeometry;
  /** Outward ground sampler in the face's own frame. */
  ground: (x: number, z: number) => number;
  /** Face frame to prop frame. */
  to: THREE.Matrix4;
  W: number;
  H: number;
  y0: number;
}

/** Direction the seabed falls, as a turn about Y that carries +z onto it. */
export function downhill(g: (x: number, z: number) => number, r = 9): number {
  const gx = g(r, 0) - g(-r, 0);
  const gz = g(0, r) - g(0, -r);
  return Math.hypot(gx, gz) < 0.02 ? 0 : Math.atan2(-gx, -gz);
}

/** Sculpt a face `dims` = [width, depth into the slope, height]. */
export function rockFace(c: FindContext, st: FaceStyle): Face {
  const { rnd, seed } = c;
  const [W, D, H] = c.dims;
  const turn = downhill(c.ground);
  const to = new THREE.Matrix4().makeRotationY(turn);
  const cs = Math.cos(turn);
  const sn = Math.sin(turn);
  const ground = (x: number, z: number): number => c.ground(x * cs + z * sn, -x * sn + z * cs);
  const y0 = ground(0, 0);
  const o: Prim[] = [];
  const cuts: Prim[] = [];
  const bedH = H / st.beds;
  const s1 = (seed % 71) * 1.3;
  /** Which bed a point lies in: beds thicken, thin and dip along the wall. */
  const dip = 0.05 + 0.08 * noise2(1, s1, 3, 5);
  const bedAt = (x: number, y: number): number =>
    (y - y0 + x * dip + bedH * 1.5 * noise2(x * 0.05, y * 0.11, s1, 6)) / bedH;
  // Buttresses and gullies: the wall in plan, before any bed is cut into it.
  const front = (x: number): number =>
    D * 0.62 * (noise2(x * 0.13 + 3, 1, s1, 7) - 0.5) * 1.8 +
    D * 0.22 * (noise2(x * 0.42 + 9, 4, s1, 8) - 0.5) * 2 -
    D * 0.5 * (Math.abs(x) / (W / 2)) ** 3;
  const crown = (x: number): number =>
    H *
    (0.42 + 0.95 * noise2(x * 0.17, 9, s1, 3) + 0.22 * (noise2(x * 0.7, 2, s1, 4) - 0.5)) *
    (1 - smooth(0.5, 0.98, Math.abs(x) / (W / 2)));
  const face = (x: number, y: number): number => {
    const h = y - y0;
    const b = bedAt(x, y);
    const i = Math.floor(b);
    const f = b - i;
    // Each bed has its own hardness: the hard ones stand out with a square lip, the soft weather back.
    const hard = noise2(i * 3.7 + 0.5, s1, 0.5, 2);
    const next = noise2((i + 1) * 3.7 + 0.5, s1, 0.5, 2);
    const step = hard + (next - hard) * smooth(0.86, 1, f);
    // Joints: tall panels between cracks, each set a little forward or back.
    const w = 10 / st.joints;
    const u = x / w + 0.35 * noise2(x * 0.3, y * 0.35, s1, 1) + i * 0.13;
    const p = Math.floor(u);
    const e = Math.min(u - p, 1 - (u - p));
    const panel = noise2(p * 5.3, Math.floor(b / 2.3) * 2.1, s1, 9);
    return (
      front(x) -
      0.24 * h +
      st.jut * (2.6 * (step - 0.5) + 1.5 * (panel - 0.5)) -
      st.jut * 0.55 * (1 - smooth(0, 0.1, e)) * (0.4 + noise2(x, y * 0.3, s1, 4))
    );
  };
  o.push({
    d: (x, y, z) => {
      const over = y - (y0 + crown(x) + Math.max(0, -z) * 0.5);
      const out = z - face(x, y);
      // Rounded where top and front meet.
      const m = Math.max(over, out);
      const r = st.round * 2;
      const q = Math.max(r - Math.abs(over - out), 0) / r;
      return (m + q * q * r * 0.25) * 0.62;
    },
    c: [0, y0, -H],
    r: W + H,
    k: 0.3,
  });
  if (st.cave)
    for (let i = 0; i < 4; i++) {
      const x = (i / 3 - 0.5) * W * 0.5 + (rnd() - 0.5) * 2;
      cuts.push(
        carve(
          blob([x, y0 + H * st.cave * 0.8, front(x)], W * 0.1, H * (0.08 + rnd() * 0.05), D * 0.3),
          0.6,
        ),
      );
    }
  for (let i = 0; i < st.blocks; i++) {
    const x = (rnd() - 0.5) * W * 0.95;
    const z = front(x) + st.jut + 1 + rnd() ** 1.4 * D * 0.7;
    const s = (0.35 + rnd() ** 2 * 1.5) * Math.min(1.3, H / 7);
    o.push(
      box(
        [x, ground(x, z) + s * 0.3, z],
        s,
        s * (0.45 + rnd() * 0.35),
        s * (0.6 + rnd() * 0.4),
        rnd() * PI2,
        st.round * 0.6,
        0.08,
        (rnd() - 0.5) * 0.9,
      ),
    );
    if (s > 0.9) {
      const at = v3(x, ground(x, z) + s * 0.4, z).applyMatrix4(to);
      c.solids.push(boxCH(at.x, at.y, at.z, s * 0.7, s * 0.6, s * 0.7));
    }
  }
  const lo = Math.min(ground(-W / 2, D * 0.6), ground(W / 2, D * 0.6), ground(0, D * 0.7), y0);
  const cell =
    Math.max(0.12, Math.cbrt(W * D * H) / 58) * (c.detail > 0.8 ? 1 : c.detail > 0.6 ? 1.35 : 1.8);
  const r1 = st.scale;
  const geometry = sculpt([...o, ...cuts], {
    min: [-W * 0.56, lo - 1.5, -D - H],
    max: [W * 0.56, y0 + H * 1.5, D * 1.3],
    cell,
    displace: (x, y, z) =>
      st.round * 1.2 * (noise2(x / 3.1, y / 2.3, z / 3.1, seed ^ 9) - 0.5) +
      st.relief *
        (1.6 * (noise2(x / r1, y / r1 / 0.7, z / r1, seed) - 0.5) +
          1.0 * (noise2(x / r1 / 0.35, y / r1 / 0.22, z / r1 / 0.35, seed ^ 5) - 0.5)),
    amp: st.relief * 1.1 + st.round * 0.4,
    floor: (x, z) => ground(x, z) - 0.6,
  });
  const n = C(0);
  c.big.add(geometry.clone(), st.skin, undefined, (x, y, z, k) => {
    const h = (y - ground(x, z)) / H;
    st.tint(x, y, z, h, bedAt(x, y), k, n);
  });
  // Colour was worked out in the face's own frame; now turn the skin to the slope.
  const body = c.big;
  body.turnLast(to);
  for (let i = -2; i <= 2; i++) {
    const x = (i * W) / 5;
    const h = crown(x);
    const at = v3(x, y0 + h * 0.45, front(x) - D * 0.3).applyMatrix4(to);
    c.solids.push(boxCH(at.x, at.y, at.z, W * 0.11, h * 0.5, W * 0.11));
  }
  return { geometry, ground, to, W, H, y0 };
}

/** The seabed under a set as a coarse grid: sculpting asks for it a hundred thousand times. */
function landGrid(
  ground: (x: number, z: number) => number,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
): (x: number, z: number) => number {
  const N = 16;
  const h = new Float32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++)
      h[j * (N + 1) + i] = ground(x0 + ((x1 - x0) * i) / N, z0 + ((z1 - z0) * j) / N);
  return (x, z) => {
    const u = Math.min(N - 1e-3, Math.max(0, ((x - x0) / (x1 - x0)) * N));
    const v = Math.min(N - 1e-3, Math.max(0, ((z - z0) / (z1 - z0)) * N));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = j * (N + 1) + i;
    const t = u - i;
    return (
      (h[a]! * (1 - t) + h[a + 1]! * t) * (1 - v + j) +
      (h[a + N + 1]! * (1 - t) + h[a + N + 2]! * t) * (v - j)
    );
  };
}

/**
 * Canyon rock where the slope has been cut back to it: beds of uneven thickness, hard ones left
 * hanging over soft ones, broken into buttresses with chutes of mud between, its top running back
 * under the sediment it came out of and its own rubble lying below.
 */
function outcrop(c: FindContext, st: FaceStyle): Face {
  const { rnd, seed } = c;
  const [W, D, H] = c.dims;
  const turn = downhill(c.ground);
  const to = new THREE.Matrix4().makeRotationY(turn);
  const cs = Math.cos(turn);
  const sn = Math.sin(turn);
  const ground = (x: number, z: number): number => c.ground(x * cs + z * sn, -x * sn + z * cs);
  const y0 = ground(0, 0);
  const s1 = (seed % 71) * 1.3;
  const back = D * 1.05;
  const zMin = -D * 0.8 - back;
  const land = landGrid(ground, -W * 0.6, W * 0.6, zMin, D * 1.4);

  // Beds from the bottom up, no two alike.
  const tops: number[] = [];
  const hard: number[] = [];
  let at = y0 - 0.35 * H;
  for (let i = 0; at < y0 + H * 1.8; i++) {
    const tough = i % 2 === 1 ? 0.6 + 0.4 * rnd() : 0.45 * rnd();
    const t = (H / st.beds) * (tough > 0.5 ? 0.4 + 2.1 * rnd() ** 1.7 : 0.25 + 0.85 * rnd());
    tops.push((at += t));
    hard.push(tough);
  }
  const dip = (0.035 + 0.06 * rnd()) * (rnd() < 0.5 ? -1 : 1);
  const bedAt = (x: number, y: number, z = 0): number => {
    const h =
      y + x * dip + z * 0.05 + 0.5 * (noise2(x * 0.09, y * 0.1, s1, 6) - 0.5) * (H / st.beds);
    let i = 0;
    while (i < tops.length - 1 && h > tops[i]!) i++;
    const lo = i ? tops[i - 1]! : tops[0]! - 1;
    return i + Math.min(0.999, Math.max(0, (h - lo) / (tops[i]! - lo)));
  };

  // In plan: buttresses standing out, chutes between them, the ends lost in the slope.
  const chute = (x: number): number => smooth(0.56, 0.74, noise2(x * 0.19 + 2, 6, s1, 13));
  const end = (x: number): number => Math.abs(x) / (W / 2);
  const front = (x: number): number =>
    D * 0.95 * (noise2(x * 0.12 + 3, 1, s1, 7) - 0.5) * 1.6 +
    D * 0.3 * (noise2(x * 0.45 + 9, 4, s1, 8) - 0.5) * 2 -
    D * 0.75 * chute(x) -
    D * 0.55 * end(x) ** 3;
  const crown = (x: number): number =>
    H *
    (0.5 + 0.75 * noise2(x * 0.14, 9, s1, 3) + 0.2 * (noise2(x * 0.55, 2, s1, 4) - 0.5)) *
    (1 - 0.72 * chute(x)) *
    (1 - smooth(0.55, 1, end(x) + 0.25 * (noise2(x * 0.4, 5, s1, 5) - 0.5)));
  const face = (x: number, y: number): number => {
    const b = bedAt(x, y);
    const i = Math.floor(b);
    const f = b - i;
    const h0 = hard[i]!;
    const h1 = hard[Math.min(hard.length - 1, i + 1)]!;
    // A hard bed keeps its square lip; the soft one under it has been eaten away.
    const own = h0 + (h1 - h0) * smooth(0.9, 1, f);
    // How deep changes along the bed, down to nothing where the two have weathered as one.
    const eaten =
      own < 0.5 ? (0.5 - own) * 2 * smooth(0.36, 0.72, noise2(x * 0.17, i * 3.1, s1, 2)) : 0;
    // Joints belong to their bed: they rarely carry on through the next one.
    const w = (10 / st.joints) * (0.7 + 0.6 * ((i * 0.618) % 1));
    const u = x / w + 0.4 * noise2(x * 0.35, y * 0.4, s1, 1) + i * 0.37;
    const p = Math.floor(u);
    const e = Math.min(u - p, 1 - (u - p)) * w;
    const panel = noise2(p * 5.3, i * 2.1, s1, 9);
    // Here and there a block has dropped out and left its socket.
    const gone = own > 0.5 ? 1.5 * smooth(0.66, 0.7, panel) : 0;
    const worn = Math.abs(2 * f - 1) ** 5 * 0.35 * own;
    return (
      front(x) -
      0.12 * (y - y0) +
      st.jut * (1.1 * (own - 0.5) - 1.9 * eaten + 1.8 * (panel - 0.5) - gone - worn) -
      st.jut * 0.8 * own * (1 - smooth(0.02, 0.22, e)) * (0.3 + noise2(x, y * 0.3, s1, 4))
    );
  };
  const o: Prim[] = [
    {
      d: (x, y, z) => {
        const f = face(x, y);
        const behind = Math.max(0, f - z);
        const over =
          y -
          (land(x, z) +
            crown(x) * (1 - smooth(0.05 * back, back, behind)) -
            0.5 * smooth(0.6 * back, back, behind));
        const out = z - f;
        const m = Math.max(over, out);
        const r = st.round * 2;
        const q = Math.max(r - Math.abs(over - out), 0) / r;
        return (m + q * q * r * 0.25) * 0.58;
      },
      c: [0, y0, zMin / 2],
      r: W + H,
      k: 0.25,
    },
  ];
  // What has come down: slabs of the hard beds near the foot, a few rolled on down the slope.
  for (let i = 0; i < st.blocks; i++) {
    const x = (rnd() * 2 - 1) * W * 0.46;
    const z = front(x) + st.jut + 0.3 + rnd() ** 2 * D * 0.95;
    const s = (0.28 + rnd() ** 2.6 * 1.5) * Math.min(1.25, H / 7);
    const flat = 0.28 + rnd() * 0.4;
    o.push(
      box(
        [x, land(x, z) + s * flat * 0.35, z],
        s,
        s * flat,
        s * (0.5 + rnd() * 0.45),
        rnd() * PI2,
        st.round * 0.35,
        0.05,
        (rnd() - 0.5) * 1.1,
      ),
    );
    if (s > 0.9) {
      const p = v3(x, land(x, z) + s * 0.3, z).applyMatrix4(to);
      c.solids.push(boxCH(p.x, p.y, p.z, s * 0.7, s * 0.5, s * 0.7));
    }
  }
  const lo = Math.min(land(-W / 2, D), land(W / 2, D), land(0, D * 1.3), y0);
  const cell =
    Math.max(0.12, Math.cbrt(W * D * H) / 58) * (c.detail > 0.8 ? 1 : c.detail > 0.6 ? 1.35 : 1.8);
  const r1 = st.scale;
  const geometry = sculpt(o, {
    min: [-W * 0.56, lo - 1, zMin],
    max: [W * 0.56, Math.max(y0, land(0, zMin)) + H * 1.35, D * 1.35],
    cell,
    displace: (x, y, z) =>
      st.round * (noise2(x / 2.6, y / 1.4, z / 2.6, seed ^ 9) - 0.5) +
      st.relief *
        (1.5 * (noise2(x / r1, y / r1 / 0.4, z / r1, seed) - 0.5) +
          1.1 * (noise2(x / r1 / 0.35, y / r1 / 0.16, z / r1 / 0.35, seed ^ 5) - 0.5)),
    amp: st.relief * 1.2 + st.round * 0.4,
    floor: (x, z) => land(x, z) - 0.35,
  });
  const n = C(0);
  c.big.add(geometry.clone(), st.skin, undefined, (x, y, z, k) => {
    const h = y - land(x, z);
    st.tint(x, y, z, h / H, bedAt(x, y, z), k, n);
    // Mud lies against its foot and over its back.
    const drift = noise2(x * 0.7, y * 0.7, z * 0.7, 19);
    const behind = smooth(0.12, 0.6, (face(x, y) - z) / back);
    k.lerp(
      DRIFT,
      Math.max(
        1 - smooth(0.05, 0.75, h - 0.7 * (drift - 0.4)),
        behind * smooth(0.25, 0.5, drift + 0.4 * behind),
      ),
    );
  });
  c.big.turnLast(to);
  // The slope itself, heaped behind the rock, down its chutes and against its foot.
  const reach = D * 3.2;
  const gx = 56;
  const gz = 40;
  const pos = new Float32Array((gx + 1) * (gz + 1) * 3);
  const idx: number[] = [];
  const x1 = W * 0.85;
  const z0 = -D * 0.6 - reach;
  const z1 = D * 2;
  for (let j = 0; j <= gz; j++)
    for (let i = 0; i <= gx; i++) {
      const x = -x1 + (2 * x1 * i) / gx;
      const z = z0 + ((z1 - z0) * j) / gz;
      const behind = front(x) - z;
      const lump = noise2(x * 0.3, z * 0.3, s1, 27);
      const rise = crown(x) * 1.02 - 0.55;
      const up =
        behind > 0
          ? // Just under the lip of the rock, then easing back into the slope.
            rise * smooth(0.1, 2.2, behind) * (1 - smooth(0.12 * reach, reach, behind))
          : 0;
      const spill =
        (0.25 + 0.1 * H * (0.25 + 1.3 * chute(x))) *
        Math.exp(-Math.max(0, -behind) / (1.6 + 2.2 * lump));
      const rim = smooth(
        0.8,
        1,
        Math.max(Math.abs(x) / x1, (z - z1) / (z1 * 1.6) + 1, (z0 - z) / reach + 1),
      );
      const y = Math.max(up, spill * (1 - smooth(0.62, 0.95, end(x)))) * (0.75 + 0.5 * lump);
      const w = v3(x, ground(x, z) + (0.05 + y) * (1 - rim) - 0.4 * rim, z).applyMatrix4(to);
      const k = j * (gx + 1) + i;
      pos.set([w.x, w.y, w.z], k * 3);
      if (i && j) idx.push(k - gx - 2, k - 1, k, k - gx - 2, k, k - gx - 1);
    }
  const bed = new THREE.BufferGeometry();
  bed.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  bed.setIndex(idx);
  bed.computeVertexNormals();
  // The seabed shader takes a steep face for bare rock; this is mud however it lies.
  const lit = bed.getAttribute('normal');
  const m = v3(0, 0, 0);
  for (let i = 0; i < lit.count; i++) {
    m.fromBufferAttribute(lit, i);
    m.set(m.x * 0.25, Math.max(0.6, Math.abs(m.y)), m.z * 0.25).normalize();
    lit.setXYZ(i, m.x, m.y, m.z);
  }
  const mud = new THREE.Mesh(bed);
  mud.name = 'slope-mud';
  mud.userData.seabed = true;
  c.beds.push(mud);
  // Rubble too small to sculpt, thickest right under the face.
  for (let i = 0; i < Math.round(90 * c.detail); i++) {
    const x = (rnd() * 2 - 1) * W * 0.5;
    const z = front(x) + 0.2 + rnd() ** 1.7 * D * 1.1;
    const s = 0.07 + rnd() ** 3 * 0.4;
    c.fine.add(
      brokenBlock(s * (0.9 + rnd()), s * (0.4 + rnd() * 0.4), s * 1.1, seed + i, 0.4),
      mod(st.skin, { color: i % 3 ? 0x3a352d : 0x5b5243, relief: 0.02 }),
      to
        .clone()
        .multiply(
          trs(x, ground(x, z) + s * 0.08, z, (rnd() - 0.5) * 0.7, rnd() * PI2, (rnd() - 0.5) * 0.7),
        ),
    );
  }
  for (let i = -2; i <= 2; i++) {
    const x = (i * W) / 5;
    const h = crown(x);
    if (h < 1) continue;
    const p = v3(x, y0 + h * 0.45, front(x) - D * 0.4).applyMatrix4(to);
    c.solids.push(boxCH(p.x, p.y, p.z, W * 0.1, h * 0.5, W * 0.1));
  }
  return { geometry, ground, to, W, H, y0 };
}

/** Settle life on a face: each perch in the face frame, carried to the prop's. */
function settle(...of: Parameters<typeof settling>): void {
  of[0].jobs.push(settling(...of));
}

function* settling(
  c: FindContext,
  f: Face,
  count: number,
  gap: number,
  ok: (p: THREE.Vector3, n: THREE.Vector3, h: number) => boolean,
  put: (
    at: (scale: number, lift: number, sink?: number) => THREE.Matrix4,
    i: number,
    q: Perch,
  ) => void,
): Steps<void> {
  const list = perches(
    f.geometry,
    Math.round(count * Math.max(0.5, c.detail)),
    gap,
    c.rnd,
    (p, n) => p.z > -f.H * 0.6 && ok(p, n, (p.y - f.ground(p.x, p.z)) / f.H),
  );
  for (const [i, q] of list.entries()) {
    yield;
    const yaw = (c.rnd() - 0.5) * 1.1;
    put((s, lift, sink = 0.03) => f.to.clone().multiply(seat(q, s, yaw, lift, sink)), i, q);
  }
}

const facing = (_p: THREE.Vector3, n: THREE.Vector3): boolean => n.z > 0.15 || n.y > 0.5;

// ------------------------------------------------------------ Lighthouse Reef

const LIME = C(0x6a6455);
const LIME_DARK = C(0x29271f);
const PINK = C(0x48303a);
const ORANGE = C(0x64381c);
const PURPLE = C(0x322a38);
const YELLOW = C(0x6a5a2c);

const reefStyle: FaceStyle = {
  beds: 6,
  jut: 0.75,
  joints: 2.6,
  round: 0.42,
  relief: 0.34,
  scale: 1.5,
  skin: mod(S.carbonate, { relief: 0.05, freq: 3.4, worn: 0.6 }),
  blocks: 7,
  cave: 0.42,
  tint: (x, y, z, _h, _b, c) => {
    const a = noise2(x * 0.9, y * 0.9, z * 0.9, 3);
    const b = noise2(x * 1.2 + 40, y * 1.2, z * 1.2, 11);
    const d = noise2(x * 1.6, y * 1.6 + 20, z * 1.6, 17);
    c.copy(LIME).lerp(LIME_DARK, smooth(0.35, 0.65, d));
    // Encrusting sponges and coralline algae, each in its own patches.
    c.lerp(PINK, 0.8 * smooth(0.52, 0.66, a));
    c.lerp(ORANGE, 0.8 * smooth(0.6, 0.72, b));
    c.lerp(PURPLE, 0.8 * smooth(0.63, 0.67, noise2(x * 1.9, y * 1.9 + 70, z * 1.9, 23)));
    c.lerp(YELLOW, 0.8 * smooth(0.68, 0.71, d));
  },
};

/** The outer wall of the atoll: an undercut limestone cliff hung with sponges, whips and fans. */
function reefWall(c: FindContext): void {
  const { rnd } = c;
  const f = rockFace(c, reefStyle);
  settle(
    c,
    f,
    16,
    1.7,
    (p, n, h) => facing(p, n) && h > 0.12,
    (at, i) =>
      seaFan(
        c.fine,
        at(1, 0.15),
        0.9 + rnd() * 1.2,
        [0x7a3d6e, 0xb5562a, 0x8b2f3c][i % 3]!,
        rnd,
        6,
      ),
  );
  settle(
    c,
    f,
    13,
    1.5,
    (p, n, h) => n.y > 0.45 && h > 0.1 && p.z > -f.H * 0.4,
    (at, i) =>
      barrelSponge(
        c.fine,
        at(1, 0.8),
        0.5 + rnd() * 0.75,
        [0x7d3f2c, 0x8f5a4a, 0x6b4a5c][i % 3]!,
        rnd,
      ),
  );
  settle(
    c,
    f,
    14,
    1.2,
    (_p, n, h) => n.z > 0.1 && h > 0.1,
    (at, i) =>
      tubeSponges(
        c.fine,
        at(1, 0.6),
        0.45 + rnd() * 0.6,
        [0xd0a02a, 0x8a5aa0, 0xc7662c][i % 3]!,
        rnd,
      ),
  );
  settle(
    c,
    f,
    26,
    0.7,
    (_p, n, h) => n.z > 0.3 && h > 0.25,
    (at) => whipCoral(c.fine, at(1, 0.1), 0.9 + rnd() * 1.5, 0xc04a26, rnd),
  );
  settle(
    c,
    f,
    10,
    1.4,
    (_p, n, h) => n.y > 0.3 && h > 0.05,
    (at, i) => crinoid(c.fine, at(1, 0.8), 0.22 + rnd() * 0.12, rnd, i % 2 ? 0xd9a52c : 0x4a2a20),
  );
}

/** A block of the reef the size of a house, fallen from the edge above and come to rest upside down. */
function reefBlock(c: FindContext): void {
  const { rnd, seed, ground } = c;
  const [W, D, H] = c.dims;
  const y0 = ground(0, 0);
  const o: Prim[] = [
    box([0, y0 + H * 0.42, 0], W * 0.42, H * 0.46, D * 0.4, 0.35, 0.9, 0.5, 0.2),
    box([W * 0.2, y0 + H * 0.28, D * 0.16], W * 0.24, H * 0.32, D * 0.3, -0.5, 0.7, 0.6, -0.14),
    box([-W * 0.3, y0 + H * 0.2, D * 0.2], W * 0.17, H * 0.26, D * 0.24, 1.1, 0.6, 0.4, 0.25),
    box([W * 0.52, y0 + H * 0.05, D * 0.35], W * 0.13, H * 0.16, D * 0.15, 0.7, 0.4, 0.1, 0.3),
    box([-W * 0.52, y0 + H * 0.02, -D * 0.1], W * 0.1, H * 0.13, D * 0.16, 0.2, 0.4, 0.1, -0.3),
    carve(blob([-W * 0.02, y0 + H * 0.08, D * 0.5], W * 0.2, H * 0.24, D * 0.26, 0.5)),
    carve(
      cone([W * 0.2, y0 + H * 0.4, D * 0.6], [W * 0.05, y0 + H * 0.66, -D * 0.1], 0.9, 0.5, 0.4),
    ),
  ];
  const geometry = sculpt(o, {
    min: [-W * 0.75, y0 - 2.5, -D * 0.7],
    max: [W * 0.75, y0 + H * 1.15, D * 0.75],
    cell: Math.cbrt(W * D * H) / (c.detail > 0.8 ? 48 : 34),
    displace: (x, y, z) =>
      0.8 * (noise2(x / 1.7, y / 1.7, z / 1.7, seed) - 0.5) +
      0.45 * (noise2(x / 0.6, y / 0.6, z / 0.6, seed ^ 5) - 0.5),
    amp: 0.55,
    floor: (x, z) => ground(x, z) - 0.6,
  });
  const n = C(0);
  const f: Face = { geometry, ground, to: new THREE.Matrix4(), W, H, y0 };
  c.big.add(geometry.clone(), reefStyle.skin, undefined, (x, y, z, k) =>
    reefStyle.tint(x, y, z, (y - ground(x, z)) / H, 0, k, n),
  );
  c.solids.push(boxCH(0, y0 + H * 0.4, 0, W * 0.36, H * 0.4, D * 0.34));
  settle(
    c,
    f,
    12,
    1.8,
    (_p, m, h) => m.y > 0.5 && h > 0.35,
    (at, i) =>
      barrelSponge(
        c.fine,
        at(1, 0.8),
        0.6 + rnd() * 0.9,
        [0x7d3f2c, 0x8f5a4a, 0x6b4a5c][i % 3]!,
        rnd,
      ),
  );
  settle(
    c,
    f,
    12,
    1.6,
    (_p, m, h) => h > 0.45 && m.y > -0.1,
    (at, i) =>
      seaFan(c.fine, at(1, 0.5), 1 + rnd() * 1.1, [0x7a3d6e, 0xb5562a, 0x8b2f3c][i % 3]!, rnd, 6),
  );
  settle(
    c,
    f,
    14,
    1.1,
    (_p, m, h) => h > 0.2 && m.y > -0.2,
    (at, i) =>
      tubeSponges(
        c.fine,
        at(1, 0.5),
        0.5 + rnd() * 0.6,
        [0xd0a02a, 0x8a5aa0, 0xc7662c][i % 3]!,
        rnd,
      ),
  );
  settle(
    c,
    f,
    18,
    0.8,
    (_p, m, h) => h > 0.3 && m.y < 0.6,
    (at) => whipCoral(c.fine, at(1, 0.1), 1 + rnd() * 1.4, 0xc04a26, rnd),
  );
  c.jobs.push(
    (function* () {
      for (let i = 0; i < 5; i++) {
        const a = rnd() * PI2;
        const x = Math.cos(a) * W * 0.62;
        const z = Math.sin(a) * D * 0.7;
        stalkedCrinoid(c.fine, trs(x, ground(x, z), z), 0.6 + rnd() * 0.25, 0xd8c27a, rnd);
      }
    })(),
  );
}

// ------------------------------------------------------------ Hudson and Monterey: canyon mudstone

const MUD = C(0x565046);
const MUD_DARK = C(0x2a2722);
const MUD_PALE = C(0x837a69);

/** The canyon mud itself, as it lies in drifts on the rock. */
const DRIFT = C(0x6f6350);

const mudstone: FaceStyle = {
  beds: 9,
  jut: 0.55,
  joints: 3.4,
  round: 0.1,
  relief: 0.2,
  scale: 0.9,
  skin: mod(S.basalt, { color: 0xffffff, relief: -0.05, freq: 5, worn: 0.45 }),
  blocks: 13,
  tint: (x, y, z, _h, bed, c) => {
    // Each bed its own mud: ash grey, dun, a chalky one now and then.
    const b = Math.floor(bed);
    const own = noise2(b * 5.7 + 0.5, 3.5, 0.5, 23);
    c.copy(MUD).lerp(MUD_DARK, 1 - smooth(0.25, 0.45, own));
    c.lerp(MUD_PALE, 0.8 * smooth(0.55, 0.72, own));
    // Old faces have a dark mineral skin; where it has flaked the stone is fresh.
    c.lerp(MUD_DARK, 0.75 * smooth(0.46, 0.62, noise2(x * 0.6, y * 0.45, z * 0.6, 4)));
    c.multiplyScalar(0.75 + 0.5 * noise2(x * 2.3, y * 6, z * 2.3, 9));
  },
};

/** Hudson Canyon: a mudstone ledge crowded with corals leaning into the current. */
function coralLedge(c: FindContext): void {
  const { rnd } = c;
  const f = outcrop(c, { ...mudstone, jut: 0.75, beds: 6 });
  settle(
    c,
    f,
    11,
    1.5,
    (_p, n, h) => h > 0.2 && n.y > 0.6 && n.z > -0.2,
    (at, i) =>
      bubblegum(c.fine, at(1, 0.85, 0.08), 1 + rnd() * 1.1, rnd, i % 4 === 3 ? 0xe9d9cf : 0xc9445e),
  );
  settle(
    c,
    f,
    16,
    1,
    (p, n, h) => facing(p, n) && h > 0.15,
    (at, i) =>
      seaFan(c.fine, at(1, 0.3), 0.6 + rnd() * 0.8, [0xe08a3a, 0xd9c8a8, 0xc4552c][i % 3]!, rnd, 6),
  );
  settle(
    c,
    f,
    34,
    0.35,
    (_p, n, h) => n.z > 0.2 && h > 0.1,
    (at) =>
      anemone(c.fine, at(1, 0.1), 0.06 + rnd() * 0.07, rnd() < 0.5 ? 0xd98a5a : 0xe6d6c2, rnd),
  );
  settle(
    c,
    f,
    6,
    2,
    (_p, n, h) => n.y > 0.5 && h > 0.4,
    (at) => basketStar(c.fine, at(1, 0.7), 0.3 + rnd() * 0.15, 0xd9b08a, rnd),
  );
  settle(
    c,
    f,
    8,
    1,
    (_p, n) => n.y > 0.7,
    (at) => squatLobster(c.fine, at(1, 1), 0.09 + rnd() * 0.05, 0xc9683a),
  );
}

/** A sheer length of the canyon's flank: bed on bed, a gully through it, a few glass sponges. */
function mudstoneWall(c: FindContext): void {
  const { rnd } = c;
  const f = outcrop(c, { ...mudstone, beds: 7, jut: 0.7, blocks: 20 });
  settle(
    c,
    f,
    8,
    2,
    (p, n, h) => facing(p, n) && h > 0.25,
    (at) => glassSponge(c.fine, at(1, 0.6), 0.5 + rnd() * 0.5, rnd),
  );
  settle(
    c,
    f,
    40,
    0.45,
    (_p, n, h) => n.z > 0.3 && h > 0.1,
    (at) => anemone(c.fine, at(1, 0.1), 0.07 + rnd() * 0.08, 0xe0c4ae, rnd),
  );
  settle(
    c,
    f,
    6,
    2,
    (_p, n, h) => n.y > 0.2 && h > 0.3,
    (at) => seaFan(c.fine, at(1, 0.3), 0.7 + rnd() * 0.7, 0xd9a878, rnd, 6),
  );
}

/** Monterey's wall: bubblegum corals taller than a person on a ledge the currents sweep clean. */
function bubblegumLedge(c: FindContext): void {
  const { rnd } = c;
  const f = outcrop(c, { ...mudstone, beds: 6, jut: 0.75, blocks: 13 });
  settle(
    c,
    f,
    12,
    1.7,
    (_p, n, h) => h > 0.2 && n.y > 0.6 && n.z > -0.2,
    (at, i) =>
      bubblegum(
        c.fine,
        at(1, 0.85, 0.08),
        1.4 + rnd() * 1.3,
        rnd,
        i % 5 === 4 ? 0xefe2d8 : 0xd04b70,
      ),
  );
  settle(
    c,
    f,
    8,
    1.3,
    (_p, n, h) => h > 0.15 && n.y > 0.1,
    (at) => glassSponge(c.fine, at(1, 0.7), 0.4 + rnd() * 0.4, rnd),
  );
  settle(
    c,
    f,
    26,
    0.5,
    (_p, n, h) => n.z > 0.2 && h > 0.1,
    (at) =>
      anemone(c.fine, at(1, 0.1), 0.08 + rnd() * 0.09, rnd() < 0.4 ? 0xe9e2da : 0xc97f4e, rnd),
  );
  settle(
    c,
    f,
    5,
    2,
    (_p, n, h) => n.y > 0.4 && h > 0.35,
    (at) => basketStar(c.fine, at(1, 0.7), 0.35, 0xd9a27a, rnd),
  );
}

// ------------------------------------------------------------ Challenger Deep, Axial, Hunga, Kamaʻehu

/** Hadal bedrock: dark, sheared, broken small, with pale mud on every tread. */
function hadalFace(c: FindContext): void {
  const { rnd } = c;
  const f = rockFace(c, {
    ...mudstone,
    beds: 6,
    jut: 0.8,
    joints: 4.4,
    round: 0.07,
    relief: 0.26,
    scale: 0.8,
    blocks: 22,
    skin: mod(S.basalt, { color: 0xffffff, relief: 0.045, freq: 4, worn: 0.75 }),
    tint: (x, y, z, _h, _b, k) => {
      const m = noise2(x * 0.7 + y * 0.5, y * 0.9, z * 0.7, 31);
      k.set(0x1f1d1c).lerp(C(0x4a4038), smooth(0.45, 0.7, m));
      k.lerp(C(0x6a4a2a), 0.5 * smooth(0.6, 0.72, noise2(x * 1.4, y * 1.4, z * 1.4, 8)));
    },
  });
  settle(
    c,
    f,
    14,
    1.2,
    (_p, n, h) => n.y > 0.3 && h > 0.1,
    (at) => anemone(c.fine, at(1, 0.4), 0.05 + rnd() * 0.05, 0xe9d2c8, rnd),
  );
}

/** Axial's caldera wall: cut through a pile of lava flows, sheets and stacked pillows. */
function lavaWall(c: FindContext): void {
  const f = rockFace(c, {
    beds: 7,
    jut: 0.5,
    joints: 5,
    round: 0.2,
    relief: 0.3,
    scale: 1.1,
    skin: mod(S.basaltGlass, { color: 0xffffff, relief: 0.05, freq: 3, worn: 0.7 }),
    blocks: 26,
    tint: (x, y, z, _h, bed, k) => {
      const m = noise2(x * 0.8, y * 1.2, z * 0.8, 12);
      k.set(Math.floor(bed) % 2 ? 0x141313 : 0x221f1e).lerp(C(0x3b3530), 0.7 * smooth(0.5, 0.7, m));
      k.lerp(C(0x74501f), 0.45 * smooth(0.62, 0.72, noise2(x, y, z, 77)));
    },
  });
  const { rnd } = c;
  settle(
    c,
    f,
    9,
    1.8,
    (_p, n, h) => n.y > 0.2 && h > 0.35,
    (at) => glassSponge(c.fine, at(1, 0.7), 0.35 + rnd() * 0.35, rnd),
  );
}

/** Hunga: the broken edge of the 2022 deposits. Ash laid down in hours, layer on layer, already slumping. */
function ashWall(c: FindContext): void {
  const { rnd, seed } = c;
  const f = rockFace(c, {
    beds: 16,
    jut: 0.28,
    joints: 1.5,
    round: 0.16,
    relief: 0.2,
    scale: 1.3,
    skin: mod(S.ash, { color: 0xffffff, relief: 0.05, freq: 4.5, worn: 0.35 }),
    blocks: 24,
    tint: (x, y, z, _h, bed, k) => {
      const b = Math.floor(bed * 1.7 + 0.35 * noise2(x * 0.12, 1, z * 0.12, 2));
      const t = [0x5b564e, 0x35322e, 0x7b7466, 0x474039, 0x8f8878][((b % 5) + 5) % 5]!;
      k.set(t).lerp(C(0x2a2724), 0.45 * smooth(0.5, 0.7, noise2(x * 2, y * 2, z * 2, 3)));
    },
  });
  // Pumice and scoria rolled out over the slope below.
  for (let i = 0; i < Math.round(110 * c.detail); i++) {
    const x = (rnd() - 0.5) * f.W * 1.1;
    const z = 1 + rnd() * f.H * 1.7;
    const s = 0.1 + rnd() ** 2.6 * 0.9;
    c.fine.add(
      brokenBlock(s * (0.8 + rnd() * 0.6), s * 0.75, s, seed + i, 0.45),
      rnd() < 0.55 ? S.pumice : mod(S.basalt, { worn: 0.4 }),
      f.to.clone().multiply(trs(x, f.ground(x, z) + s * 0.2, z, rnd(), rnd() * PI2, rnd())),
    );
  }
}

/** The upper channel after a slump: sand and shelly mud standing in a fresh, crumbling face. */
function sandScarp(c: FindContext): void {
  const { rnd, seed } = c;
  const f = rockFace(c, {
    beds: 7,
    jut: 0.2,
    joints: 2.2,
    round: 0.3,
    relief: 0.22,
    scale: 1,
    skin: mod(S.mud, { color: 0xffffff, relief: 0.03, freq: 7, worn: 0.3 }),
    blocks: 20,
    tint: (x, y, z, _h, bed, k) => {
      const b = Math.floor(bed * 2.2 + 0.4 * noise2(x * 0.2, 1, z * 0.2, 2));
      const t = [0x6d5f48, 0x4a4235, 0x857656, 0x39342b][((b % 4) + 4) % 4]!;
      k.set(t).lerp(C(0x2c2820), 0.4 * smooth(0.5, 0.7, noise2(x * 2, y * 2, z * 2, 3)));
    },
  });
  for (let i = 0; i < Math.round(50 * c.detail); i++) {
    const x = (rnd() - 0.5) * f.W;
    const z = 1 + rnd() * f.H * 1.8;
    const s = 0.1 + rnd() ** 2.4 * 0.6;
    c.fine.add(
      brokenBlock(s * 1.2, s * 0.7, s, seed + i, 0.45),
      mod(S.mud, { relief: 0.02, freq: 9 }),
      f.to.clone().multiply(trs(x, f.ground(x, z) + s * 0.18, z, rnd(), rnd() * PI2, rnd())),
    );
  }
}

/** Pele's Pit: a wall of the 1996 collapse, pillows sheared through, blocks the size of cars below. */
function collapseWall(c: FindContext): void {
  const { rnd, seed } = c;
  const f = rockFace(c, {
    beds: 6,
    jut: 0.7,
    joints: 4,
    round: 0.26,
    relief: 0.42,
    scale: 1.2,
    skin: mod(S.basalt, { color: 0xffffff, relief: 0.06, freq: 3, worn: 0.5 }),
    blocks: 34,
    tint: (x, y, z, _h, _b, k) => {
      const m = noise2(x * 0.9, y * 0.9, z * 0.9, 21);
      k.set(0x1d1b1a).lerp(C(0x46403a), 0.7 * smooth(0.48, 0.7, m));
      k.lerp(C(0x5e3412), 0.7 * smooth(0.6, 0.68, noise2(x * 0.6, y * 0.4, z * 0.6, 40)));
    },
  });
  for (let i = 0; i < Math.round(60 * c.detail); i++) {
    const x = (rnd() - 0.5) * f.W;
    const z = 1.5 + rnd() * f.H * 1.4;
    const s = 0.25 + rnd() ** 2 * 1.1;
    c.fine.add(
      brokenBlock(s * 1.2, s * 0.8, s, seed + i, 0.4),
      mod(S.basalt, { worn: 0.5 }),
      f.to.clone().multiply(trs(x, f.ground(x, z) + s * 0.2, z, rnd(), rnd() * PI2, rnd())),
    );
  }
}

export const ROCK_SETS = {
  'reef-wall': reefWall,
  'reef-block': reefBlock,
  'coral-ledge': coralLedge,
  'mudstone-wall': mudstoneWall,
  'bubblegum-ledge': bubblegumLedge,
  'hadal-face': hadalFace,
  'lava-wall': lavaWall,
  'ash-wall': ashWall,
  'collapse-wall': collapseWall,
  'sand-scarp': sandScarp,
};
