/**
 * Titanic's finds. What each shows and what it rests on (data/landmarks/titanic/guide.json):
 *   double-bottom    the roughly 21 m section of the ship's bottom with its keel: cellular double
 *                    bottom, seen upside down with floors and girders where the plating is torn.
 *   crate-bottles    bottles still in the ranks of the crate that rotted from around them, a rank
 *                    of dishes standing in the sand, coal.
 *   boots            a pair of boots lying together, a bag, a bench frame.
 *   hull-fragment    riveted side plating with portholes standing in the sand by an empty bed.
 *   plaque           the 1986 bronze plaque on the stern.
 * Layouts are composed; the objects are of the kinds photographed there.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { runThrough, type Steps } from '../../../util/slices.js';
import type { FindSetId } from './sets.js';
import {
  bag,
  bathtub,
  benchFrame,
  boot,
  bottle,
  brokenBottle,
  cup,
  plate,
  porthole,
  stones,
} from './objects.js';
import {
  S,
  SurfaceBin,
  beam,
  curl,
  fbm3,
  groundPatch,
  rock,
  jitter,
  lathe,
  mod,
  slab,
  trs,
  tube,
  v3,
  type FindContext,
} from './kit.js';
import { crinoid, glassSponge } from './life.js';

const PI = Math.PI;

/** Ragged-edged plate in the XZ plane: `cut(u, v)` true where metal is missing. */
function* tornSheetSteps(
  w: number,
  l: number,
  nx: number,
  nz: number,
  y: (x: number, z: number) => number,
  gone: (x: number, z: number) => boolean,
  t = 0.03,
): Steps<THREE.BufferGeometry> {
  const pos: number[] = [];
  const idx: number[] = [];
  const at = (i: number, j: number, k: number) => k * (nx + 1) * (nz + 1) + j * (nx + 1) + i;
  for (const k of [0, 1])
    for (let j = 0; j <= nz; j++) {
      if (j > 0 && j % 8 === 0) yield;
      for (let i = 0; i <= nx; i++) {
        const x = (i / nx - 0.5) * w;
        const z = (j / nz - 0.5) * l;
        pos.push(x, y(x, z) - k * t, z);
      }
    }
  const has = (i: number, j: number) =>
    i >= 0 &&
    j >= 0 &&
    i < nx &&
    j < nz &&
    !gone(((i + 0.5) / nx - 0.5) * w, ((j + 0.5) / nz - 0.5) * l);
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  for (let j = 0; j < nz; j++) {
    if (j > 0 && j % 12 === 0) yield;
    for (let i = 0; i < nx; i++) {
      if (!has(i, j)) continue;
      quad(at(i, j, 0), at(i, j + 1, 0), at(i + 1, j + 1, 0), at(i + 1, j, 0));
      quad(at(i, j, 1), at(i + 1, j, 1), at(i + 1, j + 1, 1), at(i, j + 1, 1));
      if (!has(i - 1, j)) quad(at(i, j, 0), at(i, j, 1), at(i, j + 1, 1), at(i, j + 1, 0));
      if (!has(i + 1, j))
        quad(at(i + 1, j, 0), at(i + 1, j + 1, 0), at(i + 1, j + 1, 1), at(i + 1, j, 1));
      if (!has(i, j - 1)) quad(at(i, j, 0), at(i + 1, j, 0), at(i + 1, j, 1), at(i, j, 1));
      if (!has(i, j + 1))
        quad(at(i, j + 1, 0), at(i, j + 1, 1), at(i + 1, j + 1, 1), at(i + 1, j + 1, 0));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tornSheet(
  w: number,
  l: number,
  nx: number,
  nz: number,
  y: (x: number, z: number) => number,
  gone: (x: number, z: number) => boolean,
  t = 0.03,
): THREE.BufferGeometry {
  return runThrough(tornSheetSteps(w, l, nx, nz, y, gone, t));
}

/** Rows of rivet heads along a line. */
function rivets(c: FindContext, a: THREE.Vector3, b: THREE.Vector3, step: number, r = 0.035): void {
  const n = Math.max(1, Math.round((a.distanceTo(b) / step) * Math.min(1, c.detail + 0.2)));
  for (let i = 0; i <= n; i++) {
    const p = a.clone().lerp(b, i / n);
    c.fine.add(new THREE.SphereGeometry(r, 5, 3), S.rustPale, trs(p.x, p.y, p.z));
  }
}

function doubleBottom(c: FindContext): void {
  c.jobs.push(
    (function* () {
      const { rnd, seed, ground } = c;
      const L = 21;
      const W = 17;
      // Upside down: the outer bottom faces up, keel bar proud along its middle; the floors and
      // girders of the cellular bottom show where plating has gone and all round the torn edge.
      const rise = 1.75;
      const tilt = (x: number, z: number) =>
        0.55 +
        0.055 * z +
        0.05 * x -
        0.011 * x * x +
        0.35 * (fbm3(x * 0.16, 2, z * 0.16, seed, 2) - 0.5);
      const edge = (x: number, z: number) => {
        const n = fbm3(x * 0.35, 1, z * 0.35, seed + 4, 3) - 0.5;
        return Math.max(Math.abs(z) / (L / 2), Math.abs(x) / (W / 2)) + n * 0.42;
      };
      const hole = (x: number, z: number) =>
        edge(x, z) > 0.93 ||
        Math.hypot((x - 4.4) / 3.3, (z - 3.6) / 4.6) + (fbm3(x * 0.6, 5, z * 0.6, seed, 2) - 0.5) <
          0.95 ||
        Math.hypot((x + 5.4) / 2, (z + 5.5) / 2.6) + (fbm3(x * 0.8, 9, z * 0.8, seed, 2) - 0.5) <
          0.9;
      const nx = Math.round(46 * c.detail + 14);
      const nz = Math.round(56 * c.detail + 16);
      const top = (x: number, z: number) =>
        rise +
        tilt(x, z) +
        (hole(x + 0.5, z) || hole(x - 0.5, z) || hole(x, z + 0.5) ? 0.12 * Math.sin(z * 3 + x) : 0);
      const sheet = yield* tornSheetSteps(W, L, nx, nz, top, hole, 0.05);
      yield;
      c.big.add(sheet, S.rust, undefined, (x, _y, z, col) => {
        // Strakes: each run of plating rusts its own shade.
        const strake = Math.floor((x + 40) / 1.9);
        const plateN = Math.floor((z + 60 + (strake % 2) * 2.6) / 5.2);
        col.multiplyScalar(0.62 + 0.75 * fbm3(strake * 3.7, plateN * 2.9, 1.5, seed, 1));
        if (Math.abs(x) < 0.5) col.multiplyScalar(0.7);
      });
      yield;
      // Keel: a flat bar riveted along the centre, broken off proud of the plating at one end.
      c.big.add(
        jitter(new THREE.BoxGeometry(0.48, 0.12, L * 0.96, 2, 1, 40), 0.05, 0.6, seed),
        S.rustDark,
        new THREE.Matrix4().multiplyMatrices(trs(0, rise + 0.72, 0.2, -0.055), new THREE.Matrix4()),
      );
      // Transverse floors every 0.9 m with lightening holes, longitudinal girders between.
      const floors = Math.round(20 * Math.min(1, c.detail + 0.25));
      for (let i = 0; i < floors; i++) {
        if (i > 0 && i % 2 === 0) yield;
        const z = -L * 0.45 + (i / (floors - 1)) * L * 0.9;
        let x0 = -W / 2;
        let x1 = W / 2;
        while (x0 < 0 && edge(x0, z) > 1.02) x0 += 0.25;
        while (x1 > 0 && edge(x1, z) > 1.02) x1 -= 0.25;
        // One rib plate per cell, so a real hole can be cut in each.
        const cells = Math.max(2, Math.round((x1 - x0) / 1.9));
        for (let k = 0; k < cells; k++) {
          const a = x0 + ((x1 - x0) * k) / cells;
          const b = x0 + ((x1 - x0) * (k + 1)) / cells;
          const mid = (a + b) / 2;
          const torn = edge(mid, z) > 0.86;
          if (torn && rnd() < 0.3) continue;
          const w = b - a - 0.02;
          const h = 1.5 * (torn ? 0.55 + rnd() * 0.45 : 1);
          const sh = new THREE.Shape([
            new THREE.Vector2(-w / 2, 0),
            new THREE.Vector2(w / 2, 0),
            new THREE.Vector2(w / 2, -h),
            new THREE.Vector2(-w / 2, -h * (0.85 + rnd() * 0.15)),
          ]);
          const hr = Math.min(w * 0.28, h * 0.3);
          sh.holes.push(new THREE.Path().absellipse(0, -h * 0.5, hr, hr * 0.8, 0, PI * 2, true));
          const g = new THREE.ExtrudeGeometry(sh, {
            depth: 0.03,
            bevelEnabled: false,
            curveSegments: 6,
          });
          c.big.add(
            jitter(g, 0.03, 1.2, seed + i * 7 + k),
            S.rustDark,
            trs(mid, rise + tilt(mid, z) - 0.05, z, (rnd() - 0.5) * (torn ? 0.5 : 0.08)),
          );
          // Angle bar along the top edge of the floor.
          if (hole(mid, z))
            c.big.add(
              beam(v3(a, rise + tilt(a, z), z), v3(b, rise + tilt(b, z), z), 0.05, 0.05, 4),
              S.rustPale,
            );
        }
      }
      yield;
      for (const x of [-6.2, -4.2, -2.1, 2.1, 4.2, 6.2]) {
        let z0 = -L / 2;
        let z1 = L / 2;
        while (z0 < 0 && edge(x, z0) > 1) z0 += 0.3;
        while (z1 > 0 && edge(x, z1) > 1) z1 -= 0.3;
        const g = new THREE.BoxGeometry(0.03, 1.35, z1 - z0, 1, 2, 24).translate(
          0,
          0,
          (z0 + z1) / 2,
        );
        const p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const z = p.getZ(i);
          p.setXYZ(
            i,
            x + p.getX(i) + 0.05 * Math.sin(z * 1.7),
            p.getY(i) + rise + tilt(x, z) - 0.75,
            z,
          );
        }
        g.computeVertexNormals();
        c.big.add(g, S.rustDark);
      }
      yield;
      for (const x of [-7.6, -5.7, -3.8, -1.9, 0.32, -0.32, 1.9, 3.8, 5.7, 7.6]) {
        let run: THREE.Vector3 | null = null;
        for (let z = -L / 2; z <= L / 2; z += 1) {
          const ok = !hole(x, z);
          const p = v3(x, top(x, z) + 0.02, z);
          if (ok && !run) run = p;
          else if ((!ok || z + 1 > L / 2) && run) {
            const q = v3(x, top(x, z - 1) + 0.02, z - 1);
            if (q.distanceTo(run) > 0.8) rivets(c, run, q, 0.3);
            run = null;
          }
        }
        yield;
      }
      // Peeled plates at the break.
      for (let i = 0; i < 9; i++) {
        const a = rnd() * PI * 2;
        const len = 1.6 + rnd() * 2.6;
        const g = new THREE.BoxGeometry(1 + rnd() * 1.6, 0.05, len, 4, 1, 10).translate(
          0,
          0,
          len / 2,
        );
        curl(g, len, -(0.5 + rnd() * 1.6));
        const x = Math.cos(a) * W * 0.43;
        const z = Math.sin(a) * L * 0.43;
        c.big.add(
          jitter(g, 0.1, 1, seed + i),
          i % 3 ? S.rust : S.rustPale,
          trs(x, rise + tilt(x, z), z, -0.1, PI / 2 - a),
        );
      }
      yield;
      stones(c.fine, S.coal, Math.round(50 * c.detail), 14, [0.05, 0.2], rnd, ground);
      yield;
      hangingRust(c, 90, (i) => {
        const a = rnd() * PI * 2;
        const r = 0.78 + 0.12 * rnd();
        const x = Math.cos(a) * W * 0.5 * r;
        const z = Math.sin(a) * L * 0.5 * r;
        return i < 0 ? null : v3(x, rise + tilt(x, z) - 0.06, z);
      });
      c.solids.push(
        new THREE.Box3(v3(-W * 0.44, -1, -L * 0.44), v3(W * 0.44, rise + 0.5, L * 0.44)),
      );
    })(),
  );
}

/** Rusticles: tapered, knotted drips. */
export function hangingRust(
  c: FindContext,
  n: number,
  at: (i: number) => THREE.Vector3 | null,
  len: readonly [number, number] = [0.25, 1.1],
): void {
  const count = Math.round(n * c.detail);
  for (let i = 0; i < count; i++) {
    const p = at(i);
    if (!p) continue;
    const h = len[0] + (len[1] - len[0]) * c.rnd() ** 2;
    const r = 0.03 + h * 0.055;
    const g = lathe(
      [
        [r * 0.8, 0.02],
        [r * 1.05, -h * 0.14],
        [r * 0.7, -h * 0.3],
        [r * 0.85, -h * 0.45],
        [r * 0.4, -h * 0.72],
        [0, -h],
      ],
      6,
    );
    c.fine.add(g, i % 3 ? S.rustPale : S.rust, trs(p.x, p.y, p.z, 0, c.rnd() * 6, 0));
  }
}

/**
 * Half a crate of twelve by seven on its side, and two ranks of dishes. The rows hold where the wood
 * last held them and come apart from there: bottles rolled off the pile, plates gone over like
 * dominoes, a few broken, all of it sunk unevenly and under a century of silt.
 */
function crateBottles(c: FindContext): void {
  c.jobs.push(
    (function* () {
      const { rnd, ground, seed } = c;
      const segs = c.detail > 0.6 ? 14 : 9;
      const some = (k: number): number => (rnd() - 0.5) * 2 * k;
      const glass = () =>
        mod(rnd() < 0.7 ? S.glassGreen : S.glassBrown, { rough: 0.34, worn: 0.4 + rnd() * 0.3 });
      const pile = new SurfaceBin();
      const pitch = 0.108;
      // How far the pile has gone at place k: whole at the left, slumped and spread at the right.
      const gone = (k: number, row: number): number =>
        THREE.MathUtils.smoothstep(k + (row ? 1.6 : 0), 5.5, 11.5);
      for (let layer = 0; layer < 3; layer++)
        for (let row = 0; row < 2; row++) {
          for (let k = 0; k < 12 - layer; k++) {
            const g = gone(k + layer, row);
            const keep = [0.94, 0.86 - 0.95 * g, 0.6 - 1.2 * g][layer]!;
            if (rnd() > keep || (layer === 2 && k < 1)) continue;
            const loose = 0.25 + g;
            const x =
              (k - 5.5 + layer * 0.5) * pitch + some(0.016) + g * (0.07 * (k - 6) + some(0.05));
            const z = (row ? 0.18 : -0.18) * (1 + 0.35 * g) + some(0.03 + 0.09 * g);
            // The mud has taken them to different depths, the far end of the crate deepest.
            const sunk = layer ? 0 : 0.012 + 0.03 * rnd() + 0.018 * g;
            const y =
              ground(x, z) +
              0.036 -
              sunk +
              layer * 0.08 -
              (layer ? 0.024 + 0.03 * g : 0) +
              some(0.006);
            const m = trs(
              x,
              y,
              z,
              (row ? -1 : 1) * (PI / 2) + some(0.12 * loose + 0.03),
              some(0.13 + 0.5 * g),
              some(0.12 * loose),
            );
            if (rnd() < 0.07 + 0.1 * g) brokenBottle(pile, glass(), m, rnd);
            else bottle(pile, glass(), m, segs);
          }
          yield;
        }
      yield* pile.silt(ground, 0.62, 0.045);
      yield;
      c.big.addBin(pile);
      // What is left of the crate: a rotten side board under the pile's edge, slivers of its base,
      // two rusted straps.
      const board = (
        x: number,
        z: number,
        l: number,
        w: number,
        yaw: number,
        tip: number,
        i: number,
      ) => {
        const g = new THREE.BoxGeometry(l, 0.018, w, 12, 1, 3);
        const p = g.getAttribute('position');
        for (let v = 0; v < p.count; v++) {
          // Ends eaten back to points, edges gnawed.
          const u = Math.abs(p.getX(v)) / (l / 2);
          const n = fbm3(p.getX(v) * 9, i * 7, p.getZ(v) * 14, seed, 2);
          p.setZ(v, p.getZ(v) * (1 - 0.75 * u ** 5) * (0.62 + 0.7 * n));
          p.setY(v, p.getY(v) + 0.03 * (n - 0.5));
        }
        g.computeVertexNormals();
        wood.add(g, S.wood, trs(x, ground(x, z) + 0.012, z, tip, yaw, some(0.03)));
      };
      const wood = new SurfaceBin();
      board(-0.18, 0.47, 0.95, 0.13, 0.06, 0.32, 1);
      board(0.42, -0.45, 0.7, 0.07, -0.11, -0.1, 2);
      board(0.93, 0.18, 0.42, 0.09, 1.1, 0.05, 3);
      for (const x of [-0.45, 0.45])
        wood.add(
          tube(
            [
              v3(x, 0.02, -0.5),
              v3(x + 0.02, 0.05, -0.2),
              v3(x - 0.02, 0.03, 0.2),
              v3(x + 0.04, 0.02, 0.55),
            ].map((p) => p.setY(p.y + ground(p.x, p.z) - 0.02)),
            0.012,
            16,
            5,
          ),
          S.rustPale,
        );
      yield* wood.silt(ground, 0.7, 0.03);
      c.fine.addBin(wood);
      yield;
      // Strays, each settled into the mud its own way; one stands on its neck.
      const strays = new SurfaceBin();
      for (const [x, z, a, tip] of [
        [1.0, 0.5, 0.6, 1.72],
        [-0.95, 0.72, 2.2, 1.45],
        [0.35, 1.0, 1.1, 1.62],
        [-1.3, -0.35, 4, 1.2],
      ] as const)
        bottle(strays, glass(), trs(x, ground(x, z) + 0.014, z, tip, a), segs);
      brokenBottle(strays, glass(), trs(0.98, ground(0.98, 0.02) + 0.01, 0.02, 1.4, 5.1), rnd);
      yield;
      // The dishes: most of a rank still on edge, leaning more and more until the last lie flat on
      // each other; here and there one has gone from between.
      const dishes = new SurfaceBin();
      const pSegs = c.detail > 0.6 ? 24 : 16;
      let x = 0.95;
      let lean = 0.12;
      for (let i = 0; i < 14; i++) {
        x += 0.034 + 0.026 * rnd() + (i === 5 || i === 9 ? 0.06 : 0);
        lean = i < 9 ? 0.12 + 0.03 * i + some(0.1) : Math.min(1.42, lean + 0.2 + 0.12 * rnd());
        const z = -0.55 + some(0.022);
        const down = lean > 0.75 ? 0.125 * (1 - Math.cos(lean - 0.4)) : 0;
        plate(
          dishes,
          0.125,
          trs(
            x,
            ground(x, z) + 0.066 - down * 0.62 - 0.03 * rnd(),
            z,
            some(0.1),
            some(0.13),
            PI / 2 + lean,
          ),
          true,
          pSegs,
          i === 3 ? 0.35 : i === 11 ? 0.1 : 1,
        );
      }
      yield;
      // A second rank, little more than its rims above the mud.
      for (let i = 0; i < 7; i++) {
        const px = 1.05 + i * 0.043 + some(0.012);
        const pz = -0.86 + some(0.02);
        plate(
          dishes,
          0.095,
          trs(
            px,
            ground(px, pz) + 0.022 - 0.02 * rnd(),
            pz,
            some(0.09),
            some(0.1),
            PI / 2 + 0.3 + 0.07 * i,
          ),
          false,
          18,
        );
      }
      // Two that slid out, one of them in pieces.
      plate(
        dishes,
        0.125,
        trs(1.78, ground(1.78, -0.36) + 0.004, -0.36, 0.13, 0.4, 0.16),
        true,
        pSegs,
      );
      plate(
        dishes,
        0.125,
        trs(0.8, ground(0.8, -0.78) + 0.002, -0.78, -0.1, 2.2, 0.09),
        true,
        18,
        0.15,
      );
      plate(dishes, 0.13, trs(0.72, ground(0.72, 0.62) - 0.004, 0.62, 0.14, 0, 0.1), true, 18);
      cup(dishes, trs(0.78, ground(0.78, -0.3) + 0.014, -0.3, 0.5, 1, 0.9));
      cup(dishes, trs(1.62, ground(1.62, -0.16) - 0.02, -0.16, 0.2, 2.4, 0.22));
      cup(dishes, trs(-0.85, ground(-0.85, 0.1) + 0.01, 0.1, 1.2, 0.4, 0));
      yield* dishes.silt(ground, 0.62, 0.075);
      yield* strays.silt(ground, 0.7, 0.04);
      c.big.addBin(dishes);
      c.fine.addBin(strays);
      yield;
      // Mud the current has banked against one side of both: the seabed itself, in one mesh.
      const banks = (
        [
          [-0.05, -0.37, 0.85, 0.24, 0.085],
          [1.3, -0.68, 0.5, 0.2, 0.07],
          [0.6, 0.3, 0.34, 0.27, 0.055],
        ] as const
      ).map(([cx, cz, rx, rz, h], i) =>
        groundPatch(
          rx,
          rz,
          (px, pz) => ground(px + cx, pz + cz),
          (px, pz, t) => {
            const lump = fbm3((px + cx) * 4, i, (pz + cz) * 4, seed, 2);
            // Uneven in outline too: where it runs out it dips under the sand.
            return (
              h * (0.5 + lump) * (1 - t * t) - 0.05 * Math.max(0, t - 0.35 - 0.8 * (lump - 0.3))
            );
          },
          8,
          26,
          0.012,
        ).translate(cx, 0, cz),
      );
      const bank = new THREE.Mesh(mergeGeometries(banks, false)!);
      // The seabed shader takes a steep face for bare rock; these little ones are mud.
      const lie = bank.geometry.getAttribute('normal');
      const m = v3(0, 0, 0);
      for (let i = 0; i < lie.count; i++) {
        m.set(lie.getX(i) * 0.3, 1, lie.getZ(i) * 0.3).normalize();
        lie.setXYZ(i, m.x, m.y, m.z);
      }
      bank.name = 'mud-bank';
      bank.userData.seabed = true;
      c.beds.push(bank);
      yield;
      // Coal, thrown out of the bunkers when she broke.
      stones(
        c.big,
        S.coal,
        Math.round(38 * c.detail + 10),
        1.9,
        [0.03, 0.13],
        rnd,
        ground,
        [-1.1, -0.9],
      );
      yield;
      stones(c.fine, S.coal, Math.round(70 * c.detail), 4.5, [0.02, 0.1], rnd, ground);
    })(),
  );
}

function boots(c: FindContext): void {
  c.jobs.push(
    (function* () {
      const { ground, rnd } = c;
      // Lying together the way they came to rest, both on their outer sides, toes one way.
      const worn = new SurfaceBin();
      const leather = mod(S.leather, { rough: 0.8, worn: 0.75 });
      boot(worn, leather, -1, trs(-0.11, ground(-0.11, 0) + 0.035, 0.0, 0, 0.32, 1.28));
      boot(worn, leather, 1, trs(0.1, ground(0.1, 0.03) - 0.018, 0.03, -0.06, -0.08, -0.1), 0.35);
      yield;
      bag(worn, trs(-0.85, ground(-0.85, -0.55) - 0.055, -0.55, 0.05, 0.5, 0.16));
      yield;
      benchFrame(worn, trs(1.35, ground(1.35, -1.7) + 0.16, -1.7, 0, 0.35, -1.42));
      yield;
      bathtub(worn, trs(-2.1, ground(-2.1, -2.7) - 0.16, -2.7, 0.1, 0.5, 0.1));
      yield;
      yield* worn.silt(ground, 0.6, 0.07);
      yield;
      c.big.addBin(worn);
      const small = new SurfaceBin();
      plate(small, 0.12, trs(0.62, ground(0.62, 0.42) - 0.006, 0.42, 0.2, 0, -0.1), true, 24);
      cup(small, trs(-0.5, ground(-0.5, 0.5) + 0.012, 0.5, 1.3, 0.8, 0));
      bottle(
        small,
        mod(S.glassGreen, { rough: 0.34, worn: 0.5 }),
        trs(0.75, ground(0.75, -0.35) + 0.014, -0.35, PI / 2 + 0.12, 2.2),
      );
      yield* small.silt(ground, 0.85, 0.05);
      c.fine.addBin(small);
      yield;
      stones(c.fine, S.coal, Math.round(60 * c.detail), 4, [0.02, 0.09], rnd, ground);
    })(),
  );
}

function hullFragment(c: FindContext): void {
  c.jobs.push(
    (function* () {
      const { seed, ground, rnd } = c;
      // Side plating with two rows of portholes, standing on its torn lower edge and leaning back.
      const W = 7.6;
      const H = 5.2;
      const holes: [number, number, number][] = [
        [-2.4, 0.9, 0.3],
        [-0.3, 0.9, 0.3],
        [1.8, 0.95, 0.3],
        [-2.3, -1.2, 0.2],
        [-0.2, -1.2, 0.2],
        [2.1, -1.15, 0.2],
      ];
      const gone = (x: number, z: number) => {
        const n = fbm3(x * 0.5, 3, z * 0.5, seed, 3) - 0.5;
        if (Math.max(Math.abs(x) / (W / 2), Math.abs(z) / (H / 2)) + n * 0.5 > 0.97) return true;
        return holes.some(([hx, hz, r]) => Math.hypot(x - hx, z - hz) < r * 0.96);
      };
      const bend = (x: number, z: number) =>
        0.035 * x * x + 0.12 * Math.sin(z * 1.1) + 0.3 * (fbm3(x * 0.4, 7, z * 0.4, seed, 2) - 0.5);
      const lean = trs(0, ground(0, 0) + H * 0.42, 0, -1.22, 0.1);
      const res = c.detail > 0.6 ? 10 : 6;
      const sheet = yield* tornSheetSteps(
        W,
        H,
        Math.round(W * res),
        Math.round(H * res),
        bend,
        gone,
        0.05,
      );
      yield;
      c.big.add(sheet, S.rust, lean, (x, y, _z, col) => {
        col.multiplyScalar(
          0.55 + 0.85 * fbm3(Math.floor(x / 1.9) * 3.1, Math.floor(y / 1.3) * 2.3, 2, seed, 1),
        );
      });
      yield;
      for (const [x, z, r] of holes)
        porthole(
          c.big,
          r,
          new THREE.Matrix4().multiplyMatrices(lean, trs(x, bend(x, z) + 0.03, z, -PI / 2)),
        );
      yield;
      // Frames still riveted behind, running past the torn edge like ribs.
      for (let i = 0; i < 9; i++) {
        const x = -3.3 + i * 0.82;
        const len = H * (0.75 + rnd() * 0.5);
        const g = new THREE.BoxGeometry(0.09, 0.24, len, 1, 1, 14);
        const p = g.getAttribute('position');
        for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) - 0.16 + bend(x, p.getZ(k)));
        c.big.add(
          jitter(g, 0.05, 0.8, seed + i),
          S.rustDark,
          new THREE.Matrix4().multiplyMatrices(lean, trs(x, 0, (rnd() - 0.5) * 0.7)),
        );
      }
      yield;
      for (const z of [-1.95, -0.05, 1.85]) {
        for (let x = -3.2; x < 3.2; x += 0.16 / Math.min(1, c.detail + 0.2)) {
          if (gone(x, z)) continue;
          c.fine.add(
            new THREE.SphereGeometry(0.032, 5, 3),
            S.rustPale,
            new THREE.Matrix4().multiplyMatrices(lean, trs(x, bend(x, z) + 0.02, z)),
          );
        }
        yield;
      }
      // Plating left scattered round it.
      for (let i = 0; i < 12; i++) {
        const x = (rnd() - 0.5) * 13;
        const z = 1.5 + (rnd() - 0.3) * 8;
        const l = 0.5 + rnd() * 1.4;
        const g = curl(
          new THREE.BoxGeometry(0.4 + rnd(), 0.03, l, 3, 1, 8).translate(0, 0, l / 2),
          l,
          (rnd() - 0.3) * 1.6,
        );
        c.big.add(
          jitter(g, 0.05, 1.6, seed + i),
          i % 2 ? S.rust : S.rustPale,
          trs(x, ground(x, z) + 0.06, z, 0, rnd() * 6),
        );
      }
      yield;
      hangingRust(
        c,
        60,
        () => {
          const x = (rnd() - 0.5) * W * 0.8;
          const z = -H * 0.28 + rnd() * H * 0.5;
          if (gone(x, z)) return null;
          return v3(x, bend(x, z) - 0.2, z).applyMatrix4(lean);
        },
        [0.15, 0.6],
      );
      yield;
      stones(c.fine, S.coal, Math.round(40 * c.detail), 8, [0.04, 0.16], rnd, ground);
      c.solids.push(new THREE.Box3(v3(-W / 2, -1, -1.4), v3(W / 2, H * 0.85, 1)));
    })(),
  );
}

export const plaqueMaterial = (tex: THREE.Texture | null): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({
    color: tex ? 0x605b52 : 0x57472c,
    map: tex,
    bumpMap: tex,
    bumpScale: 3,
    roughness: 0.62,
    metalness: 0.4,
  });

/** The plaque's face: the dedication, cast proud in bronze. */
function plaqueTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 704;
  const x = cv.getContext('2d');
  if (!x) return null;
  x.fillStyle = '#6b4f24';
  x.fillRect(0, 0, 1024, 704);
  x.strokeStyle = '#d6ad62';
  x.lineWidth = 12;
  x.strokeRect(34, 34, 956, 636);
  x.lineWidth = 3;
  x.strokeRect(54, 54, 916, 596);
  x.fillStyle = '#e6c37c';
  x.textAlign = 'center';
  const line = (t: string, y: number, px: number) => {
    x.font = `600 ${px}px Georgia, "Times New Roman", serif`;
    x.fillText(t, 512, y);
  };
  line('IN MEMORY OF THOSE SOULS', 172, 50);
  line('WHO PERISHED WITH THE', 240, 50);
  line('“TITANIC”', 350, 96);
  line('APRIL 14–15, 1912', 440, 50);
  line('TITANIC HISTORICAL SOCIETY, INC.', 560, 34);
  line('1986', 610, 34);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function plaque(c: FindContext): void {
  const { seed, rnd } = c;
  // Sits on the poop deck: this prop is placed at deck height, so y = 0 is steel, not sand.
  const flat = () => 0;
  c.big.add(
    tornSheet(
      5.2,
      4.2,
      30,
      24,
      (x, z) => -0.04 + 0.08 * (fbm3(x, 1, z, seed, 2) - 0.5),
      (x, z) =>
        Math.max(Math.abs(x) / 2.6, Math.abs(z) / 2.1) +
          (fbm3(x * 0.8, 3, z * 0.8, seed, 2) - 0.5) * 0.4 >
        0.95,
    ),
    S.rust,
    undefined,
    (x, _y, _z, col) =>
      col.multiplyScalar(0.6 + 0.7 * fbm3(Math.floor(x / 0.65) * 2.2, 1, 1, seed, 1)),
  );
  // The plaque propped on its little stand, tilted to be read.
  const m = trs(0, 0.36, 0, -0.62, 0, 0.02);
  c.big.add(
    slab(
      [
        [-0.5, -0.345],
        [0.5, -0.345],
        [0.5, 0.345],
        [-0.5, 0.345],
      ],
      0.035,
      0.014,
    ),
    S.bronze,
    m,
  );
  for (const x of [-0.44, 0.44])
    for (const y of [-0.29, 0.29])
      c.big.add(
        new THREE.SphereGeometry(0.022, 10, 6),
        S.brass,
        m.clone().multiply(trs(x, y, 0.032)),
      );
  for (const x of [-0.3, 0.3])
    c.big.add(beam(v3(x, 0.4, -0.12), v3(x, 0, -0.42), 0.018, 0.018, 6), S.verdigris);
  const tex = plaqueTexture();
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.98, 0.674).applyMatrix4(m.clone().multiply(trs(0, 0, 0.034))),
    plaqueMaterial(tex),
  );
  face.name = 'plaque-face';
  c.extra.push(face);
  // The rail beside it, bent over, and a bollard pair; rust hangs from everything.
  for (let i = 0; i < 6; i++) {
    const x = -2.3 + i * 0.92;
    c.big.add(
      tube([v3(x, 0, -1.35), v3(x + 0.02, 0.6, -1.4), v3(x + 0.05, 1.05, -1.62)], 0.032, 10, 6),
      S.rust,
    );
  }
  for (const [y, z] of [
    [1.05, -1.62],
    [0.7, -1.44],
    [0.36, -1.38],
  ] as const)
    c.big.add(
      tube(
        [
          v3(-2.5, y, z),
          v3(-0.8, y + 0.03, z - 0.03),
          v3(0.9, y - 0.06, z),
          v3(2.5, y - 0.16, z + 0.06),
        ],
        0.027,
        30,
        6,
      ),
      S.rust,
    );
  for (const x of [1.35, 1.95]) {
    c.big.add(
      lathe(
        [
          [0.2, 0],
          [0.17, 0.08],
          [0.15, 0.5],
          [0.21, 0.56],
          [0.21, 0.62],
          [0, 0.65],
        ],
        16,
      ),
      S.rustDark,
      trs(x, 0, -0.4),
    );
  }
  hangingRust(
    c,
    70,
    () => v3(-2.4 + rnd() * 4.8, [1.04, 0.69, 0.35][Math.floor(rnd() * 3)]!, -1.5 + rnd() * 0.12),
    [0.08, 0.4],
  );
  stones(c.fine, S.rustPale, Math.round(40 * c.detail), 2.2, [0.02, 0.07], rnd, flat);
}

function iceRaftedBoulder(c: FindContext): void {
  c.jobs.push(
    (function* () {
      const { rnd, ground, seed } = c;
      // Stones the size of a van, dropped from melting icebergs onto mud with no rock of its own;
      // the only hard ground for miles, so everything that needs a foothold is on it.
      const g = rock(5.6, 4.1, 4.6, seed, 11, 16, 0.05);
      yield;
      const granite = { color: 0x57534e, rough: 0.85, relief: 0.05, freq: 6, worn: 0.75 };
      c.big.add(g, granite, trs(0, ground(0, 0) + 1.35, 0, 0.1, 0.4, 0.16));
      yield;
      c.big.add(
        rock(2.4, 1.7, 2, seed + 3, 8, 8),
        mod(granite, { color: 0x6a5248 }),
        trs(4, ground(4, 1.5) + 0.45, 1.5, 0, 1),
      );
      yield;
      c.big.add(
        rock(1.3, 1, 1.1, seed + 9, 8, 6),
        granite,
        trs(-3.7, ground(-3.7, 2) + 0.25, 2, 0.2, 2),
      );
      yield;
      for (let i = 0; i < 9; i++) {
        if (i > 0 && i % 2 === 0) yield;
        const a = i * 2.4;
        const r = 0.5 + 1.5 * (i / 9);
        crinoid(
          c.big,
          trs(Math.cos(a) * r * 1.2, ground(0, 0) + 3.05 - r * 0.28, Math.sin(a) * r * 0.85, 0, a),
          0.75 + rnd() * 0.6,
          rnd,
          i % 3 ? 0xd9a441 : 0xc9603a,
        );
      }
      yield;
      glassSponge(c.big, trs(-1.6, ground(0, 0) + 2.7, 1.2, 0.2, 0, 0.35), 0.8, rnd);
      yield;
      glassSponge(c.big, trs(1.9, ground(0, 0) + 2.5, 0.8, 0.2, 0, -0.3), 0.6, rnd);
      yield;
      stones(c.fine, granite, Math.round(40 * c.detail), 9, [0.05, 0.4], rnd, ground);
      c.solids.push(new THREE.Box3(v3(-2.6, -1, -2.1), v3(2.6, 3, 2.1)));
    })(),
  );
}

export const TITANIC_SETS = {
  'titanic-double-bottom': doubleBottom,
  'titanic-crate-bottles': crateBottles,
  'titanic-boots': boots,
  'titanic-hull-fragment': hullFragment,
  'titanic-plaque': plaque,
  'ice-rafted-boulder': iceRaftedBoulder,
} satisfies Partial<Record<FindSetId, (c: FindContext) => void>>;
