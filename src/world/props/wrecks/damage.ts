/** Battle damage: holes blown in a lofted hull, their edges torn into petals over a black interior. */

import * as THREE from 'three';
import { beam, loftPoint, type LoftSpec, type PartBin } from './kit.js';
import { WRECK_COLORS as C } from './materials.js';
import { hullFrame } from './ship.js';
import { mulberry32 } from './shared.js';

export interface HullHole {
  s: number;
  y: number;
  side: -1 | 1;
  /** Half width and half height (m). */
  rx: number;
  ry: number;
}

/** Cut `h` into the hull: a ragged void on the skin, torn plate standing round it, bent frames across. */
export function hullHole(
  steel: PartBin,
  dark: PartBin,
  spec: LoftSpec,
  h: HullHole,
  seed: number,
  paint: number,
): void {
  const rnd = mulberry32(seed);
  const n = Math.max(9, Math.round((h.rx + h.ry) * 3));
  const jag = Array.from({ length: n }, (_, i) => (i % 2 ? 0.74 : 1.08) + (rnd() - 0.5) * 0.3);
  const on = (dx: number, dy: number): THREE.Vector3 =>
    loftPoint(spec, h.s + dx, h.y + dy, h.side, new THREE.Vector3());
  const { p: c, n: out } = hullFrame(spec, h.s, h.y, h.side);
  const rim = jag.map((k, i) => {
    const a = (i / n) * Math.PI * 2;
    return on(Math.cos(a) * h.rx * k, Math.sin(a) * h.ry * k);
  });
  const tri = (pts: THREE.Vector3[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    g.computeVertexNormals();
    return g;
  };
  const hole: THREE.Vector3[] = [];
  const lift = (p: THREE.Vector3, d: number): THREE.Vector3 => p.clone().addScaledVector(out, d);
  for (let i = 0; i < n; i++) {
    const a = lift(rim[i]!, 0.05);
    const b = lift(rim[(i + 1) % n]!, 0.05);
    const m = lift(c, 0.05);
    hole.push(m, a, b, m, b, a);
  }
  dark.add(tri(hole), 0);
  // Petals: plate folded back from the rim, some in, some out.
  const size = Math.min(h.rx, h.ry);
  for (let i = 0; i < n; i++) {
    const a = rim[i]!;
    const b = rim[(i + 1) % n]!;
    const len = size * (0.25 + rnd() * 0.55);
    const fold = 0.9 + rnd() * 1.5;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const inward = c.clone().sub(mid).normalize();
    const pts: THREE.Vector3[] = [];
    let pa = lift(a, 0.03);
    let pb = lift(b, 0.03);
    for (let k = 1; k <= 3; k++) {
      const th = (fold * k) / 3;
      const step = inward
        .clone()
        .multiplyScalar((Math.cos(th) * len) / 3)
        .addScaledVector(out, (Math.sin(th) * len) / 3);
      const w = k === 3 ? 0.5 : 0.16;
      const na = pa
        .clone()
        .add(step)
        .lerp(pb.clone().add(step), w * rnd());
      const nb = pb
        .clone()
        .add(step)
        .lerp(pa.clone().add(step), w * rnd());
      pts.push(pa, pb, nb, pa, nb, na, pa, nb, pb, pa, na, nb);
      pa = na;
      pb = nb;
    }
    steel.add(tri(pts), rnd() < 0.5 ? paint : C.rust);
  }
  // The ship's frames, still standing behind the plate that covered them.
  const ribs = Math.floor(h.rx / 0.9);
  for (let i = 0; i < ribs; i++) {
    const u = ((i + 0.5) / ribs) * 2 - 1;
    const dx = u * h.rx * 0.8;
    const hh = h.ry * Math.sqrt(1 - u * u * 0.6) * 0.85;
    const cut = rnd() < 0.5 ? -0.1 - rnd() * 0.5 : 1;
    const a = lift(on(dx, -hh), 0.09);
    const b = lift(on(dx + (rnd() - 0.5) * 0.4, hh * cut), 0.09 + (cut < 1 ? rnd() * 0.5 : 0));
    steel.add(beam(a, b, 0.1, 0.09, 4), C.rustDark);
  }
  if (h.ry > 1.5)
    steel.add(
      beam(
        lift(on(-h.rx * 0.8, -h.ry * 0.15), 0.12),
        lift(on(h.rx * 0.75, 0.1), 0.12),
        0.13,
        0.11,
        4,
      ),
      C.rustDark,
    );
}
