/**
 * Sculpting by distance field: rounded primitives melted into one another and meshed once at load
 * (naive surface nets). For things that grew or eroded rather than were built: carbonate towers,
 * sulfide chimneys, undercut ledges. The skin is continuous, with no shells poking through shells,
 * so lamps and sonar trace one silhouette.
 *
 * Only blocks of cells near the surface are evaluated, each against the few primitives that
 * reach it, so a 60 m tower at half-metre detail takes some tens of milliseconds.
 */

import * as THREE from 'three';
import { sliced, type Steps } from '../../../util/slices.js';

export interface Prim {
  /** Signed distance (m), roughly; negative inside. */
  d: (x: number, y: number, z: number) => number;
  /** Bounding sphere, for culling. */
  c: readonly [number, number, number];
  r: number;
  /** Blend width (m) with everything before it. */
  k: number;
  /** Carve this shape out of everything before it instead of adding it. */
  cut?: boolean;
}

const N = 32;
let table: Float32Array | null = null;

/**
 * Value noise 0..1 from a small repeating table: about ten times cheaper than hashing, which is what
 * makes displacing a hundred thousand samples at load affordable. Repeats every 32 units.
 */
export function noise(x: number, y: number, z: number): number {
  if (!table) {
    table = new Float32Array(N * N * N);
    let a = 0x9e3779b9;
    for (let i = 0; i < table.length; i++) {
      a = (Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
      const t = Math.imul(a ^ (a >>> 13), 0x297a2d39);
      table[i] = ((t ^ (t >>> 16)) >>> 0) / 4294967296;
    }
  }
  const t = table;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  let u = x - xi;
  let v = y - yi;
  let w = z - zi;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  w = w * w * (3 - 2 * w);
  const x0 = xi & 31;
  const x1 = (xi + 1) & 31;
  const y0 = (yi & 31) << 5;
  const y1 = ((yi + 1) & 31) << 5;
  const z0 = (zi & 31) << 10;
  const z1 = ((zi + 1) & 31) << 10;
  const a0 = t[z0 + y0 + x0]! * (1 - u) + t[z0 + y0 + x1]! * u;
  const a1 = t[z0 + y1 + x0]! * (1 - u) + t[z0 + y1 + x1]! * u;
  const b0 = t[z1 + y0 + x0]! * (1 - u) + t[z1 + y0 + x1]! * u;
  const b1 = t[z1 + y1 + x0]! * (1 - u) + t[z1 + y1 + x1]! * u;
  return (a0 * (1 - v) + a1 * v) * (1 - w) + (b0 * (1 - v) + b1 * v) * w;
}

/** Two octaves of `noise`, offset by `seed`. */
export function noise2(x: number, y: number, z: number, seed: number): number {
  const s = (seed % 97) * 1.37;
  return (
    0.66 * noise(x + s, y + s * 0.7, z + s * 1.3) +
    0.34 * noise(x * 2.1 + s * 1.9, y * 2.1 + 5.3, z * 2.1 + s)
  );
}

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** A tapering round column from `a` (radius `ra`) to `b` (radius `rb`). */
export function cone(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  ra: number,
  rb: number,
  k = Math.min(ra, 2),
  /** >1 pinches the taper toward the foot (a flared base). */
  curve = 1,
): Prim {
  const [ax, ay, az] = a;
  const bx = b[0] - ax;
  const by = b[1] - ay;
  const bz = b[2] - az;
  const l2 = bx * bx + by * by + bz * bz;
  return {
    d: (x, y, z) => {
      const px = x - ax;
      const py = y - ay;
      const pz = z - az;
      const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / l2));
      const q = curve === 1 ? t : 1 - (1 - t) ** curve;
      return (
        Math.sqrt((px - bx * t) ** 2 + (py - by * t) ** 2 + (pz - bz * t) ** 2) -
        (ra + (rb - ra) * q)
      );
    },
    c: [ax + bx / 2, ay + by / 2, az + bz / 2],
    r: Math.sqrt(l2) / 2 + Math.max(ra, rb),
    k,
  };
}

/** An ellipsoid of half-axes (rx, ry, rz). */
export function blob(
  c: readonly [number, number, number],
  rx: number,
  ry: number,
  rz: number,
  k = Math.min(rx, ry, rz) * 0.6,
): Prim {
  return {
    d: (x, y, z) => ellipsoid(x - c[0], y - c[1], z - c[2], rx, ry, rz),
    c,
    r: Math.max(rx, ry, rz),
    k,
  };
}

/** A box of half-sizes (hx, hy, hz) turned by `yaw` and tipped by `pitch`, its edges rounded by `r`. */
export function box(
  c: readonly [number, number, number],
  hx: number,
  hy: number,
  hz: number,
  yaw = 0,
  r = 0.1,
  k = 0.2,
  pitch = 0,
): Prim {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return {
    d: (x, y, z) => {
      const px = x - c[0];
      const py = y - c[1];
      const pz = z - c[2];
      const u = px * cy - pz * sy;
      const w0 = px * sy + pz * cy;
      const v = py * cp + w0 * sp;
      const w = w0 * cp - py * sp;
      const qx = Math.abs(u) - hx + r;
      const qy = Math.abs(v) - hy + r;
      const qz = Math.abs(w) - hz + r;
      return (
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
        Math.min(Math.max(qx, qy, qz), 0) -
        r
      );
    },
    c,
    r: Math.hypot(hx, hy, hz),
    k,
  };
}

/** The same shape, carved out. */
export const carve = (p: Prim, k = p.k): Prim => ({ ...p, k, cut: true });

function ellipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2);
  if (k0 < 1e-5) return -Math.min(rx, ry, rz);
  const k1 = Math.sqrt((x / (rx * rx)) ** 2 + (y / (ry * ry)) ** 2 + (z / (rz * rz)) ** 2);
  return (k0 * (k0 - 1)) / k1;
}

/**
 * A flange: a shelf standing out from a wall, domed on top and hollow beneath, so that it can hold
 * a pool of rising water upside down.
 */
export function flange(
  c: readonly [number, number, number],
  r: number,
  thick: number,
  k = 0.4,
): Prim {
  return {
    d: (x, y, z) => {
      const px = x - c[0];
      const py = y - c[1];
      const pz = z - c[2];
      const outer = ellipsoid(px, py, pz, r, thick, r);
      const cup = ellipsoid(px, py + thick * 0.62, pz, r * 0.86, thick * 0.9, r * 0.86);
      return Math.max(outer, -cup);
    },
    c,
    r: r * 1.05,
    k,
  };
}

export interface SculptOptions {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Cell size (m): the smallest feature kept is about two cells. */
  cell: number;
  /** Outward push (m) added near the surface: drips, terraces, pits. */
  displace?: (x: number, y: number, z: number) => number;
  /** Drop skin below this height at (x, z): what the seabed hides is not worth drawing. */
  floor?: (x: number, z: number) => number;
  /** Largest absolute displacement. */
  amp?: number;
}

const B = 6;

export function sculpt(prims: readonly Prim[], o: SculptOptions): THREE.BufferGeometry {
  return sliced(
    () => sculptSteps(prims, o),
    (g) => g.clone(),
  );
}

function* sculptSteps(prims: readonly Prim[], o: SculptOptions): Steps<THREE.BufferGeometry> {
  const { min, max, cell } = o;
  const amp = o.displace ? (o.amp ?? 0.5) : 0;
  const n = [0, 1, 2].map((i) => Math.ceil((max[i]! - min[i]!) / cell / B) * B + 1);
  const [nx, ny, nz] = n as [number, number, number];
  const field = new Float32Array(nx * ny * nz).fill(1e3);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  const half = (B * cell * Math.sqrt(3)) / 2;
  const maxK = prims.reduce((m, p) => Math.max(m, p.k), 0);
  let near: Prim[] = [];
  const base = (x: number, y: number, z: number): number => {
    let d = 1e3;
    for (const p of near) {
      const e = p.d(x, y, z);
      if (p.cut) d = -smin(-d, e, p.k);
      else d = d > 900 ? e : smin(d, e, p.k);
    }
    return d;
  };
  const band = amp + cell * 1.8;
  const value = (x: number, y: number, z: number): number => {
    const d = base(x, y, z);
    return o.displace && Math.abs(d) < band ? d - o.displace(x, y, z) : d;
  };
  // Blocks share their faces, so each fills cells 0..B inclusive.
  for (let bk = 0; bk < nz - 1; bk += B)
    for (let bj = 0; bj < ny - 1; bj += B) {
      yield;
      for (let bi = 0; bi < nx - 1; bi += B) {
        if (bi > 0 && bi % (B * 3) === 0) yield;
        const cx = min[0] + (bi + B / 2) * cell;
        const cy = min[1] + (bj + B / 2) * cell;
        const cz = min[2] + (bk + B / 2) * cell;
        near = [];
        for (const p of prims) {
          const dx = cx - p.c[0];
          const dy = cy - p.c[1];
          const dz = cz - p.c[2];
          const q = p.r + half + p.k + amp + cell * 2;
          if (dx * dx + dy * dy + dz * dz < q * q) near.push(p);
        }
        if (!near.length) continue;
        const mid = base(cx, cy, cz);
        // Within the block, only what can still touch the surface is worth asking.
        near = near.filter((p) => p.d(cx, cy, cz) < Math.max(mid, 0) + 2 * half + p.k + amp);
        const skip = Math.abs(mid) > half + maxK * 0.25 + amp + cell * 2;
        if (skip && mid > 0) continue;
        for (let k = 0; k <= B; k++)
          for (let j = 0; j <= B; j++)
            for (let i = 0; i <= B; i++) {
              const a = at(bi + i, bj + j, bk + k);
              if (skip) {
                if (field[a]! > 900) field[a] = -1e3;
              } else
                field[a] = value(
                  min[0] + (bi + i) * cell,
                  min[1] + (bj + j) * cell,
                  min[2] + (bk + k) * cell,
                );
            }
      }
    }
  // One vertex per cell the surface crosses, at the mean of its edge crossings.
  const vert = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) {
    yield;
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]!;
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let m = 0;
        for (let c = 0; c < 8; c++)
          for (const b of [1, 2, 4]) {
            if (c & b) continue;
            const e = c | b;
            const v0 = corner[c]!;
            const v1 = corner[e]!;
            if (v0 < 0 === v1 < 0) continue;
            const t = v0 / (v0 - v1);
            sx += (c & 1) + (b === 1 ? t : 0);
            sy += ((c >> 1) & 1) + (b === 2 ? t : 0);
            sz += (c >> 2) + (b === 4 ? t : 0);
            m++;
          }
        vert[at(i, j, k)] = pos.length / 3;
        pos.push(
          min[0] + (i + sx / m) * cell,
          min[1] + (j + sy / m) * cell,
          min[2] + (k + sz / m) * cell,
        );
      }
  }
  yield;
  const hidden = new Uint8Array(pos.length / 3);
  if (o.floor)
    for (let v = 0; v < hidden.length; v++) {
      if (v > 0 && v % 1500 === 0) yield;
      if (pos[v * 3 + 1]! < o.floor(pos[v * 3]!, pos[v * 3 + 2]!)) hidden[v] = 1;
    }
  yield;
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (hidden[a]! + hidden[b]! + hidden[c]! + hidden[d]! === 4) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    if (k % 4 === 0) yield;
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const v = field[at(i, j, k)]! < 0;
        if (v !== field[at(i + 1, j, k)]! < 0)
          quad(
            vert[at(i, j - 1, k - 1)]!,
            vert[at(i, j, k - 1)]!,
            vert[at(i, j, k)]!,
            vert[at(i, j - 1, k)]!,
            !v,
          );
        if (v !== field[at(i, j + 1, k)]! < 0)
          quad(
            vert[at(i - 1, j, k - 1)]!,
            vert[at(i - 1, j, k)]!,
            vert[at(i, j, k)]!,
            vert[at(i, j, k - 1)]!,
            !v,
          );
        if (v !== field[at(i, j, k + 1)]! < 0)
          quad(
            vert[at(i - 1, j - 1, k)]!,
            vert[at(i, j - 1, k)]!,
            vert[at(i, j, k)]!,
            vert[at(i - 1, j, k)]!,
            !v,
          );
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  yield;
  g.computeVertexNormals();
  yield;
  g.userData.ao = yield* occlusionSteps(g, field, [nx, ny, nz], min, cell);
  return g;
}

/**
 * How open each vertex is to the water around it, 0 (buried in a cleft) to 1: the field sampled a
 * few steps out along the normal. Far from the lamps this is all the form there is.
 */
function* occlusionSteps(
  g: THREE.BufferGeometry,
  field: Float32Array,
  n: readonly [number, number, number],
  min: readonly [number, number, number],
  cell: number,
): Steps<Float32Array> {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const out = new Float32Array(pos.count);
  const [nx, ny, nz] = n;
  const [mx, my, mz] = min;
  const steps = [2, 4, 8] as const;
  const weights = [0.3, 0.3, 0.4] as const;
  for (let v = 0; v < pos.count; v++) {
    if (v > 0 && v % 800 === 0) yield;
    const px = (pos.getX(v) - mx) / cell;
    const py = (pos.getY(v) - my) / cell;
    const pz = (pos.getZ(v) - mz) / cell;
    const rx = nor.getX(v);
    const ry = nor.getY(v);
    const rz = nor.getZ(v);
    let open = 1;
    for (let s = 0; s < 3; s++) {
      const step = steps[s]!;
      const weight = weights[s]!;
      const i = Math.round(px + rx * step);
      const j = Math.round(py + ry * step);
      const k = Math.round(pz + rz * step);
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
      const d = field[i + nx * (j + ny * k)]!;
      open -= weight * (1 - Math.min(1, Math.max(0, d / (step * cell * 0.9))));
    }
    out[v] = open;
  }
  return out;
}
