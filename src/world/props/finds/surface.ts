/** Placing things on sculpted rock: samples of its skin, and instanced crowds of animals. */

import * as THREE from 'three';
import { S, SurfaceBin, mod, type Surface } from './kit.js';
import { relicMaterial, relicSwarmMaterial } from './material.js';

export interface Perch {
  p: THREE.Vector3;
  n: THREE.Vector3;
}

/** Up to `count` spots on a mesh that `ok` accepts, at least `gap` metres apart. */
export function perches(
  g: THREE.BufferGeometry,
  count: number,
  gap: number,
  rnd: () => number,
  ok: (p: THREE.Vector3, n: THREE.Vector3) => boolean,
): Perch[] {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const out: Perch[] = [];
  const cells = new Map<string, THREE.Vector3[]>();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = Math.max(gap, 1e-3);
  for (let t = 0; t < count * 40 && out.length < count; t++) {
    const i = Math.floor(rnd() * pos.count);
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    if (!ok(p, n)) continue;
    const [a, b, d] = [Math.floor(p.x / c), Math.floor(p.y / c), Math.floor(p.z / c)];
    let clear = true;
    if (gap > 0)
      for (let q = 0; q < 27 && clear; q++) {
        const list = cells.get(
          `${a + (q % 3) - 1},${b + (Math.floor(q / 3) % 3) - 1},${d + Math.floor(q / 9) - 1}`,
        );
        if (list?.some((o) => o.distanceToSquared(p) < gap * gap)) clear = false;
      }
    if (!clear) continue;
    const at = p.clone();
    const key = `${a},${b},${d}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(at);
    out.push({ p: at, n: n.clone() });
  }
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Stand something on a perch: `lift` 0 leans it out along the rock's normal, 1 stands it upright. */
export function seat(
  { p, n }: Perch,
  scale: number,
  yaw: number,
  lift = 0.5,
  sink = 0,
): THREE.Matrix4 {
  const up = n.clone().lerp(UP, lift).normalize();
  const q = new THREE.Quaternion()
    .setFromUnitVectors(UP, up)
    .multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
  return new THREE.Matrix4().compose(
    p.clone().addScaledVector(n, -sink),
    q,
    new THREE.Vector3(scale, scale, scale),
  );
}

/** Many copies of one relic piece in one draw. */
export function crowd(
  name: string,
  g: THREE.BufferGeometry,
  at: readonly THREE.Matrix4[],
  colors?: readonly THREE.Color[],
): THREE.InstancedMesh | null {
  if (!at.length) return null;
  const m = new THREE.InstancedMesh(g, relicMaterial(), at.length);
  at.forEach((t, i) => m.setMatrixAt(i, t));
  colors?.forEach((c, i) => m.setColorAt(i, c));
  m.computeBoundingBox();
  m.computeBoundingSphere();
  m.name = name;
  m.userData.noShadow = at.length > 150;
  return m;
}

export interface Swimmer {
  at: THREE.Matrix4;
  /** Orbit radius (m), speed (rad/s), phase, rise (m). */
  orbit: readonly [number, number, number, number];
}

/** A swarm circling its spots; moves on the GPU. */
export function swarm(
  name: string,
  g: THREE.BufferGeometry,
  list: readonly Swimmer[],
): THREE.InstancedMesh | null {
  if (!list.length) return null;
  g.setAttribute(
    'aSwarm',
    new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((s) => [...s.orbit])), 4),
  );
  const m = new THREE.InstancedMesh(g, relicSwarmMaterial(), list.length);
  list.forEach((s, i) => m.setMatrixAt(i, s.at));
  m.computeBoundingBox();
  m.computeBoundingSphere();
  m.boundingSphere!.radius += Math.max(...list.map((s) => s.orbit[0])) * 1.5;
  m.name = name;
  return m;
}

// ------------------------------------------------------------ small animals for crowds

type Seg = [THREE.Vector3, THREE.Vector3, number, number];

/** Straight tapered limbs, `n`-sided, open ended. */
export function limbs(segs: readonly Seg[], n = 3): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (const [a, b, r0, r1] of segs) {
    d.subVectors(b, a).normalize();
    u.set(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0)
      .cross(d)
      .normalize();
    w.crossVectors(d, u);
    const base = pos.length / 3;
    for (const [p, r] of [
      [a, r0],
      [b, r1],
    ] as const)
      for (let j = 0; j < n; j++) {
        const t = (j / n) * Math.PI * 2;
        const x = u.x * Math.cos(t) + w.x * Math.sin(t);
        const y = u.y * Math.cos(t) + w.y * Math.sin(t);
        const z = u.z * Math.cos(t) + w.z * Math.sin(t);
        pos.push(p.x + x * r, p.y + y * r, p.z + z * r);
        nrm.push(x, y, z);
      }
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      idx.push(base + j, base + k, base + n + j, base + k, base + n + k, base + n + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/**
 * A vent shrimp (Rimicaris), 1 unit long, head to -Z: a swollen pale carapace carrying the bright
 * paired organ on its back where eyes should be, a ribbed tail and a fan.
 */
export function ventShrimp(): THREE.BufferGeometry {
  const b = new SurfaceBin();
  const body: Surface = { color: 0xf3dccb, rough: 0.35, relief: 0, worn: 0.1, sway: 0.03 };
  const g = new THREE.CylinderGeometry(1, 1, 1, 6, 6, true).rotateX(Math.PI / 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i) + 0.5; // 0 head .. 1 tail
    const w =
      t < 0.45 ? 0.05 + 0.095 * Math.sin((t / 0.45) * 2.4 + 0.25) : 0.105 - 0.13 * (t - 0.45);
    const rib = t > 0.45 ? 1 + 0.09 * Math.sin(t * 58) : 1;
    p.setXYZ(
      i,
      p.getX(i) * w * rib,
      0.12 + p.getY(i) * w * 1.15 * rib + 0.07 * Math.sin(t * Math.PI),
      t - 0.5,
    );
  }
  g.computeVertexNormals();
  const eye = new THREE.Color(0xfff4ec);
  const gut = new THREE.Color(0xb06a4c);
  b.add(g, body, undefined, (x, y, z, c) => {
    if (z < -0.02 && z > -0.34 && y > 0.22 && Math.abs(x) < 0.05) c.copy(eye);
    else if (z < 0) c.lerp(gut, 0.25);
  });
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const s: Seg[] = [];
  for (const x of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -0.26 + i * 0.12;
      s.push([v(x * 0.07, 0.09, z), v(x * 0.2, 0, z + 0.05), 0.016, 0.006]);
    }
    s.push([v(x * 0.03, 0.14, -0.46), v(x * 0.13, 0.16, -0.72), 0.012, 0.003]);
    s.push([v(x * 0.02, 0.1, 0.44), v(x * 0.08, 0.07, 0.6), 0.03, 0.034]);
  }
  b.add(limbs(s), mod(S.china, { color: 0xe9c4b0, rough: 0.4, worn: 0, sway: 0.04 }));
  return b.geometry()!;
}
