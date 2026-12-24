/**
 * Ship-shaped helpers on top of the loft: surface frames, rows of openings
 * along the side, deck-edge polylines for railings and rusticles, and a few
 * fittings every hull uses (bollards, capstans, vents, davits, anchors).
 */

import * as THREE from 'three';
import { beam, loftPoint, trs, v3, type LoftSpec, type PartBin } from './kit.js';
import { facingMatrix, hangRusticle, type InstanceList } from './instances.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();

/** Point and outward unit normal of the lofted side at (s, y). */
export function hullFrame(
  spec: LoftSpec,
  s: number,
  y: number,
  side: -1 | 1,
): { p: THREE.Vector3; n: THREE.Vector3 } {
  const e = 0.25;
  const p = loftPoint(spec, s, y, side, new THREE.Vector3());
  loftPoint(spec, s + e, y, side, _a);
  loftPoint(spec, s - e, y, side, _b);
  loftPoint(spec, s, y + e, side, _c);
  loftPoint(spec, s, y - e, side, _d);
  const ts = _a.sub(_b);
  const ty = _c.sub(_d);
  const n = new THREE.Vector3().crossVectors(ts, ty).normalize();
  // Port side (-X) normals come out of the cross product pointing -X already.
  if (n.x * side < 0) n.negate();
  return { p, n };
}

/**
 * A row of openings (portholes or windows) along one side between s0 and s1 at
 * height y(s), every `spacing` m, some skipped. Adds instances to `list` and
 * returns the placed points (for rusticles under them).
 */
export function openingRow(
  list: InstanceList,
  spec: LoftSpec,
  side: -1 | 1,
  s0: number,
  s1: number,
  y: (s: number) => number,
  spacing: number,
  w: number,
  h: number,
  rnd: () => number,
  skip = 0.15,
  /** How far the plating stands off the fair hull there (m). */
  seat?: (s: number, y: number) => number,
): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let s = s0; s <= s1; s += spacing) {
    if (rnd() < skip) continue;
    const { p, n } = hullFrame(spec, s, y(s), side);
    p.addScaledVector(n, 0.04 + (seat?.(s, y(s)) ?? 0));
    list.push(facingMatrix(p, n, w, h));
    out.push(p);
  }
  return out;
}

/** Deck-edge polyline along one side, `inset` m in from the hull side. */
export function edgePath(
  spec: LoftSpec,
  s0: number,
  s1: number,
  step: number,
  y: (s: number) => number,
  side: -1 | 1,
  inset = 0.3,
): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const n = Math.max(1, Math.round((s1 - s0) / step));
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const p = loftPoint(spec, s, y(s), side, new THREE.Vector3());
    p.x -= side * inset;
    out.push(p);
  }
  return out;
}

/** Titanic's rusticles are thick, clumped columns (the real ones reach arm's width). */
export const HEAVY_RUSTICLES = 1.9;

/** Rusticles along a polyline (a deck edge, a rail), hanging from just outboard of it. */
export function rusticlesAlong(
  list: InstanceList,
  path: readonly THREE.Vector3[],
  density: number,
  lenMin: number,
  lenMax: number,
  rnd: () => number,
  outward?: THREE.Vector3 | ((p: THREE.Vector3) => THREE.Vector3),
  girth = 1,
): void {
  // Rusticles gather in clumps under seams, rails and edges, with bare steel between.
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const dist = a.distanceTo(b);
    const clumps = Math.floor((dist * density) / 2 + rnd());
    for (let k = 0; k < clumps; k++) {
      const c = new THREE.Vector3().lerpVectors(a, b, rnd());
      const o = typeof outward === 'function' ? outward(c) : outward;
      const reach = lenMin + (lenMax - lenMin) * Math.pow(rnd(), 1.6);
      const strands = Math.round((3 + Math.floor(rnd() * 6)) * Math.sqrt(girth));
      for (let j = 0; j < strands; j++) {
        const p = c.clone();
        p.lerp(b, (rnd() - 0.5) * Math.min(0.6, 0.5 / Math.max(dist, 0.5)) * 2);
        if (o) p.addScaledVector(o, 0.06 + rnd() * 0.06);
        // Strands in a clump share a rough length; the odd one runs long.
        const len = reach * (0.35 + rnd() * 0.65) * (rnd() < 0.08 ? 1.6 : 1);
        hangRusticle(list, p, len, rnd, girth);
      }
    }
  }
}

// --------------------------------------------------------------- fittings

/** A pair of mooring bollards (bitts) on a common base plate. */
export function bollards(
  bin: PartBin,
  x: number,
  y: number,
  z: number,
  rotY: number,
  color: number,
): void {
  const m = trs(x, y, z, 0, rotY);
  const base = new THREE.BoxGeometry(0.7, 0.15, 1.7);
  base.translate(0, 0.075, 0);
  bin.add(base, color, m);
  for (const dz of [-0.5, 0.5]) {
    const c = new THREE.CylinderGeometry(0.22, 0.24, 0.75, 10);
    c.translate(0, 0.52, dz);
    bin.add(c, color, m);
    const cap = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 10);
    cap.translate(0, 0.9, dz);
    bin.add(cap, color, m);
  }
}

/** A capstan: a waisted drum with a cap and whelps. */
export function capstan(
  bin: PartBin,
  x: number,
  y: number,
  z: number,
  r: number,
  color: number,
): void {
  const pts = [
    new THREE.Vector2(r * 1.25, 0),
    new THREE.Vector2(r * 1.2, 0.12),
    new THREE.Vector2(r * 0.85, 0.2),
    new THREE.Vector2(r * 0.72, 0.55),
    new THREE.Vector2(r * 0.85, 0.85),
    new THREE.Vector2(r * 1.05, 0.95),
    new THREE.Vector2(r * 1.05, 1.05),
    new THREE.Vector2(0, 1.12),
  ];
  const g = new THREE.LatheGeometry(pts, 12);
  bin.add(g, color, trs(x, y, z));
}

/** A ship's cowl ventilator: a pipe with a bell mouth turned to one side. */
export function cowlVent(
  bin: PartBin,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  rotY: number,
  color: number,
): void {
  const m = trs(x, y, z, 0, rotY);
  const pipe = new THREE.CylinderGeometry(r, r * 1.1, h, 10);
  pipe.translate(0, h / 2, 0);
  bin.add(pipe, color, m);
  const bell = new THREE.SphereGeometry(r * 1.6, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.6);
  bell.rotateX(Math.PI / 2);
  bell.translate(0, h + r * 0.6, r * 0.4);
  bin.add(bell, color, m);
}

/**
 * A Welin quadrant davit on a deck edge: a heavy base and a curved arm that
 * reaches up and outboard. `out` is +1 for starboard (+X), -1 for port.
 */
export function welinDavit(
  bin: PartBin,
  x: number,
  y: number,
  z: number,
  out: -1 | 1,
  lean: number,
  color: number,
): void {
  const base = new THREE.BoxGeometry(0.7, 0.7, 1.1);
  base.translate(x, y + 0.35, z);
  bin.add(base, color);
  const pts = [
    v3(x, y + 0.6, z),
    v3(x + out * 0.3, y + 2.0, z),
    v3(x + out * (0.9 + lean), y + 3.1, z),
    v3(x + out * (1.9 + lean * 1.5), y + 3.3 - lean, z),
  ];
  for (let i = 0; i < pts.length - 1; i++)
    bin.add(beam(pts[i]!, pts[i + 1]!, 0.13, 0.11, 6), color);
}

/** A flat outline (z, y) forged `t` thick across x, its edges bevelled. */
function forging(outline: readonly (readonly [number, number])[], t: number, bevel: number) {
  const g = new THREE.ExtrudeGeometry(
    new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y))),
    {
      depth: t - 2 * bevel,
      bevelEnabled: true,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 1,
      curveSegments: 3,
    },
  );
  g.translate(0, 0, -t / 2 + bevel);
  // Outline x runs along the head (z), its thickness across it (x).
  return g.rotateY(-Math.PI / 2);
}

/**
 * A Hall stockless anchor: a tapering forged shank let into a broad cast head that turns on a pin,
 * and two flat flukes standing up from the head's ends, wide at the shoulder and drawn to a bill.
 * `p` is the crown, `n` the way its face looks (out from the hull), `up` the way the shank runs.
 */
export function stocklessAnchor(
  bin: PartBin,
  p: THREE.Vector3,
  n: THREE.Vector3,
  size: number,
  color: number,
  up = new THREE.Vector3(0, 1, 0),
): void {
  // Local frame: X = outward normal, Y = up the shank, Z = along the head.
  const along = new THREE.Vector3().crossVectors(n, up).normalize();
  const basis = new THREE.Matrix4().makeBasis(n, up, along);
  basis.setPosition(p);
  basis.scale(new THREE.Vector3(size, size, size));
  const add = (g: THREE.BufferGeometry): void => bin.add(g, color, basis);
  const shank = forging(
    [
      [-0.25, 0.1],
      [0.25, 0.1],
      [0.19, 1.6],
      [0.17, 2.75],
      [-0.17, 2.75],
      [-0.19, 1.6],
    ],
    0.32,
    0.05,
  );
  add(shank.translate(0.25, 0, 0));
  // The head: a casting with sloped shoulders, thickest over the pin.
  const head = forging(
    [
      [-1.02, -0.12],
      [-0.55, -0.34],
      [0.55, -0.34],
      [1.02, -0.12],
      [1.06, 0.3],
      [0.5, 0.46],
      [0.32, 0.3],
      [-0.32, 0.3],
      [-0.5, 0.46],
      [-1.06, 0.3],
    ],
    0.74,
    0.14,
  );
  add(head.translate(0.28, 0, 0));
  for (const x of [-0.12, 0.68]) {
    const boss = new THREE.CylinderGeometry(0.2, 0.24, 0.12, 10).rotateZ(Math.PI / 2);
    add(boss.translate(x, 0.02, 0));
  }
  for (const side of [-1, 1] as const) {
    const fluke = forging(
      (
        [
          [0.42, 0.2],
          [1.04, 0.2],
          [1.12, 0.62],
          [1.05, 1.12],
          [0.84, 1.98],
          [0.74, 1.98],
          [0.6, 1.3],
          [0.46, 0.75],
        ] as const
      ).map(([z, y]) => [side * z, y] as const),
      0.36,
      0.05,
    );
    const pos = fluke.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, (pos.getY(i) - 0.3) / 1.7));
      const mid = 1 - Math.min(1, Math.abs(Math.abs(pos.getZ(i)) - 0.8 + 0.05 * t) / 0.34);
      // Thinning to the bill, with a rib down the middle, and turned out over the lip.
      pos.setX(i, pos.getX(i) * (1 - 0.68 * t) * (0.8 + 0.35 * mid) + 0.3 + 0.42 * t);
    }
    fluke.computeVertexNormals();
    add(fluke);
  }
  // Shackle at the head of the shank.
  const ring = new THREE.TorusGeometry(0.2, 0.06, 5, 10).rotateY(Math.PI / 2);
  add(ring.translate(0.25, 2.8, 0));
}

/** A deck house (box) with an optional crushed roof (a sag in the middle). */
export function deckHouse(
  bin: PartBin,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  l: number,
  color: number,
  sag = 0,
): void {
  const g = new THREE.BoxGeometry(w, h, l, 4, 1, Math.max(2, Math.round(l / 3)));
  g.translate(x, y + h / 2, z);
  if (sag > 0) {
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) < y + h - 0.01) continue;
      const u = (pos.getX(i) - x) / (w / 2);
      const v = (pos.getZ(i) - z) / (l / 2);
      pos.setY(i, pos.getY(i) - sag * (1 - u * u) * (1 - v * v * 0.6));
    }
    g.computeVertexNormals();
  }
  bin.add(g, color);
}
