/**
 * Building kit for the finds (`feature: "find-set"`): a parts bin whose pieces carry their own
 * surface (see material.ts), a few shapes the lathe and tube primitives do not cover, and the
 * context a set builder works with. Local frame as for every prop: metres, y = 0 at the prop's
 * ground, -Z along its heading.
 */

import * as THREE from 'three';
import { runThrough, sliced, type Steps } from '../../../util/slices.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm3, lump, mulberry32 } from '../geo/shared.js';
import { relicMaterial } from './material.js';

export { fbm3, lump, mulberry32 };
export { beam, curl, jitter, strut, trs, v3 } from '../wrecks/kit.js';

/** What a piece is made of. */
export interface Surface {
  color: number;
  /** Roughness 0..1. */
  rough: number;
  metal?: number;
  /** Relief depth (m; below 0 the piece is bedded rock) and frequency (1/m). */
  relief?: number;
  freq?: number;
  /** Silt, stain and edge wear, 0..1. */
  worn?: number;
  glow?: number;
  /** Metres of sway at height 1 m above `swayFrom` (soft animals). */
  sway?: number;
}

/** Named surfaces, in natural colours; the lamps do the rest. */
export const S = {
  rust: { color: 0x452a1d, rough: 0.92, metal: 0.05, relief: 0.05, freq: 5, worn: 0.8 },
  rustDark: { color: 0x261812, rough: 0.95, metal: 0.05, relief: 0.06, freq: 4, worn: 0.8 },
  rustPale: { color: 0x674630, rough: 0.95, relief: 0.03, freq: 9, worn: 0.7 },
  iron: { color: 0x231e1b, rough: 0.7, metal: 0.45, relief: 0.012, freq: 16, worn: 0.7 },
  bronze: { color: 0x57472c, rough: 0.62, metal: 0.4, relief: 0.004, freq: 30, worn: 0.45 },
  verdigris: { color: 0x4d7a63, rough: 0.8, metal: 0.25, relief: 0.006, freq: 26, worn: 0.6 },
  brass: { color: 0x7a6238, rough: 0.5, metal: 0.6, relief: 0.003, freq: 30, worn: 0.4 },
  china: { color: 0xe9e6dc, rough: 0.16, relief: 0.0004, freq: 20, worn: 0.16 },
  chinaBlue: { color: 0x2f4a78, rough: 0.18, relief: 0.0004, freq: 20, worn: 0.15 },
  enamel: { color: 0xd9d4c4, rough: 0.28, relief: 0.003, freq: 6, worn: 0.42 },
  glassGreen: { color: 0x0c1a10, rough: 0.09, relief: 0.0006, freq: 20, worn: 0.25 },
  glassBrown: { color: 0x1d1209, rough: 0.1, relief: 0.0006, freq: 20, worn: 0.25 },
  leather: { color: 0x3b2417, rough: 0.55, relief: 0.006, freq: 45, worn: 0.4 },
  leatherTan: { color: 0x6b4526, rough: 0.6, relief: 0.006, freq: 45, worn: 0.45 },
  sole: { color: 0x1d1511, rough: 0.8, relief: 0.004, freq: 40, worn: 0.4 },
  coal: { color: 0x0e0d0c, rough: 0.72, relief: 0.012, freq: 14, worn: 0.6 },
  wood: { color: 0x4b3220, rough: 0.88, relief: 0.01, freq: 12, worn: 0.6 },
  mud: { color: 0x544a3c, rough: 1, relief: 0.06, freq: 3, worn: 0.5 },
  basalt: { color: 0x24211f, rough: 0.78, relief: 0.07, freq: 3.2, worn: 0.6 },
  basaltGlass: { color: 0x161516, rough: 0.66, relief: 0.05, freq: 4, worn: 0.6 },
  ash: { color: 0x5d574d, rough: 1, relief: 0.09, freq: 2.2, worn: 0.5 },
  pumice: { color: 0x9c968a, rough: 1, relief: 0.05, freq: 9, worn: 0.6 },
  carbonate: { color: 0xb3ada0, rough: 0.9, relief: 0.05, freq: 4, worn: 0.55 },
  sulfide: { color: 0x211b18, rough: 0.85, metal: 0.15, relief: 0.07, freq: 5, worn: 0.75 },
  ironMat: { color: 0x74431f, rough: 1, relief: 0.05, freq: 7, worn: 0.4 },
  coralWhite: { color: 0xf0eadc, rough: 0.7, relief: 0.006, freq: 40, worn: 0.12 },
  coralDead: { color: 0x8d8371, rough: 0.95, relief: 0.012, freq: 30, worn: 0.5 },
  titanium: { color: 0x8d9296, rough: 0.35, metal: 0.8, relief: 0.001, freq: 30, worn: 0.3 },
  paintYellow: { color: 0xd79a12, rough: 0.45, relief: 0.002, freq: 20, worn: 0.35 },
  paintOrange: { color: 0xd9531a, rough: 0.5, relief: 0.002, freq: 20, worn: 0.35 },
  paintWhite: { color: 0xc9ccca, rough: 0.45, relief: 0.002, freq: 20, worn: 0.3 },
  rubber: { color: 0x141414, rough: 0.65, relief: 0.001, freq: 30, worn: 0.3 },
} satisfies Record<string, Surface>;

/** A surface with some values changed. */
export const mod = (s: Surface, o: Partial<Surface>): Surface => ({ ...s, ...o });

const _c = new THREE.Color();
type Tint = (x: number, y: number, z: number, c: THREE.Color, i: number) => void;
const _o = new THREE.Vector3();

/** Collects surfaced pieces; `mesh()` merges them into one draw call. */
export class SurfaceBin {
  private readonly parts: THREE.BufferGeometry[] = [];

  /** `tint` may recolour each vertex after the piece is placed. */
  add(geom: THREE.BufferGeometry, s: Surface, m?: THREE.Matrix4, tint?: Tint): this {
    let g = geom;
    for (const name of Object.keys(g.attributes))
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.index) {
      const n = g.getAttribute('position').count;
      g.setIndex(Array.from({ length: n }, (_, i) => i));
    }
    g.clearGroups();
    if (m) g = g.applyMatrix4(m);
    const pos = g.getAttribute('position');
    const n = pos.count;
    // Sway grows with distance from the piece's own foot.
    _o.set(0, 0, 0);
    if (m) _o.setFromMatrixPosition(m);
    // Sculpted pieces know which of their vertices sit in clefts.
    const ao = geom.userData.ao as ArrayLike<number> | undefined;
    const { rough, metal = 0, relief = 0, worn = 0, freq = 10, glow = 0, sway = 0 } = s;
    const ox = _o.x;
    const oy = _o.y;
    const oz = _o.z;
    // Written value by value: an outcrop or smoker mound has tens of thousands of tinted vertices.
    const paint = function* (): Steps<{ col: Float32Array; surf: Float32Array; fx: Float32Array }> {
      const col = new Float32Array(n * 3);
      const surf = new Float32Array(n * 4);
      const fx = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        if (i > 0 && i % 250 === 0) yield;
        _c.set(s.color);
        tint?.(pos.getX(i), pos.getY(i), pos.getZ(i), _c, i);
        if (ao) _c.multiplyScalar(0.16 + 0.84 * ao[i]!);
        col[i * 3] = _c.r;
        col[i * 3 + 1] = _c.g;
        col[i * 3 + 2] = _c.b;
        surf[i * 4] = rough;
        surf[i * 4 + 1] = metal;
        surf[i * 4 + 2] = relief;
        surf[i * 4 + 3] = worn;
        fx[i * 3] = freq;
        fx[i * 3 + 1] = glow;
        if (sway)
          fx[i * 3 + 2] = sway * Math.hypot(pos.getX(i) - ox, pos.getY(i) - oy, pos.getZ(i) - oz);
      }
      return { col, surf, fx };
    };
    const painted = n >= 2000 ? sliced(paint, (done) => done) : runThrough(paint());
    g.setAttribute('color', new THREE.BufferAttribute(painted.col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(painted.surf, 4));
    g.setAttribute('aFx', new THREE.BufferAttribute(painted.fx, 3));
    this.parts.push(g);
    return this;
  }

  /**
   * Mud on everything added so far: thick on upward faces, a stained tide mark up to `line` metres
   * above the seabed. Glaze and glass under it go dull. `amount` 0..1.
   */
  *silt(ground: (x: number, z: number) => number, amount: number, line = 0.05): Steps<void> {
    const mud = new THREE.Color(0x665b4c);
    const stain = new THREE.Color(0x4a3521);
    for (const g of this.parts) {
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const col = g.getAttribute('color');
      const surf = g.getAttribute('aSurf');
      // One height for the whole of a small thing.
      const y0 = ground(pos.getX(0), pos.getZ(0));
      yield;
      for (let i = 0; i < pos.count; i++) {
        const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
        const n = fbm3(x * 9, y * 9, z * 9, 77, 2);
        const up = THREE.MathUtils.smoothstep(nor.getY(i) + 0.9 * (n - 0.5), 0.15, 0.8) * amount;
        const low = 1 - THREE.MathUtils.smoothstep(y - y0 + 0.05 * (n - 0.5), 0, line);
        _c.fromBufferAttribute(col, i);
        _c.multiplyScalar(1 - 0.45 * amount * n);
        _c.lerp(stain, 0.55 * low).lerp(mud, 0.92 * up);
        col.setXYZ(i, _c.r, _c.g, _c.b);
        const dull = Math.max(up, 0.7 * low, 0.35 * amount);
        surf.setX(i, surf.getX(i) + (0.95 - surf.getX(i)) * dull);
      }
    }
  }

  /** Move the piece just added (its colours were worked out where it was built). */
  turnLast(m: THREE.Matrix4): this {
    this.parts[this.parts.length - 1]!.applyMatrix4(m);
    return this;
  }

  /** Merge a finished bin in, optionally placed by `m`. */
  addBin(b: SurfaceBin, m?: THREE.Matrix4): this {
    for (const p of b.parts) this.parts.push(m ? p.clone().applyMatrix4(m) : p.clone());
    return this;
  }

  get size(): number {
    return this.parts.length;
  }

  get vertexCount(): number {
    let n = 0;
    for (const p of this.parts) n += p.getAttribute('position').count;
    return n;
  }

  geometry(): THREE.BufferGeometry | null {
    if (!this.parts.length) return null;
    const merged = mergeGeometries(this.parts, false);
    if (!merged) throw new Error('finds: geometry merge failed');
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }

  mesh(name: string): THREE.Mesh | null {
    const g = this.geometry();
    if (!g) return null;
    const m = new THREE.Mesh(g, relicMaterial());
    m.name = name;
    return m;
  }
}

// ------------------------------------------------------------ shapes

/** A lathe from [radius, height] pairs; walls that double back make real hollow vessels. */
export function lathe(profile: readonly (readonly [number, number])[], segs = 20) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)),
    segs,
  );
}

/** A round tube through points. */
export function tube(
  pts: readonly THREE.Vector3[],
  r: number,
  segs = 24,
  radial = 7,
  closed = false,
) {
  return new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([...pts], closed),
    segs,
    r,
    radial,
    closed,
  );
}

/** Displace along the normal by fractal noise; coincident vertices stay together. */
export function roughen(g: THREE.BufferGeometry, amp: number, freq: number, seed: number) {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const moved = function* (): Steps<Float32Array> {
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      if (i % 100 === 99) yield;
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      out[i * 3] = x + (fbm3(x * freq, y * freq, z * freq, seed, 3) - 0.5) * 2 * amp;
      out[i * 3 + 1] =
        y + (fbm3(x * freq + 31, y * freq, z * freq, seed ^ 0x5a, 3) - 0.5) * 2 * amp;
      out[i * 3 + 2] =
        z + (fbm3(x * freq, y * freq, z * freq + 17, seed ^ 0xa5, 3) - 0.5) * 2 * amp;
    }
    return out;
  };
  // A set of many small pieces would only be started over many times.
  const work = p.count < 3000 ? runThrough(moved()) : sliced(moved, (done) => done);
  (p.array as Float32Array).set(work);
  p.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** A flat outline (x, y) given thickness along z, centred. */
export function slab(outline: readonly (readonly [number, number])[], depth: number, bevel = 0) {
  const sh = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 6,
  });
  return g.translate(0, 0, -depth / 2);
}

/**
 * An angular broken block: a subdivided box with its corners pulled in unevenly and its faces
 * flat-shaded, for talus, joint blocks and slabs.
 */
export function brokenBlock(sx: number, sy: number, sz: number, seed: number, cut = 0.22) {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3).toNonIndexed();
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = fbm3(x * 1.9 + 5, y * 1.9 + 5, z * 1.9 + 5, seed, 2) - 0.5;
    const corner = Math.max(0, Math.abs(x) + Math.abs(y) + Math.abs(z) - 0.85);
    const f = 1 + n * cut * 1.6 - corner * cut;
    p.setXYZ(i, x * f * sx, y * f * sy, z * f * sz);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * A boulder: a sphere cut by random planes, so it has faces, worn edges and a real silhouette,
 * then roughened. `facets` 5 (slabby) to 14 (rounded).
 */
export function rock(
  sx: number,
  sy: number,
  sz: number,
  seed: number,
  facets = 9,
  res = 7,
  rough = 0.06,
) {
  const g0 = new THREE.IcosahedronGeometry(1, res);
  g0.deleteAttribute('uv');
  g0.deleteAttribute('normal');
  const g = mergeVertices(g0, 1e-4);
  g0.dispose();
  const r = mulberry32(seed * 31 + 7);
  const cuts = Array.from({ length: facets }, () => {
    const z = r() * 2 - 1;
    const a = r() * Math.PI * 2;
    const q = Math.sqrt(1 - z * z);
    return { n: new THREE.Vector3(q * Math.cos(a), z, q * Math.sin(a)), d: 0.55 + r() * 0.3 };
  });
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let t = 1;
    for (const c of cuts) {
      const k = v.dot(c.n);
      if (k > 0.05) t = Math.min(t, c.d / k);
    }
    t *= 1 + (fbm3(v.x * 2.4 + 9, v.y * 2.4 + 9, v.z * 2.4 + 9, seed, 4) - 0.5) * rough * 5;
    p.setXYZ(i, v.x * t * sx * 0.62, v.y * t * sy * 0.62, v.z * t * sz * 0.62);
  }
  g.computeVertexNormals();
  return g;
}

/** A ground-hugging patch of `r` metres: raised or sunk by `h(x, z)`, its rim tucked under the sand. */
export function groundPatch(
  rx: number,
  rz: number,
  ground: (x: number, z: number) => number,
  h: (x: number, z: number, t: number) => number,
  rings = 14,
  segs = 48,
  /** How far under the ground its rim goes, in metres. */
  tuck = 0.25,
) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const x = Math.cos(a) * rx * t;
      const z = Math.sin(a) * rz * t;
      const edge = THREE.MathUtils.smoothstep(t, 0.72, 1);
      pos.push(x, ground(x, z) + h(x, z, t) * (1 - edge) - edge * tuck, z);
      if (i < rings) {
        const k = (j + 1) % segs;
        const a0 = i * segs + j;
        const b0 = i * segs + k;
        const a1 = a0 + segs;
        const b1 = b0 + segs;
        idx.push(a0, b1, a1, a0, b0, b1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** What a set builder is given. */
export interface FindContext {
  /** Set size from props.json `dimensions_m`. */
  dims: readonly [number, number, number];
  seed: number;
  rnd: () => number;
  /** Seabed height at a local (x, z), relative to the prop's origin. */
  ground: (x: number, z: number) => number;
  /** 0.35 (low), 0.7 (medium), 1 (high): scales counts and segments, never the subject. */
  detail: number;
  /** Pieces that hold the silhouette: also drawn at a distance. */
  big: SurfaceBin;
  /** Small pieces, drawn only near. */
  fine: SurfaceBin;
  /** Anything that needs its own mesh (instances, animated swarms). */
  extra: THREE.Object3D[];
  /** Seabed heaped against the set (`userData.seabed`): drawn at every distance. */
  beds: THREE.Mesh[];
  /** Solid boxes for the sub to bump into. */
  solids: THREE.Box3[];
  /** Raw props.json entry, for set options. */
  raw: Record<string, unknown>;
  /** Work to do after the builder, in order, each a little at a time. */
  jobs: Steps<void>[];
}
