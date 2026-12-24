/**
 * The mud a hull is standing in, at a grain the terrain mesh cannot hold: a soft
 * uneven fillet that climbs the plating and thins out onto the real bed. Drawn
 * with the seabed's own material (Terrain.dress), so there is no seam to see.
 */

import * as THREE from 'three';
import { sliced, type Steps } from '../../../util/slices.js';
import { loftPoint, type LoftSpec } from './kit.js';
import { hullFrame } from './ship.js';
import { valueNoise3, type LocalHeightFn } from './shared.js';

/** Metres out from the plating, from just inside it to where the drift has sunk into the bed. */
const REACH = [-0.7, 0, 0.35, 0.8, 1.5, 2.5, 4, 6.2, 9] as const;

export function mudDrift(
  spec: LoftSpec,
  ground: LocalHeightFn,
  seed: number,
  s1: number,
  step: number,
  /** How high the mud stands against the hull above the bed at s (m). */
  heap: (s: number) => number,
): THREE.Mesh {
  const g = sliced(
    function* (): Steps<THREE.BufferGeometry> {
      // Aft along port, round the stem, and back along starboard.
      const ribs: { p: THREE.Vector3; n: THREE.Vector3; s: number }[] = [];
      const at = (s: number, side: -1 | 1): { p: THREE.Vector3; n: THREE.Vector3; s: number } => {
        const y = ground(side * spec.half(s, 3), s - spec.L / 2) + 0.4;
        const n = hullFrame(spec, Math.max(0.4, s), y, side).n.setY(0).normalize();
        return { p: loftPoint(spec, s, y, side, new THREE.Vector3()), n, s };
      };
      const count = Math.ceil(s1 / step);
      for (let i = count; i >= 0; i--) {
        if (i < count && (count - i) % 35 === 0) yield;
        ribs.push(at((i / count) * s1, -1));
      }
      const port = ribs[ribs.length - 1]!;
      const star = at(0, 1);
      for (let k = 1; k < 9; k++) {
        const a = THREE.MathUtils.lerp(
          Math.atan2(port.n.x, -port.n.z),
          Math.atan2(star.n.x, -star.n.z),
          k / 9,
        );
        ribs.push({ p: port.p.clone(), n: new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)), s: 0 });
      }
      for (let i = 0; i <= count; i++) {
        if (i > 0 && i % 35 === 0) yield;
        ribs.push(at((i / count) * s1, 1));
      }
      yield;

      const nk = REACH.length;
      const pos = new Float32Array(ribs.length * nk * 3);
      const idx: number[] = [];
      for (let i = 0; i < ribs.length; i++) {
        if (i > 0 && i % 35 === 0) yield;
        const r = ribs[i]!;
        for (let k = 0; k < nk; k++) {
          const wide = 0.75 + 0.7 * valueNoise3(r.p.x * 0.16, 7.1, r.p.z * 0.16, seed);
          const d = REACH[k]! * (k > 1 ? wide : 1);
          const x = r.p.x + r.n.x * d;
          const z = r.p.z + r.n.z * d;
          const slump = valueNoise3(x * 0.45, 2.2, z * 0.45, seed ^ 0x1f);
          const lump = valueNoise3(x * 1.4, 4.2, z * 1.4, seed ^ 0x2f) - 0.5;
          const near = Math.exp(-Math.max(0, d) / 1.7);
          const out = THREE.MathUtils.smoothstep(k, nk - 3, nk - 1);
          const lift = heap(r.s) * near * (0.35 + 1.3 * slump) + 0.12 * lump * (1 - out);
          const w = (i * nk + k) * 3;
          pos[w] = x;
          pos[w + 1] = ground(x, z) + lift + 0.06 - 0.3 * out;
          pos[w + 2] = z;
          if (!i || !k) continue;
          const b = i * nk + k;
          idx.push(b - nk - 1, b - 1, b, b - nk - 1, b, b - nk);
        }
      }
      yield;
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geom.setIndex(idx);
      geom.computeVertexNormals();
      // Wound for whichever way the ribs run: the mud faces up.
      const nrm = geom.getAttribute('normal');
      let up = 0;
      for (let i = 0; i < nrm.count; i++) up += nrm.getY(i);
      if (up < 0) {
        geom.setIndex(idx.map((_, i) => idx[i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i]!));
        geom.computeVertexNormals();
      }
      // The seabed shader takes a steep face for bare rock; this is mud however it lies.
      const lit = geom.getAttribute('normal');
      for (let i = 0; i < lit.count; i++) {
        const n = new THREE.Vector3(lit.getX(i) * 0.45, Math.abs(lit.getY(i)), lit.getZ(i) * 0.45);
        if (n.y < 0.3) n.y = 0.3;
        n.normalize();
        lit.setXYZ(i, n.x, n.y, n.z);
      }
      return geom;
    },
    (geom) => geom.clone(),
  );
  const mesh = new THREE.Mesh(g);
  mesh.name = 'mud-drift';
  mesh.userData.seabed = true;
  return mesh;
}
