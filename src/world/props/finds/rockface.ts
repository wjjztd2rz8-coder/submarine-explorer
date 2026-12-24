/**
 * Rock faces worth stopping at: bedded walls, undercut ledges and fallen blocks, sculpted as one
 * skin on whatever slope they stand on, then settled by whatever truly lives there.
 *
 * Each face is built looking down the slope: +z is out into open water, x runs along the wall.
 */

import * as THREE from 'three';
import { sliced, type Steps } from '../../../util/slices.js';
import { boxCH, smooth } from '../geo/shared.js';
import {
  S,
  SurfaceBin,
  brokenBlock,
  mod,
  rock,
  trs,
  v3,
  type FindContext,
  type Surface,
} from './kit.js';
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
import { blob, box, carve, cone, noise, noise2, sculpt, type Prim } from './sculpt.js';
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
  /** The rest is for `outcrop` only. Beds from the bottom up: thickness (of H) and hardness 0..1. */
  strata?: readonly (readonly [number, number])[];
  /** How far the face leans back per metre of height (0.12). */
  lean?: number;
  /** The wall in plan (m, + is out) and its height (of H, before the ends run out), for a wall of
   * its own shape; `u` runs -1..1 along it. */
  front?: (x: number, u: number) => number;
  crown?: (x: number, u: number) => number;
  /** Cut into the face, metres, `h` metres above its foot: rills and gullies. */
  groove?: (x: number, h: number) => number;
  /** More relief on the skin, at most `lumpAmp` metres. */
  lumps?: (x: number, y: number, z: number, bed: number) => number;
  lumpAmp?: number;
  /** Cell size against the usual one. */
  fine?: number;
  /** What lies on it in drifts, and how thick a fan it has shed (1). */
  drift?: THREE.Color;
  fan?: number;
  /** The slope around it is bare rock, not mud: heap it in the same. */
  rocky?: boolean;
  /** Loose rubble: pieces, largest size (m), colours. */
  rubble?: { n: number; size: number; colors: readonly number[] };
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
  for (const [t, tough] of st.strata ?? []) {
    tops.push((at += t * H));
    hard.push(tough);
  }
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
    st.front?.(x, (2 * x) / W) ??
    D * 0.95 * (noise2(x * 0.12 + 3, 1, s1, 7) - 0.5) * 1.6 +
      D * 0.3 * (noise2(x * 0.45 + 9, 4, s1, 8) - 0.5) * 2 -
      D * 0.75 * chute(x) -
      D * 0.55 * end(x) ** 3;
  const crown = (x: number): number =>
    H *
    (st.crown?.(x, (2 * x) / W) ??
      (0.5 + 0.75 * noise2(x * 0.14, 9, s1, 3) + 0.2 * (noise2(x * 0.55, 2, s1, 4) - 0.5)) *
        (1 - 0.72 * chute(x))) *
    (1 - smooth(0.55, 1, end(x) + 0.25 * (noise2(x * 0.4, 5, s1, 5) - 0.5)));
  const lean = st.lean ?? 0.12;
  // How far back the lip of the rock stands from its foot, beyond the usual.
  const setBack = (x: number): number =>
    (st.front ? 2.6 : 0) + (lean - 0.12) * crown(x) + (st.groove?.(x, crown(x)) ?? 0);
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
      lean * (y - y0) -
      (st.groove?.(x, y - y0) ?? 0) +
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
    Math.max(0.12, Math.cbrt(W * D * H) / 58) *
    (c.detail > 0.8 ? 1 : c.detail > 0.6 ? 1.35 : 1.8) *
    (st.fine ?? 1);
  const r1 = st.scale;
  const geometry = sculpt(o, {
    min: [-W * 0.56, lo - 1, zMin],
    max: [W * 0.56, Math.max(y0, land(0, zMin)) + H * 1.35, D * 1.35],
    cell,
    displace: (x, y, z) =>
      (st.lumps?.(x, y, z, bedAt(x, y, z)) ?? 0) +
      st.round * (noise2(x / 2.6, y / 1.4, z / 2.6, seed ^ 9) - 0.5) +
      st.relief *
        (1.5 * (noise2(x / r1, y / r1 / 0.4, z / r1, seed) - 0.5) +
          1.1 * (noise2(x / r1 / 0.35, y / r1 / 0.16, z / r1 / 0.35, seed ^ 5) - 0.5)),
    amp: st.relief * 1.2 + st.round * 0.4 + (st.lumpAmp ?? 0),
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
      st.drift ?? DRIFT,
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
  const x1 = W * 0.85;
  const z0 = -D * 0.6 - reach;
  const z1 = D * 2;
  const bed = sliced(
    function* (): Steps<THREE.BufferGeometry> {
      const pos = new Float32Array((gx + 1) * (gz + 1) * 3);
      const idx: number[] = [];
      for (let j = 0; j <= gz; j++) {
        if (j > 0 && j % 6 === 0) yield;
        for (let i = 0; i <= gx; i++) {
          const x = -x1 + (2 * x1 * i) / gx;
          const z = z0 + ((z1 - z0) * j) / gz;
          const behind = front(x) - setBack(x) - z;
          const lump = noise2(x * 0.3, z * 0.3, s1, 27);
          const rise = crown(x) * 1.02 - 0.55;
          const up =
            behind > 0
              ? // Just under the lip of the rock, then easing back into the slope.
                rise * smooth(0.1, 2.2, behind) * (1 - smooth(0.12 * reach, reach, behind))
              : 0;
          const spill =
            (st.fan ?? 1) *
            (0.25 + 0.1 * H * (0.25 + 1.3 * (st.front ? 0.2 : chute(x)))) *
            Math.exp(
              -Math.max(0, z - front(x) + (st.groove?.(x, 0) ?? 0)) /
                ((1.6 + 2.2 * lump) * (st.fan ?? 1)),
            );
          // Round and ragged in outline: a straight side or a corner would read as a sheet laid down.
          const rim = smooth(
            0.62,
            0.95,
            Math.hypot(x / x1, Math.max(0, (z - z1) / (z1 * 1.6) + 1, (z0 - z) / reach + 1)) +
              0.35 * (lump - 0.5),
          );
          const y = Math.max(up, spill * (1 - smooth(0.62, 0.95, end(x)))) * (0.75 + 0.5 * lump);
          const w = v3(x, ground(x, z) + (0.05 + y) * (1 - rim) - 0.4 * rim, z).applyMatrix4(to);
          const k = j * (gx + 1) + i;
          pos[k * 3] = w.x;
          pos[k * 3 + 1] = w.y;
          pos[k * 3 + 2] = w.z;
          if (i && j) idx.push(k - gx - 2, k - 1, k, k - gx - 2, k, k - gx - 1);
        }
      }
      yield;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      // The seabed shader takes a steep face for bare rock; this is mud however it lies.
      const lit = g.getAttribute('normal');
      const m = v3(0, 0, 0);
      const own = v3(0, 0, 0);
      for (let j = 0; j <= gz; j++) {
        if (j % 6 === 5) yield;
        for (let i = 0; i <= gx; i++) {
          const k = j * (gx + 1) + i;
          m.fromBufferAttribute(lit, k);
          if (!st.rocky) m.set(m.x * 0.25, Math.max(0.6, Math.abs(m.y)), m.z * 0.25).normalize();
          // Toward its rim it is lit as the open seabed is, or its outline would show as a sheet.
          const out = Math.max(Math.abs(2 * i - gx) / gx, Math.abs(2 * j - gz) / gz);
          const px = pos[k * 3]!;
          const pz = pos[k * 3 + 2]!;
          own.set(
            c.ground(px - 5, pz) - c.ground(px + 5, pz),
            10,
            c.ground(px, pz - 5) - c.ground(px, pz + 5),
          );
          m.lerp(own.normalize(), smooth(0.35, 0.8, out)).normalize();
          lit.setXYZ(k, m.x, m.y, m.z);
        }
      }
      return g;
    },
    (g) => g.clone(),
  );
  const mud = new THREE.Mesh(bed);
  mud.name = 'slope-mud';
  mud.userData.seabed = true;
  c.beds.push(mud);
  // Rubble too small to sculpt, thickest right under the face. Pre-sample random values now so
  // callers drawing from `c.rnd` after `outcrop()` keep the exact same sequence, while geometry runs in slices.
  const loose = st.rubble ?? { n: 90, size: 0.47, colors: [0x5b5243, 0x3a352d, 0x3a352d] };
  const looseCount = Math.round(loose.n * c.detail);
  const rubbleSpecs: Array<{
    bw: number;
    bh: number;
    bd: number;
    seed: number;
    color: number;
    m: THREE.Matrix4;
  }> = [];
  for (let i = 0; i < looseCount; i++) {
    const x = (rnd() * 2 - 1) * W * 0.5;
    const z = front(x) + 0.2 + rnd() ** 1.7 * D * 1.1;
    const s = 0.07 + rnd() ** 3 * (loose.size - 0.07);
    const bw = s * (0.9 + rnd());
    const bh = s * (0.4 + rnd() * 0.4);
    const bd = s * 1.1;
    const rx = (rnd() - 0.5) * 0.7;
    const ry = rnd() * PI2;
    const rz = (rnd() - 0.5) * 0.7;
    rubbleSpecs.push({
      bw,
      bh,
      bd,
      seed: seed + i,
      color: loose.colors[i % loose.colors.length]!,
      m: to.clone().multiply(trs(x, ground(x, z) + s * 0.08, z, rx, ry, rz)),
    });
  }
  const rubbleBin = sliced(
    function* (): Steps<SurfaceBin> {
      const bin = new SurfaceBin();
      for (let i = 0; i < rubbleSpecs.length; i++) {
        if (i > 0 && i % 6 === 0) yield;
        const r = rubbleSpecs[i]!;
        bin.add(
          brokenBlock(r.bw, r.bh, r.bd, r.seed, 0.4),
          mod(st.skin, { color: r.color, relief: 0.02 }),
          r.m,
        );
      }
      return bin;
    },
    (done) => done,
  );
  c.fine.addBin(rubbleBin);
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
const DEEP_LIME = C(0x4a4740);
const REEF_SILT = C(0x8a8674);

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
  const faces = geometry.getAttribute('normal');
  const f: Face = { geometry, ground, to: new THREE.Matrix4(), W, H, y0 };
  c.big.add(geometry.clone(), reefStyle.skin, undefined, (x, y, z, k, i) => {
    reefStyle.tint(x, y, z, (y - ground(x, z)) / H, 0, k, n);
    // Too deep for the bright crusts of the reef top: bare grey limestone with a memory of them,
    // black where it overhangs, silt on every ledge and banked round its foot.
    k.lerp(DEEP_LIME, 0.62);
    const up = faces.getY(i);
    const grain = noise2(x * 0.8, y * 0.8, z * 0.8, 31);
    k.multiplyScalar(1 - 0.5 * smooth(0.1, -0.6, up));
    k.lerp(REEF_SILT, 0.85 * smooth(0.35, 0.8, up + 0.7 * (grain - 0.5)));
    k.lerp(REEF_SILT, 0.7 * (1 - smooth(0.1, 0.9, y - ground(x, z) + grain - 0.5)));
  });
  c.solids.push(boxCH(0, y0 + H * 0.4, 0, W * 0.36, H * 0.4, D * 0.34));
  settle(
    c,
    f,
    3,
    2.6,
    (_p, m, h) => m.y > 0.5 && h > 0.35,
    (at, i) =>
      barrelSponge(
        c.fine,
        at(1, 0.8),
        0.35 + rnd() * 0.4,
        [0x5c4036, 0x6a5a4c, 0x4d4246][i % 3]!,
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
      seaFan(c.fine, at(1, 0.5), 0.7 + rnd() * 0.8, [0x54404e, 0x7a5238, 0x5e3438][i % 3]!, rnd, 6),
  );
  settle(
    c,
    f,
    5,
    1.8,
    (_p, m, h) => h > 0.2 && m.y > -0.2,
    (at, i) =>
      tubeSponges(
        c.fine,
        at(1, 0.5),
        0.3 + rnd() * 0.35,
        [0x8a7440, 0x5f5468, 0x7c5236][i % 3]!,
        rnd,
      ),
  );
  settle(
    c,
    f,
    18,
    0.8,
    (_p, m, h) => h > 0.3 && m.y < 0.6,
    (at) => whipCoral(c.fine, at(1, 0.1), 1 + rnd() * 1.4, 0x8a4a32, rnd),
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
    (at) => glassSponge(c.fine, at(1, 0.93, 0.06), 0.5 + rnd() * 0.5, rnd),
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
    (at) => glassSponge(c.fine, at(1, 0.93, 0.06), 0.4 + rnd() * 0.4, rnd),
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

// ------------------------------------------------------------ Volcanoes: Hunga, Axial, Kamaʻehuakanaloa

/**
 * Pillow lava, 0 in the seams to 1 on the crown of each lobe: rounded ends on a broken face, long
 * tubes wherever they run away down a slope (+z). `s` is about a lobe's height in metres.
 */
function pillows(x: number, y: number, z: number, s: number, seed: number): number {
  // Bent and crowded, so that no two rows line up.
  const wx = x + s * 2.6 * (noise(x * 0.33 + 7, y * 0.42, z * 0.3) - 0.5);
  const wy = y + s * 2.2 * (noise(x * 0.29, y * 0.35 + 11, z * 0.3 + seed) - 0.5) + 0.12 * x;
  const row = wy / s;
  const w = z / (s * 2.7);
  const j0 = Math.floor(row - 0.5);
  const k0 = Math.floor(w - 0.5);
  let best = 9;
  for (let n = 0; n < 8; n++) {
    const j = j0 + ((n >> 1) & 1);
    const k = k0 + (n >> 2);
    const u = wx / (s * 1.6) + 0.5 * (j & 1) + 0.31 * (k & 1);
    const i = Math.floor(u - 0.5) + (n & 1);
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k + seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h ^= h >>> 16;
    const dx = u - i - 0.5 - ((h & 255) / 255 - 0.5) * 0.55;
    const dy = row - j - 0.5 - (((h >> 8) & 255) / 255 - 0.5) * 0.45;
    const dz = w - k - 0.5 - (((h >> 16) & 255) / 255 - 0.5) * 0.6;
    // Some swelled, some were squeezed flat between their neighbours.
    const d = (dx * dx + dy * dy + dz * dz) * (0.8 + 0.7 * ((h >>> 24) / 255));
    if (d < best) best = d;
  }
  return Math.min(1, 1.12 * Math.sqrt(Math.max(0, 1 - best * 2.1)));
}

const ASH_MID = C(0x5a554c);
const ASH_DARK = C(0x2c2926);
const ASH_PALE = C(0x857d6e);
const LAVA_DARK = C(0x1c1a19);
const LAVA_MID = C(0x3d3833);

/** Tephra by its height in the pile: fine grey ash, a dark scoria fall, now and then a pale one. */
function ashColour(x: number, y: number, z: number, bed: number, k: THREE.Color): void {
  const at = bed + 0.12 * noise2(x * 0.3, y * 0.4, z * 0.3, 3);
  const tone = noise2(at * 1.35, 3.3, 0.5, 29);
  k.copy(ASH_MID).lerp(ASH_DARK, 0.95 * smooth(0.5, 0.58, tone));
  k.lerp(ASH_PALE, 0.9 * smooth(0.44, 0.36, tone));
  k.multiplyScalar(0.8 + 0.4 * noise2(x * 1.1, y * 1.6, z * 1.1, 7));
}

/** Rills: sharp ridges between, each gully widening and cutting deeper on its way down. */
const rills =
  (H: number, deep: number, seed: number) =>
  (x: number, h: number): number => {
    const w = x + 1.1 * (noise2(x * 0.3, h * 0.16, 1, seed) - 0.5) * 3;
    const vee = (v: number): number => Math.abs(2 * (v - Math.floor(v)) - 1);
    const big = vee(w / 7.3 + seed * 0.17);
    const small = vee(w / 2.7 + 0.5 * noise2(x * 0.4, 3, 3, seed));
    const down = 1 - 0.65 * smooth(0, H, h);
    return deep * down * (big + 0.5 * small);
  };

/**
 * Hunga: the scar of a slide in bedded ash and tephra. Soft stuff: a bowl bitten out of the slope,
 * its headwall gullied into ribs, the same thin layers running through every one, a fan below.
 */
function ashWall(c: FindContext): void {
  const { rnd, seed } = c;
  const [, D, H] = c.dims;
  const s1 = seed % 53;
  // The big one is a slide's bowl; the smaller is a channel cut straight down the slope.
  const channel = H < 12;
  const f = outcrop(c, {
    beds: 17,
    jut: 0.3,
    joints: 1,
    round: 0.12,
    relief: 0.16,
    scale: 1.1,
    lean: channel ? 0.5 : 0.55,
    fine: 0.85,
    front: channel
      ? (x, u) =>
          D * (0.35 - 1.35 * Math.exp(-(((u + 0.12) * 3.4) ** 2)) - 0.3 * u * u) +
          D * 0.5 * (noise2(x * 0.21, 4, s1, 8) - 0.5)
      : (x, u) =>
          D * (0.95 * u * u - 0.62 - 0.7 * Math.abs(u) ** 6) +
          D * 0.55 * (noise2(x * 0.16, 4, s1, 8) - 0.5),
    crown: channel
      ? (x, u) =>
          1.2 * Math.max(0, 1 - u * u) ** 0.6 -
          0.45 * Math.exp(-(((u + 0.12) * 4.5) ** 2)) +
          0.7 * (noise2(x * 0.24, 9, s1, 3) - 0.5)
      : (x, u) => 1.1 - 0.85 * u * u + 0.7 * (noise2(x * 0.2, 9, s1, 3) - 0.5),
    groove: rills(H, channel ? 1.7 : 2.4, seed),
    skin: mod(S.ash, { color: 0xffffff, relief: -0.045, freq: 4.5, worn: 0.3 }),
    blocks: channel ? 9 : 14,
    fan: 1.5,
    rubble: { n: 130, size: 0.75, colors: [0x8a8272, 0x2a2724, 0x5b564c, 0x2a2724] },
    tint: (x, y, z, _h, bed, k) => ashColour(x, y, z, bed, k),
  });
  // Pumice rolled out over the slope below.
  for (let i = 0; i < Math.round(45 * c.detail); i++) {
    const x = (rnd() - 0.5) * f.W * 0.9;
    const z = D * 0.4 + rnd() * f.H * 1.2;
    const s = 0.1 + rnd() ** 2.6 * 0.5;
    c.fine.add(
      brokenBlock(s * (0.8 + rnd() * 0.6), s * 0.75, s, seed + i, 0.45),
      S.pumice,
      f.to.clone().multiply(trs(x, f.ground(x, z) + s * 0.2, z, rnd(), rnd() * PI2, rnd())),
    );
  }
}

/**
 * Hunga's older flank: one thick lava flow lying on the ash of the eruptions before it. The ash is
 * washed out from under, and the flow breaks off along its cooling joints and rolls away below.
 */
function lavaOverAsh(c: FindContext): void {
  const { seed } = c;
  const [, D, H] = c.dims;
  const s1 = seed % 53;
  // Beds 0 to 5 are ash, 6 the flow, the rest ash that fell on top of it.
  const FLOW = 6;
  const gully = rills(H, 1, seed);
  outcrop(c, {
    beds: 12,
    strata: [
      [0.2, 0.3],
      [0.17, 0.12],
      [0.1, 0.34],
      [0.12, 0.1],
      [0.08, 0.3],
      [0.1, 0.05],
      [0.5, 1],
    ],
    jut: 0.95,
    joints: 5,
    round: 0.14,
    relief: 0.22,
    scale: 1,
    lean: 0.1,
    fine: 0.9,
    front: (x, u) =>
      D * (0.15 - 0.55 * smooth(0.1, 0.32, u) - 0.5 * Math.abs(u) ** 3) +
      D * 0.75 * (noise2(x * 0.2, 4, s1, 8) - 0.5),
    crown: (x, u) => 1 - 0.5 * smooth(0.15, 0.9, u) + 0.6 * (noise2(x * 0.22, 9, s1, 3) - 0.5),
    groove: (x, h) => 0.75 * gully(x, h) * (1 - smooth(0.36 * H, 0.44 * H, h)),
    skin: mod(S.basalt, { color: 0xffffff, relief: 0.05, freq: 3.4, worn: 0.4 }),
    blocks: 34,
    fan: 0.8,
    rubble: { n: 150, size: 0.95, colors: [0x24211f, 0x24211f, 0x35302b, 0x6f685b] },
    tint: (x, y, z, _h, bed, k) => {
      const b = Math.floor(bed);
      if (b !== FLOW) return ashColour(x, y, z, bed, k);
      const m = noise2(x * 0.8, y * 0.6, z * 0.8, 21);
      k.copy(LAVA_DARK).lerp(LAVA_MID, smooth(0.42, 0.68, m));
      // The baked, clinkery sole and top of the flow.
      const edge = Math.abs(2 * (bed - b) - 1);
      k.lerp(C(0x4a2a1c), 0.55 * smooth(0.72, 0.95, edge));
      return undefined;
    },
  });
}

/**
 * Axial's caldera wall: a fault scarp. The summit dropped and left its lava flows sawn through:
 * massive sheets split by cooling cracks, rubble between them, a pillowed flow, talus piled below.
 */
function lavaWall(c: FindContext): void {
  const { rnd, seed } = c;
  const [, D] = c.dims;
  const s1 = seed % 53;
  const flows = [
    [0.22, 0.9],
    [0.05, 0.1],
    [0.2, 1],
    [0.045, 0.05],
    [0.22, 0.62],
    [0.05, 0.1],
    [0.17, 0.95],
    [0.04, 0.05],
    [0.13, 0.85],
    [0.05, 0.1],
    [0.25, 1],
  ] as const;
  // The fifth is pillowed; the others poured out as sheets.
  const lobed = (bed: number): number => (Math.floor(bed) === 4 ? 1 : 0);
  const f = outcrop(c, {
    beds: 9,
    strata: flows,
    jut: 0.6,
    joints: 6.5,
    round: 0.1,
    relief: 0.2,
    scale: 0.8,
    lean: 0.09,
    fine: 0.95,
    // The fault steps back twice along its length.
    front: (x, u) =>
      D * (0.25 - 0.34 * smooth(-0.24, -0.16, u) - 0.36 * smooth(0.34, 0.42, u)) +
      D * 0.3 * (noise2(x * 0.3, 4, s1, 8) - 0.5),
    crown: (x, u) =>
      0.82 +
      0.3 * smooth(-0.22, -0.12, u) -
      0.28 * smooth(0.34, 0.44, u) +
      0.2 * (noise2(x * 0.35, 9, s1, 3) - 0.5),
    lumps: (x, y, z, bed) => (lobed(bed) ? 0.55 * pillows(x, y, z, 1, seed) - 0.3 : 0),
    lumpAmp: 0.3,
    skin: mod(S.basaltGlass, { color: 0xffffff, relief: 0.05, freq: 3, worn: 0.5 }),
    blocks: 34,
    drift: C(0x34322f),
    fan: 1.7,
    rocky: true,
    rubble: { n: 170, size: 1.15, colors: [0x211f1e, 0x2f2b28, 0x191818] },
    tint: (x, y, z, _h, bed, k) => {
      const b = Math.floor(bed);
      const m = noise2(x * 0.8, y * 1.2, z * 0.8, 12);
      k.copy(LAVA_DARK).lerp(LAVA_MID, smooth(0.35, 0.7, 0.5 * m + 0.5 * noise2(b * 2.7, 1, 3, 5)));
      // Broken flow tops weather brown.
      if (flows[b]?.[1] !== undefined && flows[b]![1] < 0.2) k.lerp(C(0x5b4427), 0.6);
      if (lobed(bed)) k.multiplyScalar(0.45 + 0.75 * pillows(x, y, z, 1, seed));
      k.lerp(C(0x6a4a1f), 0.35 * smooth(0.64, 0.74, noise2(x * 0.7, y * 0.7, z * 0.7, 77)));
    },
  });
  settle(
    c,
    f,
    7,
    1.8,
    (_p, n, h) => n.y > 0.5 && h > 0.35,
    (at) => glassSponge(c.fine, at(1, 0.95, 0.05), 0.35 + rnd() * 0.35, rnd),
  );
}

const IRON = C(0x6a3a1a);

/** Pillow skin: dark glass in the seams, stone on the crown, rust where warm water has seeped. */
function pillowTint(size: number, seed: number, iron: number) {
  return (x: number, y: number, z: number, k: THREE.Color): void => {
    const p = pillows(x, y, z, size, seed);
    k.copy(LAVA_DARK).lerp(LAVA_MID, smooth(0.45, 0.95, p) * (0.6 + 0.6 * noise2(x, y, z, 21)));
    k.multiplyScalar(0.45 + 0.65 * p);
    const seep = noise2(x * 0.3, y * 0.17, z * 0.3, 40) + 0.16 * (1 - p);
    k.lerp(IRON, iron * smooth(0.55, 0.74, seep));
  };
}

/** Whole pillows and broken ends of them, shed by `f`, thickest at its foot. */
function brokenPillows(
  c: FindContext,
  n: number,
  at: () => readonly [number, number],
  ground: (x: number, z: number) => number,
  to: THREE.Matrix4,
): void {
  const { rnd, seed } = c;
  for (let i = 0; i < Math.round(n * c.detail); i++) {
    const [x, z] = at();
    const s = 0.3 + rnd() ** 2 * 0.75;
    const g = rock(s * 2, s * 1.2, s * 1.35, seed + i, i % 3 ? 4 : 8, 2, 0.03);
    c.fine.add(
      g,
      mod(S.basalt, { color: i % 5 ? 0x2b2725 : 0x5a3318, worn: 0.45 }),
      to
        .clone()
        .multiply(trs(x, ground(x, z) + s * 0.22, z, rnd() * 0.6, rnd() * PI2, rnd() * 0.6)),
    );
  }
}

/**
 * Pele's Pit: where the summit fell in. A slope of pillow lava torn through, so that the lobes show
 * their round ends, ribs of it left standing between chutes, and a long scree of broken pillows.
 */
function collapseWall(c: FindContext): void {
  const { rnd, seed } = c;
  const [W, D] = c.dims;
  const s1 = seed % 53;
  const size = 1.25;
  const tint = pillowTint(size, seed, 0.5);
  const rib = (x: number): number => smooth(0.42, 0.62, noise2(x * 0.16, 6, s1, 13));
  const f = outcrop(c, {
    beds: 5,
    jut: 0.3,
    joints: 1.4,
    round: 0.2,
    relief: 0.14,
    scale: 0.8,
    lean: 0.3,
    fine: 1,
    front: (x, u) =>
      D * (-0.5 + 0.95 * rib(x) + 0.3 * u * u - 0.5 * Math.abs(u) ** 5) +
      D * 0.4 * (noise2(x * 0.4, 4, s1, 8) - 0.5),
    crown: (x) => 0.45 + 0.5 * rib(x) + 0.45 * (noise2(x * 0.3, 9, s1, 3) - 0.5),
    lumps: (x, y, z) => 0.75 * pillows(x, y, z, size, seed) - 0.42,
    lumpAmp: 0.5,
    skin: mod(S.basalt, { color: 0xffffff, relief: 0.035, freq: 5, worn: 0.35 }),
    blocks: 12,
    drift: C(0x2f2b27),
    fan: 1.7,
    rocky: true,
    rubble: { n: 90, size: 1, colors: [0x24211f, 0x35302b, 0x4a2d18] },
    tint: (x, y, z, _h, _b, k) => tint(x, y, z, k),
  });
  brokenPillows(
    c,
    70,
    () => [(rnd() - 0.5) * W * 0.95, D * 0.1 + rnd() ** 1.5 * D * 1.5],
    f.ground,
    f.to,
  );
}

/**
 * The south rift: lava that came up a crack and piled on itself. Steep haystacks of whole pillows
 * along the line of the rift, and the crack itself, still open, running through them.
 */
function pillowRidge(c: FindContext): void {
  const { rnd, seed } = c;
  const [W, D, H] = c.dims;
  const turn = downhill(c.ground);
  const to = new THREE.Matrix4().makeRotationY(turn);
  const cs = Math.cos(turn);
  const sn = Math.sin(turn);
  const ground = (x: number, z: number): number => c.ground(x * cs + z * sn, -x * sn + z * cs);
  const zr = D * 1.15;
  const land = landGrid(ground, -W * 0.6, W * 0.6, -zr, zr);
  const size = 1.15;
  // Haystacks: place, half-width and height of each.
  const heaps = [
    [-0.24, -0.1, 0.24, 1],
    [0.13, -0.22, 0.2, 0.86],
    [0.32, 0.1, 0.16, 0.5],
    [-0.02, 0.3, 0.17, 0.42],
    [-0.4, 0.22, 0.12, 0.34],
  ].map(([x, z, w, h]) => [x! * W, z! * D, w! * W, h! * H] as const);
  /** The crack: across the ridge and down its front, opening upward. */
  const crack = (x: number, z: number): number =>
    x - (-0.035 * W - 0.35 * z + 1.3 * (noise2(z * 0.35, 1, 2, seed) - 0.5) * 2);
  const height = (x: number, z: number): number => {
    let h = 0;
    for (const [hx, hz, w, top] of heaps) {
      const q = Math.hypot(x - hx, (z - hz) * 1.25) / w;
      // Steep-sided and round-topped, as pillow mounds are.
      const own = top * (1 - q ** 1.7);
      const k = 1.6;
      const m = Math.max(k - Math.abs(h - own), 0) / k;
      h = Math.max(h, own) + m * m * k * 0.25;
    }
    h += 1.5 * (noise2(x * 0.28, 3, z * 0.28, seed) - 0.5) * smooth(0.2, 2, h);
    const open = 0.55 + 0.1 * h;
    const gash = 1 - smooth(open * 0.55, open * 1.25, Math.abs(crack(x, z)));
    return h - gash * Math.min(h + 0.2, 0.72 * h + 0.6) - 0.5 * (1 - smooth(0.1, 0.8, h));
  };
  const y0 = ground(0, 0);
  const lo = Math.min(land(-W / 2, zr), land(W / 2, zr), land(0, zr), y0);
  const hi = Math.max(land(-W / 2, -zr), land(W / 2, -zr), land(0, -zr), y0);
  const o: Prim[] = [
    { d: (x, y, z) => (y - land(x, z) - height(x, z)) * 0.42, c: [0, y0, 0], r: W + H, k: 0.3 },
  ];
  const geometry = sculpt(o, {
    min: [-W * 0.56, lo - 1, -zr],
    max: [W * 0.56, hi + H * 1.2, zr],
    cell: (Math.cbrt(W * D * H) / 58) * (c.detail > 0.8 ? 0.8 : c.detail > 0.6 ? 1.18 : 1.6),
    displace: (x, y, z) =>
      0.72 * pillows(x, y, z, size, seed) -
      0.42 +
      0.16 * (noise2(x / 0.5, y / 0.5, z / 0.5, seed ^ 5) - 0.5),
    amp: 0.5,
    floor: (x, z) => land(x, z) - 0.3,
  });
  const tint = pillowTint(size, seed, 0.28);
  c.big.add(
    geometry.clone(),
    mod(S.basalt, { color: 0xffffff, relief: 0.035, freq: 5, worn: 0.4 }),
    undefined,
    (x, y, z, k) => {
      tint(x, y, z, k);
      const gash = 1 - smooth(0.4, 1.7, Math.abs(crack(x, z)));
      const h = y - land(x, z);
      // Rust lines the crack; its floor is lost in the dark.
      k.lerp(IRON, 0.5 * gash * smooth(1, 3, h));
      k.multiplyScalar(1 - 0.5 * gash * (1 - smooth(1, 4, h)));
      k.lerp(C(0x2f2b27), 1 - smooth(0.05, 0.6, h));
    },
  );
  c.big.turnLast(to);
  for (const [x, z, w, h] of heaps) {
    if (h < 2) continue;
    const p = v3(x, land(x, z) + h * 0.4, z).applyMatrix4(to);
    c.solids.push(boxCH(p.x, p.y, p.z, w * 0.5, h * 0.45, w * 0.42));
  }
  brokenPillows(
    c,
    90,
    () => {
      const a = rnd() * PI2;
      const q = 0.42 + rnd() ** 1.5 * 0.35;
      return [Math.cos(a) * W * q, Math.sin(a) * D * 1.7 * q];
    },
    ground,
    to,
  );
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
  'lava-over-ash': lavaOverAsh,
  'pillow-ridge': pillowRidge,
  'sand-scarp': sandScarp,
};
