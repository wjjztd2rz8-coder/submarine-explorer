/** Animals and corals for the finds: built around a foot at y = 0, one unit = one metre. */

import * as THREE from 'three';
import { S, SurfaceBin, fbm3, lathe, mod, roughen, trs, tube, v3, type Surface } from './kit.js';

const PI = Math.PI;
const UP = v3(0, 1, 0);

/** Open tapered tubes from a list of [from, to, r0, r1], merged as one piece. */
function limbs(
  segs: [THREE.Vector3, THREE.Vector3, number, number][],
  radial = 6,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const u = v3(0, 0, 0);
  const w = v3(0, 0, 0);
  const d = v3(0, 0, 0);
  for (const [a, b, r0, r1] of segs) {
    d.subVectors(b, a).normalize();
    u.set(d.y, -d.x, d.z * 0.3 + 0.1)
      .cross(d)
      .normalize();
    w.crossVectors(d, u);
    const base = pos.length / 3;
    for (const [p, r] of [
      [a, r0],
      [b, r1],
    ] as const)
      for (let j = 0; j < radial; j++) {
        const t = (j / radial) * PI * 2;
        const cx = Math.cos(t);
        const sx = Math.sin(t);
        const nx = u.x * cx + w.x * sx;
        const ny = u.y * cx + w.y * sx;
        const nz = u.z * cx + w.z * sx;
        pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
        nrm.push(nx, ny, nz);
      }
    for (let j = 0; j < radial; j++) {
      const k = (j + 1) % radial;
      idx.push(
        base + j,
        base + k,
        base + radial + j,
        base + k,
        base + radial + k,
        base + radial + j,
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** A stalkless sea lily: ten feathered arms arching up and out into the current. */
export function crinoid(
  b: SurfaceBin,
  m: THREE.Matrix4,
  r: number,
  rnd: () => number,
  color: number,
): void {
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * PI * 2 + rnd() * 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const lift = 0.5 + rnd() * 0.4;
    const at = (t: number) =>
      v3(
        c * r * (t * 0.85 - 0.25 * t * t),
        r * lift * Math.sin(t * 2.2) * 0.95 + 0.04,
        s * r * (t * 0.85 - 0.25 * t * t),
      );
    const n = 9;
    for (let k = 0; k < n; k++) {
      const p = at(k / n);
      const q = at((k + 1) / n);
      const th = r * 0.022 * (1 - (k / n) * 0.75);
      segs.push([p, q, th, th * 0.85]);
      // Pinnules, the feather's barbs.
      const out = v3(-s, 0, c);
      const len = r * 0.17 * Math.sin(((k + 1.2) / (n + 1)) * PI) + r * 0.03;
      for (const side of [-1, 1])
        for (const f of [0.2, 0.7]) {
          const o = p.clone().lerp(q, f);
          segs.push([
            o,
            o
              .clone()
              .addScaledVector(out, side * len)
              .add(v3(0, len * 0.35, 0)),
            th * 0.45,
            th * 0.15,
          ]);
        }
    }
  }
  b.add(limbs(segs, 3), { color, rough: 0.7, relief: 0, worn: 0.1, sway: 0.05 }, m);
  b.add(new THREE.SphereGeometry(r * 0.07, 8, 6), { color, rough: 0.7 }, m);
}

/** A glass sponge: a lattice vase of silica, pale and thin-walled. */
export function glassSponge(b: SurfaceBin, m: THREE.Matrix4, h: number, rnd: () => number): void {
  const g = lathe(
    [
      [0.03 * h, 0],
      [0.045 * h, 0.12 * h],
      [0.13 * h, 0.3 * h],
      [0.24 * h, 0.6 * h],
      [0.27 * h, 0.85 * h],
      [0.33 * h, 1 * h],
      [0.3 * h, 1 * h],
      [0.235 * h, 0.84 * h],
      [0.2 * h, 0.6 * h],
      [0.08 * h, 0.3 * h],
    ],
    20,
  );
  const p = g.getAttribute('position');
  const ph = rnd() * 9;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const f = 1 + 0.09 * Math.sin(a * 5 + ph) * (p.getY(i) / h);
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * (1 + 0.05 * Math.sin(a * 3 + ph)), p.getZ(i) * f);
  }
  g.computeVertexNormals();
  b.add(g, { color: 0xd9dccf, rough: 0.75, relief: 0.03, freq: 34, worn: 0.35 }, m);
}

/**
 * A cold-water stony coral bush (Desmophyllum pertusum): zig-zag branches that fork often and fuse
 * into thickets, each joint ending in an open cup. `h` metres tall. Built once and instanced.
 */
export function stonyCoral(h: number, seed: number, depth: number, rnd: () => number): SurfaceBin {
  const out = new SurfaceBin();
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  const cups: [THREE.Vector3, THREE.Vector3, number][] = [];
  const grow = (p: THREE.Vector3, d: THREE.Vector3, len: number, r: number, lv: number) => {
    // Two short zig-zag segments with a corallite cup at the elbow.
    const side = v3(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5).normalize();
    const mid = p
      .clone()
      .addScaledVector(d, len * 0.5)
      .addScaledVector(side, len * 0.12);
    const end = p.clone().addScaledVector(d, len);
    segs.push([p, mid, r, r * 0.88], [mid, end, r * 0.88, r * 0.76]);
    if (lv > 1 && rnd() < 0.4) cups.push([mid, side.clone().lerp(d, 0.35).normalize(), r * 1.15]);
    if (lv >= depth) {
      cups.push([end, d.clone(), r * 1.35]);
      return;
    }
    const n = lv === 0 ? 5 : lv === 1 ? 3 : 2;
    const spin = rnd() * PI * 2;
    for (let i = 0; i < n; i++) {
      const a = spin + (i / n) * PI * 2 + (rnd() - 0.5) * 0.6;
      const spread = lv === 0 ? 0.95 : 0.7;
      const nd = v3(Math.cos(a) * spread, 0, Math.sin(a) * spread)
        .add(d)
        .add(v3(0, 0.12, 0))
        .normalize();
      grow(end, nd, len * (0.7 + rnd() * 0.25), r * 0.76, lv + 1);
    }
  };
  grow(v3(0, -0.05 * h, 0), UP.clone(), h * 0.24, h * 0.05, 0);
  const live = new THREE.Color(S.coralWhite.color);
  const dead = new THREE.Color(S.coralDead.color);
  const shade = (_x: number, y: number, _z: number, c: THREE.Color) =>
    c.copy(dead).lerp(live, THREE.MathUtils.smoothstep(y / h, 0.12, 0.5));
  out.add(limbs(segs, 4), S.coralWhite, undefined, shade);
  // The cups: flared calices, darker inside where the polyp sits.
  const cg = lathe(
    [
      [0.55, 0],
      [1.05, 1],
      [0.3, 0.55],
    ],
    5,
  );
  for (const [p, d, r] of cups) {
    const q = new THREE.Quaternion().setFromUnitVectors(UP, d);
    out.add(cg.clone(), S.coralWhite, new THREE.Matrix4().compose(p, q, v3(r, r * 1.7, r)), shade);
  }
  cg.dispose();
  void seed;
  return out;
}

/** A sea fan: branches in one plane, facing the current, `h` tall. Colour runs from stem to tip. */
export function seaFan(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  color: number,
  rnd: () => number,
  levels = 6,
): void {
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  const grow = (p: THREE.Vector3, a: number, len: number, r: number, lv: number) => {
    const q = p.clone().add(v3(Math.sin(a) * len, Math.cos(a) * len, (rnd() - 0.5) * len * 0.3));
    segs.push([p, q, r, r * 0.8]);
    if (lv >= levels) return;
    const f = 0.8 + rnd() * 0.16;
    const s = 0.24 + rnd() * 0.24;
    grow(q, a + s, len * f, r * 0.74, lv + 1);
    grow(q, a - s * (0.8 + rnd() * 0.5), len * f, r * 0.74, lv + 1);
    if (rnd() < 0.25) grow(q, a + (rnd() - 0.5) * 0.3, len * f * 0.8, r * 0.7, lv + 1);
  };
  grow(v3(0, 0, 0), (rnd() - 0.5) * 0.2, h * 0.21, h * 0.022, 0);
  b.add(limbs(segs, 4), { color, rough: 0.8, relief: 0.006, freq: 50, worn: 0.15, sway: 0.025 }, m);
}

/** Bubblegum coral: thick, knob-ended pink branches, taller than a person. */
export function bubblegum(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  rnd: () => number,
  color = 0xd9557a,
): void {
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  const knobs: [THREE.Vector3, number][] = [];
  const grow = (p: THREE.Vector3, d: THREE.Vector3, len: number, r: number, lv: number) => {
    const q = p.clone().addScaledVector(d, len);
    segs.push([p, q, r, r * 0.86]);
    knobs.push([q, r * (lv > 3 ? 1.7 : 1.05)]);
    if (lv > 1)
      knobs.push([
        p
          .clone()
          .lerp(q, 0.5)
          .add(v3((rnd() - 0.5) * r, 0, (rnd() - 0.5) * r)),
        r * 1.3,
      ]);
    if (lv >= 5) return;
    const n = lv < 1 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const nd = d
        .clone()
        .add(v3((rnd() - 0.5) * 1.5, 0.15, (rnd() - 0.5) * 0.7))
        .normalize();
      grow(q, nd, len * (0.75 + rnd() * 0.2), r * 0.78, lv + 1);
    }
  };
  grow(v3(0, 0, 0), UP.clone(), h * 0.2, h * 0.032, 0);
  const s: Surface = { color, rough: 0.7, relief: 0.02, freq: 26, worn: 0.15, sway: 0.015 };
  b.add(limbs(segs, 7), s, m);
  const pts: THREE.BufferGeometry[] = [];
  const pos: number[] = [];
  const idx: number[] = [];
  const base = new THREE.IcosahedronGeometry(1, 1);
  const bp = base.getAttribute('position');
  for (const [p, r] of knobs) {
    const o = pos.length / 3;
    for (let i = 0; i < bp.count; i++) {
      pos.push(p.x + bp.getX(i) * r, p.y + bp.getY(i) * r, p.z + bp.getZ(i) * r);
      idx.push(o + i);
    }
  }
  base.dispose();
  void pts;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Round normals on the knobs keep them soft.
  const nrm = new Float32Array(pos.length);
  let k = 0;
  for (const [p, r] of knobs)
    for (let i = 0; i < bp.count; i++, k += 3) {
      nrm[k] = (pos[k]! - p.x) / r;
      nrm[k + 1] = (pos[k + 1]! - p.y) / r;
      nrm[k + 2] = (pos[k + 2]! - p.z) / r;
    }
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(idx);
  b.add(g, s, m);
}

/** A sea anemone: a stout column and a crown of tentacles, `r` across the mouth. */
export function anemone(
  b: SurfaceBin,
  m: THREE.Matrix4,
  r: number,
  color: number,
  rnd: () => number,
): void {
  b.add(
    lathe(
      [
        [r * 0.75, 0],
        [r * 0.6, r * 0.5],
        [r * 0.7, r * 1.3],
        [r * 0.55, r * 1.45],
        [r * 0.15, r * 1.32],
      ],
      14,
    ),
    { color, rough: 0.5, relief: 0.004, freq: 30, worn: 0.1 },
    m,
  );
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  for (let i = 0; i < 34; i++) {
    const a = i * 2.39996;
    const k = 0.45 + 0.35 * ((i % 3) / 2);
    const p = v3(Math.cos(a) * r * k, r * 1.42, Math.sin(a) * r * k);
    const out = 0.5 + 0.7 * k + rnd() * 0.3;
    const q = p.clone().add(v3(Math.cos(a) * r * out * 0.6, r * 0.55, Math.sin(a) * r * out * 0.6));
    const e = q
      .clone()
      .add(v3(Math.cos(a) * r * out * 0.55, r * 0.15, Math.sin(a) * r * out * 0.55));
    segs.push([p, q, r * 0.05, r * 0.04], [q, e, r * 0.04, r * 0.015]);
  }
  b.add(limbs(segs, 4), { color, rough: 0.45, worn: 0.05, sway: 0.09 }, m);
}

/**
 * A hadal sea cucumber (Elpidiidae), `l` long, walking on tube feet: a translucent-looking
 * pinkish-white body with feet along its sides and two tall papillae.
 */
export function seaPig(b: SurfaceBin, m: THREE.Matrix4, l: number, rnd: () => number): void {
  const g = new THREE.SphereGeometry(1, 20, 12);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const y = p.getY(i);
    p.setXYZ(
      i,
      p.getX(i) * l * 0.21 * (1 + 0.08 * Math.sin(z * 9)),
      l * 0.26 + y * l * 0.18 * (y < 0 ? 0.75 : 1) * (1 + 0.06 * Math.sin(z * 9 + 1)),
      z * l * 0.5,
    );
  }
  g.computeVertexNormals();
  const skin: Surface = { color: 0xd8b6ac, rough: 0.28, relief: 0.004, freq: 22 / l, worn: 0.12 };
  const gut = new THREE.Color(0x8a5648);
  b.add(g, skin, m, (_x, _y, _z, c) => c.lerp(gut, 0.18 * rnd()));
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  for (let i = 0; i < 6; i++)
    for (const s of [-1, 1]) {
      const z = (-0.38 + i * 0.15) * l;
      segs.push([
        v3(s * 0.13 * l, 0.17 * l, z),
        v3(s * 0.21 * l, 0.07 * l, z),
        0.032 * l,
        0.026 * l,
      ]);
      segs.push([
        v3(s * 0.21 * l, 0.07 * l, z),
        v3(s * 0.23 * l, -0.01 * l, z - 0.02 * l),
        0.026 * l,
        0.034 * l,
      ]);
    }
  for (const [z, h] of [
    [-0.3, 0.5],
    [0.02, 0.42],
  ] as const)
    for (const s of [-1, 1]) {
      const a = v3(s * 0.06 * l, 0.42 * l, z * l);
      const c = a.clone().add(v3(s * 0.05 * l, h * l * 0.5, 0.05 * l));
      segs.push(
        [a, c, 0.024 * l, 0.016 * l],
        [c, c.clone().add(v3(s * 0.06 * l, h * l * 0.4, 0.09 * l)), 0.016 * l, 0.005 * l],
      );
    }
  // Feeding tentacles, bent to the mud.
  for (let i = 0; i < 8; i++) {
    const a = (i / 7 - 0.5) * 2.4;
    segs.push([
      v3(Math.sin(a) * 0.1 * l, 0.2 * l, -0.44 * l),
      v3(Math.sin(a) * 0.17 * l, 0, -0.5 * l - Math.cos(a) * 0.07 * l),
      0.02 * l,
      0.028 * l,
    ]);
  }
  b.add(limbs(segs, 5), { ...skin, sway: 0.01 }, m);
}

/** A tubeworm bush: `n` pale tubes with red plumes, leaning every way, `h` tall. */
export function tubeworms(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  n: number,
  rnd: () => number,
  spread = 0.5,
): void {
  for (let i = 0; i < n; i++) {
    const a = rnd() * PI * 2;
    const r = spread * Math.sqrt(rnd());
    const l = h * (0.55 + rnd() * 0.45);
    const p0 = v3(Math.cos(a) * r, -0.04, Math.sin(a) * r);
    const lean = 0.35 + rnd() * 0.5;
    const p1 = v3(
      Math.cos(a) * (r + l * 0.12) + (rnd() - 0.5) * 0.15 * h,
      l * 0.55,
      Math.sin(a) * (r + l * 0.12) + (rnd() - 0.5) * 0.15 * h,
    );
    const p2 = v3(Math.cos(a) * (r + l * lean * 0.45), l, Math.sin(a) * (r + l * lean * 0.45));
    b.add(
      tube([p0, p1, p2], h * 0.017, 7, 5),
      { color: 0xcfc4ae, rough: 0.7, relief: 0.004, freq: 40, worn: 0.4 },
      m,
    );
    const d = p2.clone().sub(p1).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, d);
    b.add(
      lathe(
        [
          [0.4, 0],
          [1, 0.8],
          [0.9, 2.2],
          [0.35, 3],
          [0, 3.1],
        ],
        6,
      ).applyMatrix4(new THREE.Matrix4().compose(p2, q, v3(h * 0.026, h * 0.026, h * 0.026))),
      { color: 0xb01c1a, rough: 0.35, relief: 0.004, freq: 60, sway: 0.012 },
      m,
    );
  }
}

/** A squat lobster, 6 cm body, claws out front. Sits on its foot at y = 0, facing -Z. */
export function squatLobster(b: SurfaceBin, m: THREE.Matrix4, k: number, color = 0xe9e2d6): void {
  const s: Surface = { color, rough: 0.4, relief: 0.004, freq: 60 / k, worn: 0.1 };
  b.add(
    new THREE.SphereGeometry(1, 12, 8)
      .scale(0.32 * k, 0.17 * k, 0.45 * k)
      .translate(0, 0.25 * k, 0),
    s,
    m,
  );
  b.add(
    new THREE.SphereGeometry(1, 10, 6)
      .scale(0.26 * k, 0.1 * k, 0.2 * k)
      .translate(0, 0.18 * k, 0.45 * k),
    s,
    m,
  );
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  for (const x of [-1, 1]) {
    const e = v3(x * 0.55 * k, 0.35 * k, -0.55 * k);
    const w = v3(x * 0.42 * k, 0.25 * k, -1.25 * k);
    segs.push(
      [v3(x * 0.22 * k, 0.25 * k, -0.3 * k), e, 0.06 * k, 0.07 * k],
      [e, w, 0.075 * k, 0.09 * k],
    );
    segs.push(
      [w, v3(x * 0.36 * k, 0.24 * k, -1.6 * k), 0.08 * k, 0.015 * k],
      [w, v3(x * 0.5 * k, 0.24 * k, -1.58 * k), 0.06 * k, 0.012 * k],
    );
    for (let i = 0; i < 3; i++) {
      const z = (-0.1 + i * 0.2) * k;
      const kn = v3(x * 0.68 * k, 0.45 * k, z + 0.06 * k * i);
      segs.push(
        [v3(x * 0.27 * k, 0.24 * k, z), kn, 0.04 * k, 0.035 * k],
        [kn, v3(x * 1.0 * k, 0, z + 0.1 * k * i), 0.035 * k, 0.012 * k],
      );
    }
  }
  b.add(limbs(segs, 5), s, m);
}

/** A curved amphipod, body length 1, for instancing (Hirondellea; Alicella when large). */
export function amphipodGeometry(): THREE.BufferGeometry {
  const b = new SurfaceBin();
  const s: Surface = { color: 0xe9cdb8, rough: 0.3, relief: 0, worn: 0.05 };
  const g = new THREE.CapsuleGeometry(0.5, 1, 5, 9).rotateX(PI / 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const t = THREE.MathUtils.clamp(z / 2 + 0.5, 0, 1);
    // Segments ripple the arched back; the tail curls under.
    const w = 0.24 * Math.sin(PI * Math.min(1, 0.18 + t * 0.85)) + 0.03;
    const seg = 1 + 0.07 * Math.sin(t * 40);
    p.setXYZ(
      i,
      p.getX(i) * w * 1.1 * seg,
      p.getY(i) * w * 2 * seg + 0.24 * Math.sin(PI * t) - 0.24 * t * t,
      (t - 0.5) * 0.86,
    );
  }
  g.computeVertexNormals();
  b.add(g, s);
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  for (let i = 0; i < 6; i++)
    for (const x of [-1, 1]) {
      const z = -0.24 + i * 0.1;
      const y = 0.02 + 0.12 * Math.sin((i / 5) * PI);
      segs.push([v3(x * 0.07, y, z), v3(x * 0.17, y - 0.2, z + 0.04 * i - 0.05), 0.022, 0.008]);
    }
  for (const x of [-1, 1]) {
    segs.push([v3(x * 0.04, 0.14, -0.4), v3(x * 0.14, 0.26, -0.72), 0.014, 0.004]);
    segs.push([v3(x * 0.04, 0.1, -0.41), v3(x * 0.1, 0.02, -0.66), 0.012, 0.004]);
  }
  b.add(limbs(segs, 3), s);
  return b.geometry()!;
}

export { fbm3, roughen, trs, mod };

/** A giant barrel sponge: a ribbed vase, open and dark inside, `h` tall. */
export function barrelSponge(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  color: number,
  rnd: () => number,
): void {
  const g = lathe(
    [
      [0.24 * h, -0.05 * h],
      [0.33 * h, 0.12 * h],
      [0.45 * h, 0.45 * h],
      [0.46 * h, 0.75 * h],
      [0.37 * h, 1 * h],
      [0.3 * h, 0.98 * h],
      [0.27 * h, 0.7 * h],
      [0.1 * h, 0.35 * h],
      [0, 0.32 * h],
    ],
    36,
  );
  const p = g.getAttribute('position');
  const ph = rnd() * 9;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const y = p.getY(i) / h;
    const rib = 0.1 * Math.abs(Math.sin(a * 6 + ph + 0.5 * Math.sin(y * 5))) - 0.05;
    const f = 1 + rib + 0.08 * Math.sin(a * 2 + ph);
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * (1 + 0.04 * Math.sin(a * 3 + ph)), p.getZ(i) * f);
  }
  g.computeVertexNormals();
  const dark = new THREE.Color(0x1a0e0a);
  const inner = 5 / 8;
  const uv = g.getAttribute('position').count / 37;
  b.add(
    g,
    { color, rough: 0.95, relief: 0.035, freq: 15 / h, worn: 0.45 },
    m,
    (_x, _y, _z, c, i) => {
      if ((i % uv) / (uv - 1) > inner) c.lerp(dark, 0.8);
    },
  );
}

/** A cluster of tube sponges, open-mouthed. */
export function tubeSponges(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  color: number,
  rnd: () => number,
): void {
  const n = 4 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const l = h * (0.55 + rnd() * 0.45);
    const r = l * (0.1 + rnd() * 0.04);
    const a = i * 2.4 + rnd();
    const g = lathe(
      [
        [r * 0.7, 0],
        [r * 0.85, l * 0.3],
        [r * 1.1, l * 0.8],
        [r, l],
        [r * 0.62, l * 0.98],
        [r * 0.5, l * 0.6],
        [0, l * 0.55],
      ],
      11,
    );
    b.add(
      g,
      { color, rough: 0.8, relief: 0.008, freq: 30, worn: 0.25 },
      m
        .clone()
        .multiply(
          trs(
            Math.cos(a) * r * 1.3,
            -0.03,
            Math.sin(a) * r * 1.3,
            Math.sin(a) * 0.32,
            0,
            -Math.cos(a) * 0.32,
          ),
        ),
    );
  }
}

/** A wire coral: one long whip curling into the current. */
export function whipCoral(
  b: SurfaceBin,
  m: THREE.Matrix4,
  l: number,
  color: number,
  rnd: () => number,
): void {
  const pts: THREE.Vector3[] = [];
  const a = rnd() * PI * 2;
  const turns = 0.8 + rnd() * 2.2;
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    const r = 0.16 * l * t;
    pts.push(
      v3(Math.cos(a + t * turns * 3) * r, l * t * (1 - 0.15 * t), Math.sin(a + t * turns * 3) * r),
    );
  }
  b.add(tube(pts, 0.007 + l * 0.004, 16, 4), { color, rough: 0.7, relief: 0, sway: 0.03 }, m);
}

/** A sea lily on its stalk, crown bent down-current like a parasol. */
export function stalkedCrinoid(
  b: SurfaceBin,
  m: THREE.Matrix4,
  h: number,
  color: number,
  rnd: () => number,
): void {
  const top = v3(h * 0.12, h * 0.8, 0);
  b.add(
    tube([v3(0, -0.03, 0), v3(-h * 0.03, h * 0.4, 0), top], h * 0.011, 9, 5),
    { color, rough: 0.7 },
    m,
  );
  crinoid(
    b,
    m.clone().multiply(trs(top.x, top.y, top.z, 0, rnd() * 6, -0.7)),
    h * 0.36,
    rnd,
    color,
  );
}

/** A basket star, arms spread and branching to curls. */
export function basketStar(
  b: SurfaceBin,
  m: THREE.Matrix4,
  r: number,
  color: number,
  rnd: () => number,
): void {
  const segs: [THREE.Vector3, THREE.Vector3, number, number][] = [];
  const grow = (p: THREE.Vector3, a: number, e: number, len: number, th: number, lv: number) => {
    const q = p
      .clone()
      .add(v3(Math.cos(a) * Math.cos(e) * len, Math.sin(e) * len, Math.sin(a) * Math.cos(e) * len));
    segs.push([p, q, th, th * 0.72]);
    if (lv >= 5) return;
    grow(q, a + 0.35 + rnd() * 0.3, e + (rnd() - 0.35) * 0.5, len * 0.72, th * 0.68, lv + 1);
    grow(q, a - 0.35 - rnd() * 0.3, e + (rnd() - 0.35) * 0.5, len * 0.72, th * 0.68, lv + 1);
  };
  for (let i = 0; i < 5; i++)
    grow(v3(0, r * 0.12, 0), (i / 5) * PI * 2 + rnd() * 0.2, 0.5, r * 0.32, r * 0.06, 0);
  b.add(limbs(segs, 3), { color, rough: 0.75, relief: 0, worn: 0.1, sway: 0.03 }, m);
  b.add(
    new THREE.SphereGeometry(r * 0.14, 10, 6).translate(0, r * 0.12, 0),
    { color, rough: 0.8 },
    m,
  );
}
