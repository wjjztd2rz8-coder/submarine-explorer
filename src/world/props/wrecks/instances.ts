/**
 * Instanced details shared by every wreck: rusticles, portholes, window
 * openings, railings and sessile animals. Each kind is one InstancedMesh (one
 * draw call) over a small shared geometry with baked vertex colours, tinted
 * per instance. Builders collect transforms into an {@link InstanceList} and
 * turn it into a mesh at the end, so tier budgets can thin the list first.
 */

import * as THREE from 'three';
import { whole } from '../../../util/slices.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { normalise, spanMatrix } from './kit.js';
import { rusticleMaterial } from './materials.js';
import { valueNoise3 } from './shared.js';

export class InstanceList {
  readonly matrices: THREE.Matrix4[] = [];
  readonly colors: THREE.Color[] = [];

  push(m: THREE.Matrix4, color: THREE.ColorRepresentation = 0xffffff): void {
    this.matrices.push(m);
    this.colors.push(new THREE.Color(color));
  }

  get length(): number {
    return this.matrices.length;
  }

  /** Remove the entries whose position matches. */
  drop(where: (p: THREE.Vector3) => boolean): void {
    const p = new THREE.Vector3();
    for (let i = this.length - 1; i >= 0; i--)
      if (where(p.setFromMatrixPosition(this.matrices[i]!))) {
        this.matrices.splice(i, 1);
        this.colors.splice(i, 1);
      }
  }

  /** Keep roughly `fraction` of the entries, deterministically (every k-th, spread evenly). */
  thin(fraction: number): void {
    if (fraction >= 1) return;
    const keep = Math.max(0, Math.round(this.length * fraction));
    if (keep >= this.length) return;
    const m: THREE.Matrix4[] = [];
    const c: THREE.Color[] = [];
    for (let i = 0; i < keep; i++) {
      const k = Math.floor((i * this.length) / Math.max(1, keep));
      m.push(this.matrices[k]!);
      c.push(this.colors[k]!);
    }
    this.matrices.splice(0, this.matrices.length, ...m);
    this.colors.splice(0, this.colors.length, ...c);
  }
}

/** One InstancedMesh from a list; null when the list is empty. */
export function makeInstanced(
  geom: THREE.BufferGeometry,
  material: THREE.Material,
  list: InstanceList,
  name: string,
): THREE.InstancedMesh | null {
  if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(geom, material, list.length);
  for (let i = 0; i < list.length; i++) {
    mesh.setMatrixAt(i, list.matrices[i]!);
    mesh.setColorAt(i, list.colors[i]!);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  mesh.name = name;
  // Openings lie flush with the plating: they have no shadow to cast.
  mesh.userData.noShadow = /porthole|window|rusticle/.test(name);
  return mesh;
}

/** Give a geometry a constant or height-graded vertex colour. */
function colourise(
  g: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number) => THREE.Color,
): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function cachedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = whole(make);
    geoCache.set(key, g);
  }
  return g;
}

// ------------------------------------------------------------- rusticles

/** One hanging strand, `n`-sided: root at (x, z), `len` long, swelling below the root and running out ragged. */
interface Strand {
  x: number;
  z: number;
  /** Height it starts from, 0..-1. */
  top: number;
  len: number;
  r: number;
  n: number;
  rings: number;
  /** Sideways lean over its length. */
  dx?: number;
  dz?: number;
}

function strands(list: readonly Strand[], seed: number): THREE.BufferGeometry {
  const parts = list.map((s, k) => {
    const g = new THREE.CylinderGeometry(1, 1, 1, s.n, s.rings, true);
    const pos = g.getAttribute('position');
    const own = seed + k * 13.7;
    for (let i = 0; i < pos.count; i++) {
      const t = 0.5 - pos.getY(i);
      const x = pos.getX(i);
      const z = pos.getZ(i);
      // Knots where new growth has swelled over old, each strand to its own beat.
      const knot = valueNoise3(own, t * 5.5, 2.5, 0x7a3);
      const lump = valueNoise3(x * 1.3 + own, t * 7, z * 1.3, 0x4b1);
      const swell = 0.72 + 0.5 * Math.sin(Math.min(1, t * 2.6 + 0.25) * 2.4);
      // It thins slowly for most of the way, then breaks off blunt.
      const taper = 1 - 0.72 * Math.pow(t, 1.25) - 0.16 * Math.max(0, t - 0.85) * 6;
      const r = s.r * swell * taper * (0.55 + 0.75 * knot) * (0.7 + 0.6 * lump);
      const wx = (valueNoise3(own, t * 2.6, 9.5, 0x51) - 0.5) * 1.5 * t;
      const wz = (valueNoise3(own + 4, t * 2.6, 1.5, 0x52) - 0.5) * 1.5 * t;
      pos.setXYZ(
        i,
        s.x + (s.dx ?? 0) * t + wx * 0.5 + x * r,
        s.top - t * s.len,
        s.z + (s.dz ?? 0) * t + wz * 0.5 + z * r,
      );
    }
    g.computeVertexNormals();
    const root = new THREE.Color(0x211610);
    const body = new THREE.Color(0x35241b).multiplyScalar(0.65 + 0.6 * ((own * 0.37) % 1));
    const tip = new THREE.Color(0x1c130d);
    const c = new THREE.Color();
    return colourise(normalise(g), (_x, y) => {
      const t = Math.min(1, (s.top - y) / s.len);
      return t < 0.3 ? c.copy(root).lerp(body, t / 0.3) : c.copy(body).lerp(tip, (t - 0.3) / 0.7);
    });
  });
  return mergeGeometries(parts, false)!;
}

/**
 * Three growths of rusticle, 1 m long, hanging from y = 0: a lone strand; a curtain of strands of
 * uneven length grown together at the root; one that has forked on its way down. Radii are in units
 * of the strand's thickness (the instance scales x and z apart from y).
 */
const RUSTICLES: readonly (() => THREE.BufferGeometry)[] = [
  () => strands([{ x: 0, z: 0, top: 0, len: 1, r: 0.5, n: 5, rings: 6 }], 3),
  () =>
    strands(
      [
        { x: 0, z: 0.1, top: 0.01, len: 1, r: 0.46, n: 5, rings: 5 },
        { x: 0.75, z: -0.25, top: 0.02, len: 0.62, r: 0.42, n: 4, rings: 4, dx: 0.2 },
        { x: -0.7, z: 0.3, top: 0, len: 0.78, r: 0.36, n: 4, rings: 4, dx: -0.15 },
        { x: -1.35, z: -0.2, top: 0.02, len: 0.34, r: 0.44, n: 4, rings: 3 },
        { x: 1.4, z: 0.25, top: 0, len: 0.27, r: 0.38, n: 4, rings: 3 },
      ],
      21,
    ),
  () =>
    strands(
      [
        { x: 0, z: 0, top: 0, len: 0.86, r: 0.52, n: 5, rings: 5 },
        { x: 0.08, z: 0, top: -0.3, len: 0.7, r: 0.34, n: 4, rings: 4, dx: 1.1, dz: 0.3 },
        { x: -0.1, z: 0.05, top: -0.46, len: 0.4, r: 0.28, n: 4, rings: 3, dx: -0.9, dz: -0.4 },
      ],
      47,
    ),
];

/** The rusticles of one wreck: a draw per growth, the kinds mixed by where each hangs. */
export function makeRusticles(list: InstanceList, name: string): THREE.InstancedMesh[] {
  const sorted = RUSTICLES.map(() => new InstanceList());
  list.matrices.forEach((m, i) => {
    const e = m.elements;
    const h = Math.abs(Math.sin(e[12]! * 12.9 + e[13]! * 78.2 + e[14]! * 37.7) * 437.5) % 1;
    const to = sorted[h < 0.42 ? 0 : h < 0.74 ? 1 : 2]!;
    to.matrices.push(m);
    to.colors.push(list.colors[i]!);
  });
  return sorted.flatMap((l, k) => {
    const g = cachedGeo(`rusticle-${k}`, RUSTICLES[k]!);
    return makeInstanced(g, rusticleMaterial(), l, `${name}-rusticles-${k}`) ?? [];
  });
}

const _up = new THREE.Vector3();
/**
 * Hang one rusticle at `p`. `len` is the nominal length; strands are thin
 * (radius 3-8% of length), vary in thickness, and hang almost straight down.
 */
export function hangRusticle(
  list: InstanceList,
  p: THREE.Vector3,
  len: number,
  rnd: () => number,
  girth = 1,
): void {
  const L = len * (0.75 + rnd() * 0.3);
  // Length comes from more rust, not a fatter root: a rusticle is an icicle, never a funnel.
  const r = Math.min(0.08, Math.max(0.014, L * (0.034 + rnd() * rnd() * 0.06)) * girth);
  const m = new THREE.Matrix4().compose(
    p,
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler((rnd() - 0.5) * 0.12, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.12),
    ),
    _up.set(r * 2, L, r * 2),
  );
  // Deep ochre to brown, subtle; never neon.
  const shade = 0.42 + 0.75 * rnd() ** 2;
  const warm = rnd();
  list.push(m, new THREE.Color(shade, shade * (0.74 + warm * 0.2), shade * (0.55 + warm * 0.4)));
}

// ------------------------------------------------------------- openings

/** Tag a panel piece for `openingMaterial`: 0 solid, 1 a round hole, 2 a square one. */
function hole(g: THREE.BufferGeometry, kind: 0 | 1 | 2): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  g.setAttribute('aHole', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
  return g;
}

/** Porthole: a riveted ring standing off the plate, an eyebrow above it, and the hole, 1 m across. */
export function portholeGeometry(): THREE.BufferGeometry {
  return cachedGeo('porthole', () => {
    const ring = new THREE.LatheGeometry(
      [
        [0.58, -0.12],
        [0.56, 0.03],
        [0.49, 0.06],
        [0.43, 0.03],
        [0.42, -0.02],
      ].map(([r, z]) => new THREE.Vector2(r, z)),
      10,
    ).rotateX(Math.PI / 2);
    const brow = new THREE.TorusGeometry(0.67, 0.03, 3, 5, Math.PI * 0.6)
      .rotateZ(Math.PI * 0.2)
      .translate(0, 0, 0.08);
    const pane = new THREE.CircleGeometry(0.44, 10);
    const steel = new THREE.Color(0x3a2417);
    const a = hole(
      colourise(normalise(ring), () => steel),
      0,
    );
    const b = hole(
      colourise(normalise(brow), () => steel),
      0,
    );
    const c = hole(
      colourise(normalise(pane), () => steel),
      1,
    );
    return mergeGeometries([a, b, c], false)!;
  });
}

/** Window or door opening: a frame round a dark recess, 1 x 1 m, facing +Z. */
export function windowGeometry(): THREE.BufferGeometry {
  return cachedGeo('window', () => {
    const frame: THREE.BufferGeometry[] = [];
    for (const [w, h, x, y] of [
      [1.04, 0.08, 0, 0.465],
      [1.08, 0.1, 0, -0.47],
      [0.08, 1, 0.465, 0],
      [0.08, 1, -0.465, 0],
    ] as const) {
      const b = new THREE.BoxGeometry(w, h, 0.16);
      b.translate(x, y, 0.02);
      frame.push(normalise(b));
    }
    const rust = new THREE.Color(0x3a2417);
    const p = hole(
      colourise(normalise(new THREE.PlaneGeometry(0.88, 0.88)), () => rust),
      2,
    );
    const f = hole(
      colourise(mergeGeometries(frame, false)!, () => rust),
      0,
    );
    return mergeGeometries([p, f], false)!;
  });
}

const _look = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _zero = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** Place a +Z-facing unit panel at `p`, facing along `normal`, scaled (w, h). */
export function facingMatrix(
  p: THREE.Vector3,
  normal: THREE.Vector3,
  w: number,
  h: number,
): THREE.Matrix4 {
  _look.lookAt(_zero, normal, Y);
  _q.setFromRotationMatrix(_look);
  // lookAt points -Z at the target direction; flip so +Z faces out.
  _q.multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI));
  return new THREE.Matrix4().compose(p, _q, _s.set(w, h, Math.max(w, h)));
}

// ------------------------------------------------------------- railings

/** Unit cylinder (radius 1, height 1, centred) used for posts and rails. */
export function barGeometry(): THREE.BufferGeometry {
  return cachedGeo('bar', () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    const c = new THREE.Color(0x4d3222);
    const bar = colourise(normalise(g), () => c);
    // Mid-plate on the steel shader's grid: no lap or rivet runs along a rail.
    const uv = new Float32Array(bar.getAttribute('position').count * 2);
    for (let i = 0; i < uv.length; i += 2) uv.set([0.31, 0.125], i);
    bar.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return bar;
  });
}

interface RailOptions {
  height?: number;
  postSpacing?: number;
  /** Fraction of panels missing. */
  missing?: number;
  /** Max outward lean of a bent panel (radians). */
  bend?: number;
  /** Outward direction in the XZ plane at a point; the rail bends that way. */
  outward?: (p: THREE.Vector3) => THREE.Vector3;
  radius?: number;
}

/**
 * A ship's railing along a polyline: posts every `postSpacing` m with a top rail
 * and a mid rail, some panels missing and some bent outward, as the Titanic's
 * are. Adds bar instances to `list`.
 */
export function railing(
  list: InstanceList,
  path: readonly THREE.Vector3[],
  rnd: () => number,
  o: RailOptions = {},
): void {
  const h = o.height ?? 1.1;
  const spacing = o.postSpacing ?? 1.4;
  const r = o.radius ?? 0.035;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const n = Math.max(1, Math.round(a.distanceTo(b) / spacing));
    for (let k = 0; k < n; k++) pts.push(new THREE.Vector3().lerpVectors(a, b, k / n));
  }
  pts.push(path[path.length - 1]!.clone());
  const tops: THREE.Vector3[] = [];
  const mids: THREE.Vector3[] = [];
  const keep: boolean[] = [];
  // Bends come in runs, like a section of rail pushed over together.
  let bendRun = 0;
  let bendAmt = 0;
  for (const p of pts) {
    if (bendRun <= 0 && rnd() < 0.12) {
      bendRun = 2 + Math.floor(rnd() * 5);
      bendAmt = (o.bend ?? 0.6) * (0.4 + rnd() * 0.6);
    }
    const lean = bendRun-- > 0 ? bendAmt : (rnd() - 0.5) * 0.12;
    const out = o.outward ? o.outward(p) : new THREE.Vector3(0, 0, 0);
    const top = new THREE.Vector3(
      p.x + out.x * Math.sin(lean) * h,
      p.y + Math.cos(lean) * h,
      p.z + out.z * Math.sin(lean) * h,
    );
    tops.push(top);
    mids.push(new THREE.Vector3().lerpVectors(p, top, 0.5));
    keep.push(rnd() >= (o.missing ?? 0.12));
  }
  const col = new THREE.Color(1, 1, 1);
  for (let i = 0; i < pts.length; i++) {
    if (!keep[i]) continue;
    list.push(spanMatrix(pts[i]!, tops[i]!, r * 1.3, r * 1.3), col);
    if (i + 1 < pts.length && keep[i + 1]) {
      list.push(spanMatrix(tops[i]!, tops[i + 1]!, r, r), col);
      list.push(spanMatrix(mids[i]!, mids[i + 1]!, r * 0.8, r * 0.8), col);
    }
  }
}

// ------------------------------------------------------------ sessile life

/**
 * Deep-sea anemone, 1 m tall: a column and a crown of short tentacles. The
 * pale geometry colour is tinted per instance (white, pink, orange).
 */
export function anemoneGeometry(): THREE.BufferGeometry {
  return cachedGeo('anemone', () => {
    const parts: THREE.BufferGeometry[] = [];
    const col = new THREE.CylinderGeometry(0.28, 0.34, 0.6, 9, 1);
    col.translate(0, 0.3, 0);
    parts.push(normalise(col));
    const disc = new THREE.CylinderGeometry(0.42, 0.3, 0.12, 9, 1);
    disc.translate(0, 0.64, 0);
    parts.push(normalise(disc));
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const t = new THREE.ConeGeometry(0.05, 0.42, 4, 1);
      t.rotateZ(-0.9);
      t.translate(0.2, 0, 0);
      t.rotateY(a);
      t.translate(Math.cos(a) * 0.2, 0.8, -Math.sin(a) * 0.2);
      parts.push(normalise(t));
    }
    const g = mergeGeometries(parts, false)!;
    // A dark, mud-stained foot; only the crown is pale.
    const base = new THREE.Color(0.2, 0.16, 0.13);
    const tipC = new THREE.Color(0.72, 0.66, 0.6);
    const c = new THREE.Color();
    return colourise(g, (_x, y) => c.copy(base).lerp(tipC, THREE.MathUtils.clamp(y, 0, 1)));
  });
}

/** Sea squirt: a translucent-looking pale tube with a siphon at the top, 1 m tall. */
export function squirtGeometry(): THREE.BufferGeometry {
  return cachedGeo('squirt', () => {
    const body = new THREE.CylinderGeometry(0.22, 0.3, 0.8, 8, 3);
    body.translate(0, 0.4, 0);
    const pos = body.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const w = 1 + 0.25 * Math.sin(y * 4);
      pos.setX(i, pos.getX(i) * w);
      pos.setZ(i, pos.getZ(i) * w);
    }
    const siphon = new THREE.CylinderGeometry(0.1, 0.14, 0.25, 6, 1, true);
    siphon.rotateZ(0.4);
    siphon.translate(0.08, 0.88, 0);
    const g = mergeGeometries([normalise(body), normalise(siphon)], false)!;
    const foot = new THREE.Color(0.22, 0.19, 0.15);
    const top = new THREE.Color(0.66, 0.63, 0.55);
    const c = new THREE.Color();
    return colourise(g, (_x, y) => c.copy(foot).lerp(top, THREE.MathUtils.clamp(y, 0, 1)));
  });
}

/** Instance tints for sessile life on the Endurance (white, cream, pink, orange). */
export const LIFE_TINTS = [0xd8d0c4, 0xc9b198, 0xb98a80, 0xb06a48, 0xbdb088, 0x9a8fa0] as const;
