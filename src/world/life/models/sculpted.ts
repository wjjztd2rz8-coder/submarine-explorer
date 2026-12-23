/**
 * The animals people stop to look at, sculpted: bodies are one smooth skin blended from rounded
 * parts, with mouths, gill slits and jaws cut into them, and fins are real membranes with rays.
 * Model space: forward +Z, up +Y. Everything is worked out at length 1, then scaled to `size`.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { blob, box, carve, cone, noise2, sculpt, type Prim } from '../../props/finds/sculpt.js';
import {
  Builder,
  clamp,
  curvePoint,
  lerp,
  mixRgb,
  rgb,
  scaleRgb,
  smooth,
  type RGB,
  type V3,
} from './kit.js';
import { col, type Look } from './look.js';

type Detail = 0 | 1 | 2;
type Paint = (p: V3, n: V3) => RGB;
type Move = (p: V3) => V3;

/** Tail beat grows toward the tail; the head holds still. */
const beat = (z: number, from = 0.34): number => Math.pow(clamp((from - z) / (from + 0.5)), 1.25);

function skin(
  prims: Prim[],
  min: V3,
  max: V3,
  cell: number,
  paint: Paint,
  move: Move,
  displace?: (x: number, y: number, z: number) => number,
  amp = 0,
): THREE.BufferGeometry {
  const g = sculpt(prims, { min, max, cell, displace, amp });
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const ao = g.userData.ao as ArrayLike<number> | undefined;
  const c = new Float32Array(pos.count * 3);
  const a = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const p: V3 = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const shade = ao ? 0.45 + 0.55 * ao[i]! : 1;
    c.set(scaleRgb(paint(p, [nor.getX(i), nor.getY(i), nor.getZ(i)]), shade), i * 3);
    a.set(move(p), i * 3);
  }
  for (const k of Object.keys(g.attributes))
    if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aAnim', new THREE.BufferAttribute(a, 3));
  return g;
}

function finish(parts: THREE.BufferGeometry[], b: Builder, size: number): THREE.BufferGeometry {
  if (b.vertexCount) parts.push(b.toGeometry());
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.scale(size, size, size);
  g.computeBoundingSphere();
  return g;
}

/**
 * A fin: a sheet from its root line to its free edge, both smooth curves, with fine rays and a
 * ragged, thinner margin.
 */
function membrane(
  b: Builder,
  root: V3[],
  edge: V3[],
  rays: number,
  steps: number,
  inner: RGB,
  outer: RGB,
  move: (p: V3, v: number) => V3,
  ripple = 0,
): void {
  const m = rays * 2;
  const ids: number[][] = [];
  for (let i = 0; i <= m; i++) {
    const u = i / m;
    const r = curvePoint(root, u);
    const e = curvePoint(edge, u);
    const ray = i % 2 === 0;
    const row: number[] = [];
    for (let j = 0; j <= steps; j++) {
      const v = (j / steps) * (ray ? 1 : 0.965);
      const p: V3 = [lerp(r[0], e[0], v), lerp(r[1], e[1], v), lerp(r[2], e[2], v)];
      if (ripple) p[0] += ripple * v * Math.sin(u * 9 + v * 3);
      row.push(b.vertex(p, scaleRgb(mixRgb(inner, outer, v), ray ? 0.72 : 1.08), move(p, v)));
    }
    ids.push(row);
  }
  for (let i = 0; i < m; i++)
    for (let j = 0; j < steps; j++) {
      const [a, c, d, e] = [ids[i]![j]!, ids[i + 1]![j]!, ids[i]![j + 1]!, ids[i + 1]![j + 1]!];
      b.tri(a, c, d);
      b.tri(c, e, d);
    }
}

/** An eye: dark ball, coloured iris, black pupil, a wet highlight. */
function eyeball(b: Builder, c: V3, side: number, r: number, iris: RGB, pupil = 0.55): void {
  const at = (k: number): V3 => [c[0] + side * r * k, c[1], c[2]];
  b.ellipsoid(c, [r * 0.7, r, r], 12, 9, iris, [0, 0, 0]);
  b.ellipsoid(at(0.42), [r * 0.36, r * pupil, r * pupil], 10, 7, [0.004, 0.004, 0.006], [0, 0, 0]);
  b.ellipsoid(
    [c[0] + side * r * 0.74, c[1] + r * 0.26, c[2] + r * 0.2],
    [r * 0.09, r * 0.12, r * 0.12],
    6,
    5,
    [1, 1, 1],
    [0, 0, 0],
  );
}

const mirror = (pts: V3[], s: number): V3[] => pts.map((p) => [p[0] * s, p[1], p[2]]);

// ------------------------------------------------------------ dumbo octopus

/** Grimpoteuthis: a soft bell with ears, hanging its webbed skirt behind and below. */
export function buildDumbo(look: Look, size: number, detail: Detail): THREE.BufferGeometry {
  const cBody = col(look, 'cBody', 0xe0a48c);
  const cWeb = col(look, 'cWeb', 0xc97a6a);
  const pale = mixRgb(cBody, [1, 0.9, 0.82], 0.45);
  const b = new Builder();
  const still = (y: number): V3 => [0.12 + 0.1 * clamp(0.2 - y), 0, 0];
  const body = skin(
    [
      blob([0, 0.27, -0.01], 0.175, 0.2, 0.165, 0.1),
      blob([0, 0.1, 0.02], 0.165, 0.12, 0.155, 0.09),
      blob([0, 0.0, 0], 0.15, 0.09, 0.14, 0.08),
      blob([0.125, 0.1, 0.085], 0.055, 0.058, 0.055, 0.05),
      blob([-0.125, 0.1, 0.085], 0.055, 0.058, 0.055, 0.05),
      // The siphon, off to one side.
      cone([0.07, 0.03, 0.08], [0.105, -0.005, 0.14], 0.03, 0.019, 0.03),
      carve(blob([0.112, -0.012, 0.15], 0.012, 0.012, 0.012)),
    ],
    [-0.24, -0.1, -0.22],
    [0.24, 0.5, 0.26],
    [0.04, 0.028, 0.021][detail]!,
    (p, n) =>
      mixRgb(
        mixRgb(cBody, pale, smooth(0.1, 0.9, n[1])),
        cWeb,
        0.6 * smooth(0.12, -0.04, p[1]) +
          0.25 * smooth(0.5, 0.7, noise2(p[0] * 9, p[1] * 9, p[2] * 9, 5)),
      ),
    (p) => still(p[1]),
  );
  for (const s of [-1, 1]) eyeball(b, [s * 0.158, 0.105, 0.105], s, 0.043, rgb(0x2a3a52), 0.62);
  // Ears: broad paddles from high on the bell, held out and up.
  const rays = [4, 6, 9][detail]!;
  for (const s of [-1, 1])
    membrane(
      b,
      mirror(
        [
          [0.09, 0.17, 0.03],
          [0.1, 0.27, 0.0],
          [0.08, 0.37, -0.05],
        ],
        s,
      ),
      mirror(
        [
          [0.24, 0.19, 0.07],
          [0.4, 0.23, 0.045],
          [0.475, 0.33, 0.0],
          [0.42, 0.43, -0.05],
          [0.27, 0.44, -0.07],
          [0.14, 0.4, -0.06],
        ],
        s,
      ),
      rays,
      [4, 6, 8][detail]!,
      cBody,
      mixRgb(cWeb, pale, 0.35),
      (_p, v) => [0.1, v * v * 1.1, 0],
    );
  // The umbrella: eight arms carrying a web that scallops between them.
  const seg = [32, 48, 64][detail]!;
  const rings = [7, 10, 14][detail]!;
  const reach = 0.5;
  const shell = (inside: number): void => {
    const ids: number[][] = [];
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const row: number[] = [];
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const arm = Math.pow(Math.abs(Math.cos(a * 4)), 5);
        // Bell-shaped: straight down at first, then flaring; the web's rim rises between the arms.
        const drop = t * (reach - 0.13 * (1 - arm) * t * t);
        const r =
          0.128 + 0.055 * Math.sin(t * 2.2) + 0.13 * t * t * t + (arm - 0.5) * 0.03 * t - inside;
        const c = mixRgb(mixRgb(cBody, cWeb, 0.4 + 0.6 * t), pale, 0.35 * arm);
        row.push(
          b.vertex(
            [Math.cos(a) * r, 0.03 - drop, Math.sin(a) * r],
            inside ? scaleRgb(mixRgb(cWeb, [0.25, 0.03, 0.05], 0.55), 0.7) : c,
            [0.15 + 0.85 * t, 0, 0],
          ),
        );
      }
      ids.push(row);
    }
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < seg; j++) {
        const k = (j + 1) % seg;
        b.tri(ids[i]![j]!, ids[i]![k]!, ids[i + 1]![j]!);
        b.tri(ids[i]![k]!, ids[i + 1]![k]!, ids[i + 1]![j]!);
      }
  };
  shell(0);
  shell(0.012);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const [cx, sx] = [Math.cos(a), Math.sin(a)];
    const at = (r: number, y: number, side = 0): V3 => [cx * r - sx * side, y, sx * r + cx * side];
    // Free arm tips curl past the web.
    b.sweep({
      path: [
        at(0.176, -0.14),
        at(0.222, -0.31),
        at(0.3, -0.45),
        at(0.36, -0.52, 0.01),
        at(0.41, -0.52, 0.03),
        at(0.425, -0.47, 0.05),
      ],
      rings: [8, 12, 18][detail]!,
      sides: 6,
      radius: (t) => (t < 0.12 ? 0.004 + 0.14 * t : 0.0225 * (1 - 0.82 * (t - 0.12))) + 0.002,
      color: (t) => mixRgb(pale, cWeb, t),
      anim: (t) => [0.85 + 0.15 * t, 0, 0],
      caps: true,
    });
    if (detail > 0)
      for (let k = 0; k < 6; k++) {
        const t = 0.35 + k * 0.1;
        const r = 0.128 + 0.055 * Math.sin(t * 2.2) + 0.13 * t * t * t - 0.012;
        b.ellipsoid(at(r, 0.03 - t * reach), [0.011, 0.011, 0.011], 6, 4, pale, [
          0.15 + 0.85 * t,
          0,
          0,
        ]);
      }
  }
  const g = finish([body], b, size);
  // It swims bell first, tipped forward.
  return g.rotateX(0.72);
}

// ------------------------------------------------------------ sperm whale

export function buildSpermWhale(look: Look, size: number, detail: Detail): THREE.BufferGeometry {
  const cD = col(look, 'cD', 0x3a3e44);
  const cB = col(look, 'cB', 0x7d8187);
  const pale = rgb(0xb9b2a6);
  const b = new Builder();
  const move: Move = (p) => [beat(p[2], 0.2), 0, 0];
  const knuckles: Prim[] = [];
  for (let i = 0; i < 6; i++) {
    const z = -0.16 - i * 0.04;
    knuckles.push(blob([0, 0.066 - i * 0.0065, z], 0.012, 0.014 - i * 0.001, 0.018, 0.012));
  }
  const body = skin(
    [
      // The head: a third of the animal, blunt as a boiler.
      box([0, 0.012, 0.35], 0.062, 0.078, 0.135, 0, 0.058, 0.05),
      blob([0, 0.03, 0.46], 0.062, 0.066, 0.045, 0.04),
      blob([0, 0.0, 0.17], 0.098, 0.1, 0.17, 0.09),
      blob([0, -0.002, 0.02], 0.09, 0.092, 0.19, 0.08),
      cone([0, 0.0, 0.0], [0, 0.0, -0.3], 0.078, 0.036, 0.07),
      cone([0, 0.0, -0.28], [0, 0.0, -0.485], 0.037, 0.016, 0.03),
      blob([0, 0.075, -0.1], 0.016, 0.03, 0.045, 0.03),
      ...knuckles,
      // Slim lower jaw, slung under the case and cut away from it.
      cone([0, -0.077, 0.4], [0, -0.075, 0.16], 0.0125, 0.026, 0.012),
      carve(box([0, -0.0615, 0.34], 0.06, 0.0045, 0.12, 0, 0.004, 0.006), 0.006),
      // Blowhole, forward and to the left.
      carve(blob([0.03, 0.095, 0.47], 0.006, 0.012, 0.022), 0.01),
      carve(blob([0.086, -0.03, 0.185], 0.008, 0.009, 0.013), 0.01),
      carve(blob([-0.086, -0.03, 0.185], 0.008, 0.009, 0.013), 0.01),
    ],
    [-0.13, -0.13, -0.52],
    [0.13, 0.13, 0.53],
    [0.02, 0.0125, 0.0092][detail]!,
    (p, n) => {
      const mott = noise2(p[0] * 14, p[1] * 14, p[2] * 9, 3);
      let c = mixRgb(cD, cB, 0.35 * smooth(0.2, -0.8, n[1]) + 0.35 * smooth(0.55, 0.75, mott));
      // White lips, and the long pale scars squid leave on the head.
      const lip = Math.abs(p[1] + 0.066) < 0.012 && p[2] > 0.2 ? 1 : 0;
      c = mixRgb(c, pale, 0.75 * lip);
      const scar = noise2(p[0] * 70 + p[2] * 34, p[1] * 90, p[2] * 7, 9);
      return mixRgb(c, pale, 0.28 * smooth(0.7, 0.8, scar) * smooth(0.1, 0.3, p[2]));
    },
    move,
    (x, y, z) =>
      // Prune-wrinkled behind the head.
      0.006 * smooth(0.24, 0.1, z) * (noise2(x * 16, y * 34, z * 9, 11) - 0.5),
    0.003,
  );
  for (const s of [-1, 1]) {
    b.ellipsoid(
      [s * 0.0835, -0.03, 0.185],
      [0.005, 0.006, 0.008],
      8,
      6,
      [0.01, 0.008, 0.008],
      [0, 0, 0],
    );
    // Short paddle flippers.
    membrane(
      b,
      mirror(
        [
          [0.078, -0.055, 0.15],
          [0.078, -0.06, 0.12],
          [0.074, -0.06, 0.09],
        ],
        s,
      ),
      mirror(
        [
          [0.125, -0.092, 0.115],
          [0.15, -0.108, 0.07],
          [0.12, -0.09, 0.055],
        ],
        s,
      ),
      4,
      4,
      cD,
      scaleRgb(cD, 0.8),
      (p) => [0, 0.35 * Math.abs(p[0]), 0],
    );
    // Flukes: broad triangles with a deep notch.
    membrane(
      b,
      mirror(
        [
          [0.012, 0.002, -0.43],
          [0.008, 0, -0.475],
          [0.0, 0, -0.505],
        ],
        s,
      ),
      mirror(
        [
          [0.075, 0.002, -0.475],
          [0.142, 0.004, -0.545],
          [0.075, 0, -0.545],
          [0.004, 0, -0.52],
        ],
        s,
      ),
      8,
      5,
      cD,
      scaleRgb(cD, 0.85),
      move,
    );
  }
  return finish([body], b, size);
}

// ------------------------------------------------------------ bluntnose sixgill shark

export function buildSixgill(look: Look, size: number, detail: Detail): THREE.BufferGeometry {
  const cD = col(look, 'cD', 0x4b4a40);
  const cB = col(look, 'cB', 0xa09e8c);
  const cFin = col(look, 'cFin', 0x3a3932);
  const b = new Builder();
  const move: Move = (p) => [beat(p[2]), 0, 0];
  const slits: Prim[] = [];
  for (let i = 0; i < 6; i++)
    for (const s of [-1, 1])
      slits.push(
        carve(
          box(
            [s * (0.079 + i * 0.0006), -0.006, 0.262 - i * 0.0165],
            0.018,
            0.036 - i * 0.0022,
            0.0026,
            s * 0.35,
            0.002,
            0.004,
          ),
          0.005,
        ),
      );
  const body = skin(
    [
      // Broad, flat, blunt head.
      blob([0, 0.004, 0.42], 0.06, 0.036, 0.075, 0.04),
      blob([0, 0.0, 0.31], 0.077, 0.055, 0.13, 0.05),
      blob([0, 0.002, 0.1], 0.08, 0.072, 0.21, 0.06),
      cone([0, 0.004, 0.06], [0, 0.008, -0.22], 0.066, 0.03, 0.06),
      cone([0, 0.008, -0.2], [0, 0.014, -0.34], 0.031, 0.014, 0.03),
      blob([0, -0.022, 0.12], 0.062, 0.055, 0.16, 0.05),
      ...slits,
      // The wide mouth, set well back under the snout.
      carve(blob([0, -0.044, 0.375], 0.05, 0.011, 0.04), 0.008),
      carve(blob([0.03, -0.022, 0.478], 0.007, 0.006, 0.006), 0.006),
      carve(blob([-0.03, -0.022, 0.478], 0.007, 0.006, 0.006), 0.006),
    ],
    [-0.12, -0.11, -0.37],
    [0.12, 0.11, 0.52],
    [0.018, 0.011, 0.0082][detail]!,
    (p, n) => {
      const m = noise2(p[0] * 20, p[1] * 20, p[2] * 13, 4);
      let c = mixRgb(cD, cB, 0.85 * smooth(0.15, -0.75, n[1]));
      c = scaleRgb(c, 0.82 + 0.4 * m);
      // The pale lateral line.
      const line = Math.abs(p[1] - 0.014 - 0.01 * smooth(0.2, -0.3, p[2]));
      c = mixRgb(c, cB, 0.55 * smooth(0.005, 0.0015, line) * smooth(0.2, 0.12, p[2]));
      return p[1] < -0.034 && p[2] > 0.33 && p[2] < 0.42 && n[1] > -0.4 ? scaleRgb(c, 0.25) : c;
    },
    move,
  );
  for (const s of [-1, 1]) {
    eyeball(b, [s * 0.063, 0.014, 0.4], s, 0.0125, col(look, 'cEye', 0x39d08a), 0.42);
    membrane(
      b,
      mirror(
        [
          [0.07, -0.034, 0.16],
          [0.072, -0.036, 0.12],
          [0.064, -0.036, 0.075],
        ],
        s,
      ),
      mirror(
        [
          [0.15, -0.056, 0.105],
          [0.2, -0.068, 0.045],
          [0.16, -0.06, 0.03],
          [0.085, -0.044, 0.05],
        ],
        s,
      ),
      [4, 6, 9][detail]!,
      4,
      cFin,
      scaleRgb(cFin, 1.25),
      (p) => [beat(p[2]), 0.35 * Math.abs(p[0]), 0],
    );
    membrane(
      b,
      mirror(
        [
          [0.028, -0.036, -0.1],
          [0.026, -0.034, -0.13],
          [0.02, -0.028, -0.165],
        ],
        s,
      ),
      mirror(
        [
          [0.055, -0.06, -0.135],
          [0.06, -0.062, -0.165],
          [0.03, -0.045, -0.18],
        ],
        s,
      ),
      4,
      3,
      cFin,
      cFin,
      move,
    );
  }
  // One dorsal fin only, far back; an anal fin below it; a long scythe of a tail.
  const fin = (root: V3[], edge: V3[], rays = 6): void =>
    membrane(b, root, edge, rays, 4, cFin, scaleRgb(cFin, 1.3), move);
  fin(
    [
      [0, 0.036, -0.14],
      [0, 0.032, -0.17],
      [0, 0.028, -0.2],
    ],
    [
      [0, 0.07, -0.175],
      [0, 0.088, -0.208],
      [0, 0.06, -0.215],
      [0, 0.036, -0.225],
    ],
  );
  fin(
    [
      [0, -0.018, -0.19],
      [0, -0.012, -0.22],
      [0, -0.008, -0.245],
    ],
    [
      [0, -0.045, -0.222],
      [0, -0.048, -0.245],
      [0, -0.02, -0.258],
    ],
    4,
  );
  fin(
    [
      [0, 0.024, -0.3],
      [0, 0.03, -0.38],
      [0, 0.062, -0.47],
      [0, 0.1, -0.56],
    ],
    [
      [0, 0.036, -0.31],
      [0, 0.066, -0.4],
      [0, 0.105, -0.49],
      [0, 0.125, -0.575],
    ],
    8,
  );
  fin(
    [
      [0, 0.002, -0.31],
      [0, 0.026, -0.39],
      [0, 0.06, -0.47],
      [0, 0.1, -0.56],
    ],
    [
      [0, -0.03, -0.355],
      [0, -0.012, -0.41],
      [0, 0.034, -0.49],
      [0, 0.09, -0.585],
    ],
    8,
  );
  return finish([body], b, size);
}

// ------------------------------------------------------------ rattail

/** A grenadier: armoured head, huge eye, pointed snout, and a body that dwindles to a whip. */
export function buildRattail(look: Look, size: number, detail: Detail): THREE.BufferGeometry {
  const cD = col(look, 'cD', 0x574d52);
  const cF = col(look, 'cF', 0x84797c);
  const cB = col(look, 'cB', 0x5b6478);
  const cFin = col(look, 'cFin', 0x39313a);
  const b = new Builder();
  const move: Move = (p) => [Math.max(0.05, beat(p[2], 0.2)), 0, 0];
  const body = skin(
    [
      cone([0, 0.006, 0.485], [0, 0.01, 0.4], 0.012, 0.036, 0.03),
      blob([0, 0.012, 0.355], 0.056, 0.064, 0.09, 0.03),
      blob([0, 0.006, 0.23], 0.053, 0.078, 0.13, 0.05),
      cone([0, 0.01, 0.18], [0, 0.02, -0.12], 0.05, 0.02, 0.05),
      cone([0, 0.02, -0.1], [0, 0.022, -0.47], 0.02, 0.0035, 0.02),
      blob([0.028, 0.034, 0.39], 0.024, 0.024, 0.032, 0.015),
      blob([-0.028, 0.034, 0.39], 0.024, 0.024, 0.032, 0.015),
      // Mouth slung beneath, and the edge of the gill cover.
      carve(blob([0, -0.026, 0.41], 0.036, 0.007, 0.032), 0.006),
      carve(box([0.055, -0.004, 0.268], 0.014, 0.05, 0.003, 0.5, 0.002, 0.004), 0.004),
      carve(box([-0.055, -0.004, 0.268], 0.014, 0.05, 0.003, -0.5, 0.002, 0.004), 0.004),
    ],
    [-0.09, -0.1, -0.49],
    [0.09, 0.12, 0.51],
    [0.015, 0.01, 0.0074][detail]!,
    (p, n) => {
      // Rows of rough scales, each with a violet-silver glint.
      const s = Math.sin(p[2] * 190 + p[1] * 90) * Math.sin(p[2] * 190 - p[1] * 90);
      const body = smooth(0.3, 0.22, p[2]);
      let c = mixRgb(mixRgb(cF, cD, smooth(-0.1, 0.8, n[1])), cB, 0.7 * smooth(0, -0.7, n[1]));
      c = scaleRgb(c, 1 + 0.35 * s * body);
      return p[1] < -0.02 && p[2] > 0.3 ? mixRgb(c, rgb(0x1b1420), 0.5) : c;
    },
    move,
  );
  for (const s of [-1, 1]) {
    eyeball(b, [s * 0.044, 0.034, 0.385], s, 0.025, rgb(0x5f86a0), 0.66);
    membrane(
      b,
      mirror(
        [
          [0.05, 0.012, 0.245],
          [0.05, 0.0, 0.238],
          [0.05, -0.012, 0.23],
        ],
        s,
      ),
      mirror(
        [
          [0.1, 0.02, 0.15],
          [0.105, -0.008, 0.125],
          [0.085, -0.03, 0.145],
        ],
        s,
      ),
      6,
      4,
      cFin,
      mixRgb(cFin, cB, 0.5),
      (p) => [beat(p[2], 0.2), 0.8 * Math.abs(p[0]), 0],
    );
    // Pelvic fin with its long trailing ray.
    b.sweep({
      path: [
        [s * 0.02, -0.066, 0.22],
        [s * 0.035, -0.1, 0.17],
        [s * 0.04, -0.12, 0.08],
      ],
      rings: 7,
      sides: 3,
      radius: (t) => 0.004 * (1 - t) + 0.0006,
      color: cFin,
      anim: (t) => [0.1, 0.4 * t, 0],
    });
  }
  // Chin barbel.
  b.sweep({
    path: [
      [0, -0.036, 0.38],
      [0, -0.06, 0.37],
      [0.004, -0.075, 0.355],
    ],
    rings: 5,
    sides: 4,
    radius: (t) => 0.0035 * (1 - 0.7 * t),
    color: cF,
    anim: [0.05, 0.1, 0],
  });
  const rays = [5, 8, 12][detail]!;
  membrane(
    b,
    [
      [0, 0.078, 0.22],
      [0, 0.074, 0.195],
      [0, 0.069, 0.17],
    ],
    [
      [0, 0.2, 0.17],
      [0, 0.16, 0.13],
      [0, 0.09, 0.135],
    ],
    5,
    4,
    cFin,
    scaleRgb(cFin, 1.6),
    move,
  );
  const along = (y0: number, y1: number, h0: number): [V3[], V3[]] => {
    const r: V3[] = [];
    const e: V3[] = [];
    for (let i = 0; i <= 6; i++) {
      const u = i / 6;
      const z = 0.12 - 0.6 * u;
      const y = lerp(y0, y1, Math.pow(u, 0.6));
      r.push([0, y, z]);
      e.push([0, y + h0 * (1 - 0.75 * u) * smooth(-0.05, 0.12, u), z - 0.02]);
    }
    return [r, e];
  };
  const [r1, e1] = along(0.062, 0.025, 0.018);
  const [r2, e2] = along(-0.05, 0.018, -0.05);
  membrane(b, r1, e1, rays * 2, 2, cFin, scaleRgb(cFin, 1.5), move);
  membrane(b, r2, e2, rays * 2, 3, cFin, scaleRgb(cFin, 1.5), move);
  return finish([body], b, size);
}

// ------------------------------------------------------------ black seadevil

/** Melanocetus: a lump of black velvet, mostly mouth, with a lit lure on its brow. */
export function buildAngler(look: Look, size: number, detail: Detail): THREE.BufferGeometry {
  const cD = col(look, 'cD', 0x1c1413);
  const cB = col(look, 'cB', 0x3a2a26);
  const cFin = col(look, 'cFin', 0x5a4a44);
  const glass = rgb(0xcfd2cc);
  const b = new Builder();
  const move: Move = (p) => [beat(p[2], 0.02) * 0.9, 0, 0];
  const body = skin(
    [
      blob([0, 0.02, -0.02], 0.25, 0.27, 0.27, 0.1),
      blob([0, 0.1, 0.14], 0.2, 0.17, 0.19, 0.1),
      blob([0, 0.2, 0.25], 0.1, 0.07, 0.09, 0.08),
      // The lower jaw juts up and forward like a drawbridge.
      blob([0, -0.14, 0.2], 0.2, 0.1, 0.2, 0.08),
      blob([0, -0.03, 0.375], 0.15, 0.07, 0.045, 0.06),
      blob([0.13, -0.05, 0.28], 0.055, 0.09, 0.1, 0.06),
      blob([-0.13, -0.05, 0.28], 0.055, 0.09, 0.1, 0.06),
      cone([0, 0.03, -0.2], [0, 0.04, -0.36], 0.15, 0.055, 0.12),
      // The gape.
      carve(blob([0, 0.05, 0.3], 0.155, 0.1, 0.2, 0.03), 0.03),
      carve(blob([0, 0.0, 0.16], 0.12, 0.1, 0.16, 0.03), 0.03),
    ],
    [-0.32, -0.34, -0.42],
    [0.32, 0.34, 0.48],
    [0.05, 0.034, 0.025][detail]!,
    (p, n) => {
      const c = mixRgb(cD, cB, 0.7 * smooth(0.45, 0.75, noise2(p[0] * 7, p[1] * 7, p[2] * 7, 8)));
      // Inside the mouth all is black.
      const inside =
        Math.abs(p[0]) < 0.15 && p[1] > -0.09 && p[1] < 0.15 && p[2] > 0.02 && p[2] < 0.37
          ? smooth(-0.2, 0.5, Math.abs(n[1]) - n[2] * 0.2)
          : 0;
      return scaleRgb(c, 1 - 0.8 * inside);
    },
    move,
    (x, y, z) => 0.012 * (noise2(x * 13, y * 13, z * 13, 6) - 0.5),
    0.008,
  );
  // Needle teeth, glass-clear, long and short by turns, leaning inward.
  const teeth = [12, 18, 24][detail]!;
  for (const up of [1, -1])
    for (let i = 0; i < teeth; i++) {
      const a = ((i + (up > 0 ? 0.5 : 0)) / (teeth - 1) - 0.5) * 2.3;
      const len =
        (i % 3 === 0 ? 0.105 : i % 3 === 1 ? 0.06 : 0.08) * (1 - 0.35 * Math.abs(a / 1.2));
      const x = Math.sin(a) * 0.155;
      const z =
        up > 0
          ? 0.375 + 0.02 * Math.cos(a) - 0.12 * a * a * 0.6
          : 0.265 + 0.055 * Math.cos(a) - 0.05 * a * a;
      const y = up > 0 ? 0.02 - 0.012 * a * a : 0.142 - 0.03 * a * a;
      b.sweep({
        path: [
          [x, y, z],
          [x * 0.96, y + up * len * 0.55, z - 0.006],
          [x * 0.88, y + up * len, z - 0.028],
        ],
        rings: 5,
        sides: 5,
        radius: (t) => 0.0085 * (1 - t) + 0.0004,
        color: (t) => mixRgb(scaleRgb(glass, 0.6), glass, t),
        anim: [0, 0, 0],
      });
    }
  for (const s of [-1, 1]) {
    eyeball(b, [s * 0.165, 0.185, 0.2], s, 0.022, rgb(0x39464c), 0.6);
    membrane(
      b,
      mirror(
        [
          [0.235, 0.0, -0.06],
          [0.24, -0.04, -0.07],
          [0.23, -0.08, -0.08],
        ],
        s,
      ),
      mirror(
        [
          [0.33, 0.05, -0.15],
          [0.37, -0.03, -0.18],
          [0.33, -0.11, -0.17],
        ],
        s,
      ),
      6,
      4,
      cD,
      cFin,
      (p, v) => [0, v * 0.6 * Math.abs(p[0]) * 3, 0],
    );
  }
  const fan = (root: V3[], edge: V3[]): void =>
    membrane(b, root, edge, [5, 7, 9][detail]!, 5, cD, cFin, move, 0.012);
  fan(
    [
      [0, 0.09, -0.35],
      [0, 0.04, -0.375],
      [0, -0.01, -0.35],
    ],
    [
      [0, 0.17, -0.52],
      [0, 0.09, -0.62],
      [0, -0.02, -0.62],
      [0, -0.1, -0.52],
    ],
  );
  fan(
    [
      [0, 0.24, -0.18],
      [0, 0.18, -0.26],
      [0, 0.11, -0.33],
    ],
    [
      [0, 0.38, -0.26],
      [0, 0.34, -0.37],
      [0, 0.22, -0.42],
    ],
  );
  fan(
    [
      [0, -0.16, -0.22],
      [0, -0.1, -0.29],
      [0, -0.03, -0.34],
    ],
    [
      [0, -0.26, -0.3],
      [0, -0.22, -0.4],
      [0, -0.11, -0.42],
    ],
  );
  // The rod and its lamp.
  const rod: V3[] = [
    [0, 0.255, 0.22],
    [0, 0.4, 0.27],
    [0, 0.46, 0.38],
    [0, 0.42, 0.47],
  ];
  b.sweep({
    path: rod,
    rings: [7, 10, 14][detail]!,
    sides: 5,
    radius: (t) => 0.011 * (1 - 0.55 * t),
    color: (t) => mixRgb(cD, cB, t),
    anim: (t) => [0.02 * t, 0, 0.06 * smooth(0.8, 1, t)],
  });
  b.ellipsoid([0, 0.405, 0.482], [0.03, 0.036, 0.03], 12, 9, rgb(0xbfe8ff), [0.02, 0, 1]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    b.sweep({
      path: [
        [Math.cos(a) * 0.014, 0.38, 0.482 + Math.sin(a) * 0.014],
        [Math.cos(a) * 0.03, 0.35, 0.49 + Math.sin(a) * 0.03],
        [Math.cos(a) * 0.028, 0.315, 0.49 + Math.sin(a) * 0.04],
      ],
      rings: 4,
      sides: 3,
      radius: (t) => 0.004 * (1 - 0.8 * t),
      color: rgb(0x9fd0ee),
      anim: (t) => [0.02, 0, 0.7 * (1 - t)],
    });
  }
  return finish([body], b, size);
}
