/**
 * Riveted side plating, modelled rather than drawn: strakes of 8 m plates laid
 * in and out as the Olympic class was built (every second strake stands proud
 * and laps its neighbours), each plate dished between the frames, sprung a
 * little out of true and buckled where the hull bent.
 *
 * With it comes the hull's own stain map: rust that has run down from every
 * porthole, lap and hawse, painted once over the whole side. It never repeats,
 * because it is the ship's own drip pattern and not a tile.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sliced, type Steps } from '../../../util/slices.js';
import { loftPoint, type LoftSpec } from './kit.js';
import { hullFrame } from './ship.js';
import { mulberry32, valueNoise3 } from './shared.js';

/** Plate length along the hull (m), as the steel shader's grid has it. */
export const PLATE_M = 8;
/** How far an outer strake stands off its neighbours (m). */
const PROUD = 0.06;

export interface PlatingSpec {
  /** Strake boundaries at station s, bottom up; the count must not change along the hull. */
  seams: (s: number) => readonly number[];
  /** Spacing of the grid along the hull (m) at s. */
  step: (s: number) => number;
  /** Rows of quads up each strake. */
  rows: number;
  /** Extra depth of buckling (m) at (s, y). */
  buckle: (s: number, y: number) => number;
  /** 0 keeps the plates fair there, 1 lets them wander. */
  loose?: (s: number, y: number) => number;
  /** True where there is no plating. */
  open?: (s: number, y: number, side: -1 | 1) => boolean;
  /** A second set of strakes over part of the length (the superstructure sides). */
  from?: number;
  to?: number;
}

export interface Plated {
  geometry: THREE.BufferGeometry;
  /** Plate-grid UVs for the steel shader. */
  uv: Float32Array;
}

/** The outward push of the plating (m) at a point of the side: also seats fittings on it. */
export function plateRelief(
  o: PlatingSpec,
  s: number,
  y: number,
  side: -1 | 1,
  row: number,
  seed: number,
): number {
  const loose = o.loose?.(s, y) ?? 1;
  const plate = Math.floor(s / PLATE_M + 0.5 * (row & 1));
  const own = valueNoise3(plate * 3.7 + 0.5, row * 5.1 + 0.5, side * 2.3, seed) - 0.5;
  const dish = valueNoise3(s * 0.42, y * 0.8, side * 3.1, seed ^ 0x35) - 0.5;
  const bend = valueNoise3(s * 0.16, y * 0.22, side * 1.9, seed ^ 0x71) - 0.5;
  return (row & 1 ? PROUD : 0) + loose * (0.03 * own + 0.1 * dish + 2 * o.buckle(s, y) * bend);
}

export function platedSides(spec: LoftSpec, o: PlatingSpec, seed: number): Plated {
  return sliced(
    () => platedSidesSteps(spec, o, seed),
    (done) => ({ geometry: done.geometry.clone(), uv: done.uv.slice() }),
  );
}

function* platedSidesSteps(spec: LoftSpec, o: PlatingSpec, seed: number): Steps<Plated> {
  const from = o.from ?? 0;
  const to = o.to ?? spec.L;
  const st: number[] = [from];
  while (st[st.length - 1]! < to) {
    const s = st[st.length - 1]!;
    st.push(Math.min(to, s + o.step(s)));
  }
  const parts: THREE.BufferGeometry[] = [];
  const n = o.seams(from).length - 1;
  const p = new THREE.Vector3();
  const strip = function* (
    side: -1 | 1,
    row: number,
    heights: (s: number) => readonly number[],
    push: (s: number, y: number, k: number) => number,
    v: (k: number) => number,
  ): Steps<void> {
    const nk = heights(from).length;
    const pos = new Float32Array(st.length * nk * 3);
    const uv = new Float32Array(st.length * nk * 2);
    const idx: number[] = [];
    for (let i = 0; i < st.length; i++) {
      if (i > 0 && i % 25 === 0) yield;
      const s = st[i]!;
      const ys = heights(s);
      for (let k = 0; k < nk; k++) {
        const y = ys[k]!;
        const f = hullFrame(spec, THREE.MathUtils.clamp(s, 0.3, spec.L - 0.3), y, side);
        loftPoint(spec, s, y, side, p).addScaledVector(f.n, push(s, y, k));
        // Both sides close on the stem bar.
        if (s < 0.6) p.x = side * Math.max(0.05, Math.abs(p.x));
        const at = i * nk + k;
        pos[at * 3] = p.x;
        pos[at * 3 + 1] = p.y;
        pos[at * 3 + 2] = p.z;
        uv[at * 2] = s / PLATE_M;
        uv[at * 2 + 1] = (row + v(k)) / 4;
        if (!i || !k) continue;
        const sm = (s + st[i - 1]!) / 2;
        if (o.open?.(sm, (y + ys[k - 1]!) / 2, side)) continue;
        const a = at - nk - 1;
        const b = at - 1;
        const d = at - nk;
        if (side < 0) idx.push(a, b, at, a, at, d);
        else idx.push(a, at, b, a, d, at);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g.toNonIndexed());
    g.dispose();
  };
  for (const side of [-1, 1] as const)
    for (let r = 0; r < n; r++) {
      const outer = (r & 1) === 1;
      const under = outer ? 0 : 0.12;
      const lift = (s: number, y: number): number => plateRelief(o, s, y, side, r, seed);
      yield* strip(
        side,
        r,
        (s) => {
          const q = o.seams(s);
          const y0 = q[r]! - (r ? under : 0);
          const y1 = q[r + 1]! + (r < n - 1 ? under : 0);
          return Array.from({ length: o.rows + 1 }, (_, k) => y0 + ((y1 - y0) * k) / o.rows);
        },
        lift,
        (k) => THREE.MathUtils.clamp(k / o.rows, 0.002, 0.998),
      );
      yield;
      if (!outer) continue;
      // The plate's own edge, top and bottom: a step the lamps can catch.
      for (const e of [0, 1] as const) {
        yield* strip(
          side,
          r,
          (s) => {
            const y = o.seams(s)[r + e]!;
            return [y, y];
          },
          (s, y, k) => lift(s, y) - (k === e ? PROUD + 0.16 : 0),
          () => (e ? 0.998 : 0.002),
        );
        yield;
      }
    }
  const merged = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  const uv = (merged.getAttribute('uv').array as Float32Array).slice();
  return { geometry: merged, uv };
}

// ------------------------------------------------------------- the stain map

const MAP_W = 2048;
const MAP_H = 256;

/** Rust runs over one hull: u along it, v up it, port in the lower half and starboard above. */
export class HullStains {
  private readonly px = new Uint8Array(MAP_W * MAP_H * 2);

  constructor(
    readonly length: number,
    readonly y0: number,
    readonly y1: number,
  ) {}

  /** A run from (s, y) down `len` metres: `width` across at the top, thinning and wandering as it goes. */
  run(
    s: number,
    y: number,
    side: -1 | 1,
    len: number,
    width: number,
    strength: number,
    rnd: () => number,
  ): void {
    const half = MAP_H / 2;
    const perS = MAP_W / this.length;
    const perY = half / (this.y1 - this.y0);
    const row0 = (y - this.y0) * perY;
    const steps = Math.max(1, Math.round(len * perY));
    let x = s * perS;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const row = Math.round(row0 - i);
      if (row < 1 || row > half - 2) continue;
      x += (rnd() - 0.5) * 0.35;
      const w = Math.max(0.5, (width / 2) * perS * (1 - 0.6 * t));
      const a = strength * (1 - t) ** 0.8 * (0.8 + 0.4 * rnd());
      for (let c = Math.floor(x - w - 1); c <= x + w + 1; c++) {
        if (c < 0 || c >= MAP_W) continue;
        const k = Math.max(0, 1 - Math.abs(c - x) / (w + 0.7));
        const at = ((side > 0 ? half : 0) + row) * MAP_W + c;
        this.px[at * 2] = Math.min(255, this.px[at * 2]! + 255 * a * k);
      }
    }
  }

  /** A dark weep or shadow disc round something set into the side (hawse, porthole). */
  ring(s: number, y: number, side: -1 | 1, r: number, strength: number): void {
    const half = MAP_H / 2;
    const perS = MAP_W / this.length;
    const perY = half / (this.y1 - this.y0);
    for (let j = Math.floor((y - r - this.y0) * perY); j <= (y + r - this.y0) * perY; j++) {
      if (j < 1 || j > half - 2) continue;
      for (let c = Math.floor((s - r) * perS); c <= (s + r) * perS; c++) {
        if (c < 0 || c >= MAP_W) continue;
        const d = Math.hypot(c / perS - s, j / perY + this.y0 - y) / r;
        const at = (((side > 0 ? half : 0) + j) * MAP_W + c) * 2 + 1;
        this.px[at] = Math.min(255, this.px[at]! + 255 * strength * Math.max(0, 1 - d));
      }
    }
  }

  /** Raw RG pixel buffer for sliced stain passes. */
  pixels(): Uint8Array {
    return this.px;
  }

  /** Copy pixel data from another `HullStains` result (used by sliced stain painting). */
  mergePixels(from: Uint8Array): void {
    for (let i = 0; i < this.px.length; i++) {
      const v = this.px[i]! + from[i]!;
      this.px[i] = v > 255 ? 255 : v;
    }
  }

  texture(): THREE.DataTexture {
    const t = new THREE.DataTexture(this.px, MAP_W, MAP_H, THREE.RGFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  /** `uv1` for a hull geometry: only points on the side plating read the map. */
  attach(
    g: THREE.BufferGeometry,
    count: number,
    stationOf: (z: number, y: number) => number,
  ): void {
    const pos = g.getAttribute('position');
    const out = new Float32Array(pos.count * 2).fill(-1);
    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      const v = THREE.MathUtils.clamp((y - this.y0) / (this.y1 - this.y0), 0.01, 0.99) * 0.5;
      out[i * 2] = stationOf(pos.getZ(i), y) / this.length;
      out[i * 2 + 1] = pos.getX(i) > 0 ? 0.5 + v : v;
    }
    g.setAttribute('uv1', new THREE.BufferAttribute(out, 2));
  }
}

/** Let a hull weep: from its openings, from the laps it has, and over its deck edge. */
export function weepHull(
  stains: HullStains,
  o: {
    seed: number;
    /** Stations the plating covers. */
    s0: number;
    s1: number;
    top: (s: number) => number;
    /** Openings, as station, height and side. */
    openings: readonly (readonly [number, number, -1 | 1])[];
    /** Heights rust starts from at s (laps); empty for a welded hull. */
    laps: (s: number) => readonly number[];
    /** Runs per metre of hull and side, over the deck edge. */
    edge: number;
  },
): void {
  const px = sliced(
    function* (): Steps<Uint8Array> {
      const tmp = new HullStains(stains.length, stains.y0, stains.y1);
      const rnd = mulberry32(o.seed);
      for (let i = 0; i < o.openings.length; i++) {
        if (i > 0 && i % 40 === 0) yield;
        const [s, y, side] = o.openings[i]!;
        tmp.ring(s, y, side, 0.5, 0.75);
        if (rnd() < 0.8)
          tmp.run(s, y - 0.25, side, 0.8 + 3.2 * rnd() ** 1.6, 0.3, 0.5 + 0.5 * rnd(), rnd);
      }
      const len = o.s1 - o.s0;
      for (const side of [-1, 1] as const) {
        for (let i = 0; i < len * 3; i++) {
          if (i > 0 && i % 80 === 0) yield;
          const s = o.s0 + rnd() * len;
          const laps = o.laps(s);
          if (!laps.length) break;
          const y = laps[Math.floor(rnd() * laps.length)]!;
          if (valueNoise3(s * 0.12, y, side, o.seed ^ 0x44) < 0.42) continue;
          tmp.run(s, y, side, 0.4 + 2.4 * rnd() ** 2, 0.12 + 0.3 * rnd(), 0.4 + 0.5 * rnd(), rnd);
        }
        yield;
        for (let i = 0; i < len * o.edge; i++) {
          if (i > 0 && i % 60 === 0) yield;
          const s = o.s0 + rnd() * len;
          tmp.run(
            s,
            o.top(s),
            side,
            1 + 7 * rnd() ** 2,
            0.15 + 0.6 * rnd(),
            0.35 + 0.5 * rnd(),
            rnd,
          );
        }
        yield;
      }
      return tmp.pixels();
    },
    (done) => done,
  );
  stains.mergePixels(px);
}
