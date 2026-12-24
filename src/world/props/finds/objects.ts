/** Individual found objects, real size, resting on y = 0 unless noted. */

import * as THREE from 'three';
import {
  S,
  SurfaceBin,
  beam,
  lathe,
  mod,
  roughen,
  slab,
  trs,
  tube,
  v3,
  type Surface,
} from './kit.js';

const PI = Math.PI;

/** A wine or champagne bottle, 31 cm, upright; `cork` closes it. */
export function bottle(b: SurfaceBin, s: Surface, m: THREE.Matrix4, segs = 14): void {
  b.add(
    lathe(
      [
        [0, 0.012],
        [0.03, 0.004],
        [0.041, 0],
        [0.044, 0.01],
        [0.044, 0.17],
        [0.04, 0.2],
        [0.022, 0.232],
        [0.0155, 0.26],
        [0.0145, 0.285],
        [0.0185, 0.288],
        [0.0185, 0.3],
        [0.0145, 0.303],
        [0.011, 0.303],
        [0.011, 0.27],
      ],
      segs,
    ),
    s,
    m,
  );
}

/** What is left of a bottle whose neck has gone: the base and body, with a jagged rim. */
export function brokenBottle(
  b: SurfaceBin,
  s: Surface,
  m: THREE.Matrix4,
  rnd: () => number,
  segs = 12,
): void {
  const h = 0.09 + rnd() * 0.08;
  const g = lathe(
    [
      [0, 0.02],
      [0.041, 0],
      [0.044, 0.01],
      [0.044, h],
      [0.041, h],
      [0.04, 0.02],
      [0, 0.024],
    ],
    segs,
  );
  const teeth = Array.from({ length: segs }, () => (rnd() - 0.35) * 0.07);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++)
    if (p.getY(i) > h - 1e-4) p.setY(i, h + teeth[Math.floor(i / 7) % segs]!);
  g.computeVertexNormals();
  b.add(g, s, m);
}

/** A shallow soup plate, `r` across; White Star china carries a coloured band. */
export function plate(
  b: SurfaceBin,
  r: number,
  m: THREE.Matrix4,
  band = true,
  segs = 28,
  /** Snapped across, this far from the middle (of the radius); the rest is gone. */
  snap = 1,
): void {
  const blue = new THREE.Color(S.chinaBlue.color);
  const p = lathe(
    [
      [0, 0.12 * r],
      [0.52 * r, 0.12 * r],
      [0.64 * r, 0.2 * r],
      [0.93 * r, 0.3 * r],
      [0.96 * r, 0.31 * r],
      [r, 0.33 * r],
      [0.98 * r, 0.3 * r],
      [0.66 * r, 0.14 * r],
      [0.56 * r, 0.05 * r],
      [0.5 * r, 0],
      [0.46 * r, 0.05 * r],
      [0, 0.05 * r],
    ],
    segs,
  );
  if (snap < 1) {
    const v = p.getAttribute('position');
    for (let i = 0; i < v.count; i++) {
      const z = v.getZ(i);
      const cut = r * (snap + 0.12 * Math.sin((z / r) * 7) + 0.07 * Math.sin((z / r) * 17));
      if (v.getX(i) > cut) v.setX(i, cut);
    }
  }
  const inv = m.clone().invert();
  const q = new THREE.Vector3();
  b.add(p, S.china, m, (x, y, z, c) => {
    if (!band) return;
    q.set(x, y, z).applyMatrix4(inv);
    const k = Math.hypot(q.x, q.z) / r;
    if (k > 0.92 && k < 0.97 && q.y > 0.28 * r) c.copy(blue);
  });
}

/** A teacup, 9 cm across, with its handle. */
export function cup(b: SurfaceBin, m: THREE.Matrix4): void {
  b.add(
    lathe(
      [
        [0, 0.008],
        [0.022, 0.006],
        [0.024, 0],
        [0.027, 0.006],
        [0.038, 0.03],
        [0.045, 0.062],
        [0.0425, 0.062],
        [0.035, 0.03],
        [0.02, 0.012],
        [0, 0.011],
      ],
      18,
    ),
    S.china,
    m,
  );
  b.add(
    tube(
      [v3(0.04, 0.052, 0), v3(0.064, 0.05, 0), v3(0.064, 0.026, 0), v3(0.036, 0.022, 0)],
      0.004,
      10,
      5,
    ),
    S.china,
    m,
  );
}

/**
 * A laced ankle boot, 30 cm heel to toe along -Z, empty: the shaft stands open. Lofted through
 * hand-placed sections, with a separate welted sole and heel.
 */
export function boot(b: SurfaceBin, s: Surface, side: -1 | 1, m: THREE.Matrix4, slump = 0): void {
  // Sections up the boot: centre z, y, half width, half length.
  const rows: [number, number, number, number][] = [
    [-0.02, 0.022, 0.04, 0.142],
    [-0.02, 0.04, 0.045, 0.145],
    [-0.015, 0.062, 0.043, 0.138],
    [0.002, 0.082, 0.039, 0.118],
    [0.03, 0.1, 0.036, 0.086],
    [0.05, 0.122, 0.036, 0.062],
    [0.056, 0.15, 0.038, 0.056],
    [0.055, 0.185, 0.043, 0.058],
    [0.052, 0.22, 0.048, 0.062],
    [0.052, 0.226, 0.043, 0.057],
    [0.055, 0.16, 0.034, 0.05],
    [0.05, 0.07, 0.03, 0.05],
  ];
  const n = 22;
  const pos: number[] = [];
  const idx: number[] = [];
  rows.forEach(([cz, y, hw, hl], i) => {
    for (let j = 0; j < n; j++) {
      const a = (j / n) * PI * 2;
      const c = Math.cos(a);
      const fwd = Math.sin(a);
      // Toe box: broader than the waist, its big toe side fuller.
      const waist = i < 4 ? 1 - 0.2 * Math.exp(-((fwd + 0.25) ** 2) * 9) : 1;
      const inner = i < 4 ? 0.007 * Math.max(0, fwd) * side : 0;
      const sag = slump * Math.max(0, y - 0.1);
      const wr = 0.0022 * Math.sin(y * 190 + c * 2.2 + fwd * 3) * (y > 0.06 && y < 0.2 ? 1 : 0);
      pos.push(
        c * (hw * waist + wr) + inner + sag * 0.9 * side,
        y - sag * 0.55,
        cz - Math.sign(fwd) * Math.pow(Math.abs(fwd), i < 4 ? 0.82 : 1) * (hl + wr),
      );
    }
    if (i)
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n;
        const p = (i - 1) * n;
        const q = i * n;
        idx.push(p + j, q + j, p + k, p + k, q + j, q + k);
      }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, s, m);
  // Sole and stacked heel.
  const outline: [number, number][] = [];
  for (let j = 0; j < 30; j++) {
    const a = (j / 30) * PI * 2;
    const f = Math.sin(a);
    const waist = 1 - 0.26 * Math.exp(-((f + 0.3) ** 2) * 10);
    outline.push([
      Math.cos(a) * 0.05 * waist + 0.007 * Math.max(0, f) * side,
      Math.sign(f) * Math.pow(Math.abs(f), 0.82) * 0.152 + 0.02,
    ]);
  }
  b.add(
    slab(outline, 0.012)
      .rotateX(-PI / 2)
      .translate(0, 0.022, 0),
    S.sole,
    m,
  );
  b.add(new THREE.CylinderGeometry(0.037, 0.035, 0.022, 14).translate(0, 0.01, 0.09), S.sole, m);
  // Eyelet facings, lace loops hanging loose, a pull tab at the back.
  for (const x of [-1, 1]) {
    b.add(
      tube(
        [v3(x * 0.012, 0.09, -0.062), v3(x * 0.014, 0.13, -0.012), v3(x * 0.017, 0.215, -0.008)],
        0.0035,
        12,
        5,
      ),
      mod(s, { color: 0x24160e }),
      m,
    );
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      b.add(
        new THREE.TorusGeometry(0.0035, 0.0014, 4, 8).translate(
          x * 0.017,
          0.1 + 0.105 * t,
          -0.052 + 0.04 * t,
        ),
        S.brass,
        m,
      );
    }
  }
  for (let i = 0; i < 4; i++) {
    const y = 0.1 + i * 0.022;
    const z = -0.056 + i * 0.012;
    b.add(
      tube(
        [v3(-0.016, y, z), v3(0, y + 0.012, z - 0.004), v3(0.016, y + 0.02, z + 0.005)],
        0.0018,
        6,
        4,
      ),
      S.sole,
      m,
    );
  }
}

/** A Gladstone-style leather bag, 45 cm, slumped open. */
export function bag(b: SurfaceBin, m: THREE.Matrix4): void {
  const g = new THREE.SphereGeometry(1, 22, 14);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const sq = (v: number, e: number) => Math.sign(v) * Math.pow(Math.abs(v), e);
    p.setXYZ(
      i,
      sq(x, 0.45) * 0.225 * (1 - 0.12 * Math.max(0, y)),
      Math.max(-0.12, sq(y, 0.6) * 0.14) + 0.12 - 0.03 * Math.cos(x * 2.4) * Math.max(0, y),
      sq(z, 0.55) * 0.11 * (1 - 0.72 * Math.max(0, y)),
    );
  }
  g.computeVertexNormals();
  b.add(roughen(g, 0.008, 14, 0xba6), S.leatherTan, m);
  for (const z of [-0.018, 0.018])
    b.add(new THREE.BoxGeometry(0.4, 0.014, 0.012).translate(0, 0.222, z), S.brass, m);
  b.add(
    tube(
      [v3(-0.09, 0.22, 0.02), v3(-0.07, 0.275, 0.05), v3(0.07, 0.27, 0.06), v3(0.09, 0.22, 0.02)],
      0.009,
      16,
      6,
    ),
    S.leather,
    m,
  );
  b.add(new THREE.BoxGeometry(0.035, 0.03, 0.03).translate(0, 0.216, 0.02), S.brass, m);
}

/** Cast-iron ends of a deck bench, its slats gone; scrolls and all. Lies on its back rail. */
export function benchFrame(b: SurfaceBin, m: THREE.Matrix4): void {
  for (const z of [-0.85, 0, 0.85]) {
    const t = (pts: [number, number][], r = 0.016) =>
      b.add(
        tube(
          pts.map(([x, y]) => v3(x, y, z)),
          r,
          26,
          6,
        ),
        S.iron,
        m,
      );
    t([
      [-0.3, 0],
      [-0.24, 0.2],
      [-0.27, 0.42],
      [-0.05, 0.44],
      [0.2, 0.41],
      [0.27, 0.6],
      [0.36, 0.88],
      [0.44, 0.92],
      [0.45, 0.86],
      [0.41, 0.85],
    ]);
    t([
      [0.32, 0],
      [0.24, 0.2],
      [0.2, 0.41],
    ]);
    t(
      [
        [-0.27, 0.42],
        [-0.3, 0.58],
        [-0.24, 0.66],
        [-0.05, 0.63],
        [0.12, 0.64],
        [0.28, 0.62],
      ],
      0.013,
    );
    t(
      [
        [-0.2, 0.42],
        [-0.12, 0.3],
        [0, 0.26],
        [0.06, 0.32],
        [0.01, 0.37],
        [-0.04, 0.33],
      ],
      0.01,
    );
    t(
      [
        [0.2, 0.41],
        [0.12, 0.28],
        [0, 0.22],
      ],
      0.01,
    );
  }
  b.add(beam(v3(-0.05, 0.43, -0.85), v3(-0.05, 0.43, 0.85), 0.011, 0.011, 6), S.iron, m);
  b.add(beam(v3(0.36, 0.88, -0.85), v3(0.36, 0.88, 0.85), 0.011, 0.011, 6), S.iron, m);
}

/** A roll-top bathtub, 1.7 m along X. */
export function bathtub(b: SurfaceBin, m: THREE.Matrix4): void {
  const n = 40;
  const rows: [number, number][] = [
    [0.0, 0.05],
    [0.5, 0.05],
    [0.78, 0.09],
    [0.9, 0.22],
    [0.96, 0.42],
    [1.0, 0.55],
    [1.07, 0.575],
    [1.09, 0.555],
    [1.05, 0.535],
    [1.0, 0.42],
    [0.94, 0.2],
    [0.8, 0.03],
    [0.5, 0],
    [0, 0],
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  rows.forEach(([k, y], i) => {
    for (let j = 0; j < n; j++) {
      const a = (j / n) * PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(
        Math.sign(c) * Math.pow(Math.abs(c), 0.62) * 0.8 * k,
        y + 0.1,
        Math.sign(s) * Math.pow(Math.abs(s), 0.8) * 0.36 * k,
      );
    }
    if (i)
      for (let j = 0; j < n; j++) {
        const q = (j + 1) % n;
        const p0 = (i - 1) * n;
        const p1 = i * n;
        idx.push(p0 + j, p1 + j, p0 + q, p0 + q, p1 + j, p1 + q);
      }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const rust = new THREE.Color(S.rustPale.color);
  b.add(g, S.enamel, m, (x, y, z, c) => {
    // Rust weeping from the drain end and the rolled rim.
    const w = Math.sin(x * 23 + z * 11) * Math.cos(y * 17 - z * 7);
    if (w > 0.35) c.lerp(rust, Math.min(1, (w - 0.35) * 1.5));
  });
  for (const x of [-0.5, 0.5])
    for (const z of [-0.2, 0.2])
      b.add(beam(v3(x, 0.16, z), v3(x * 1.12, 0, z * 1.25), 0.035, 0.028, 7), S.iron, m);
}

/** A sash of leaded glass or a porthole, ring `r`, facing +Z. */
export function porthole(b: SurfaceBin, r: number, m: THREE.Matrix4): void {
  b.add(new THREE.TorusGeometry(r, r * 0.14, 8, 24), S.verdigris, m);
  b.add(
    new THREE.CircleGeometry(r * 0.95, 20).translate(0, 0, -0.03),
    mod(S.glassGreen, { color: 0x050807 }),
    m,
  );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    b.add(
      new THREE.SphereGeometry(r * 0.07, 6, 4).translate(
        Math.cos(a) * r * 1.02,
        Math.sin(a) * r * 1.02,
        r * 0.12,
      ),
      S.bronze,
      m,
    );
  }
}

/** Studded chain between points: alternate links turned a quarter. */
export function chain(
  b: SurfaceBin,
  pts: THREE.Vector3[],
  link: number,
  s: Surface = S.rustDark,
): void {
  const curve = new THREE.CatmullRomCurve3(pts);
  const n = Math.max(2, Math.round(curve.getLength() / (link * 0.72)));
  const fwd = v3(1, 0, 0);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const q = new THREE.Quaternion().setFromUnitVectors(fwd, curve.getTangentAt(t));
    q.multiply(new THREE.Quaternion().setFromAxisAngle(fwd, (i % 2) * (PI / 2) + 0.3));
    const m = new THREE.Matrix4().compose(curve.getPointAt(t), q, v3(1, 1, 1));
    b.add(new THREE.TorusGeometry(link * 0.32, link * 0.1, 6, 10).scale(1.55, 1, 1), s, m);
  }
}

/** A stockless anchor lying flat, `h` metres shank, pointing -Z. */
export function anchor(b: SurfaceBin, h: number, m: THREE.Matrix4, s: Surface = S.rust): void {
  b.add(new THREE.BoxGeometry(h * 0.1, h * 0.1, h, 2, 2, 6).translate(0, h * 0.12, 0), s, m);
  b.add(
    new THREE.BoxGeometry(h * 0.66, h * 0.2, h * 0.24, 4, 2, 2).translate(0, h * 0.12, h * 0.5),
    s,
    m,
  );
  for (const x of [-1, 1]) {
    const f = new THREE.ConeGeometry(h * 0.14, h * 0.62, 4, 3).rotateX(-PI / 2).scale(1, 0.5, 1);
    b.add(f.rotateY(x * -0.12).translate(x * h * 0.27, h * 0.16, h * 0.22), s, m);
  }
  b.add(
    new THREE.TorusGeometry(h * 0.1, h * 0.03, 6, 12)
      .rotateX(PI / 2)
      .translate(0, h * 0.12, -h * 0.58),
    s,
    m,
  );
}

/** Loose stones: `n` lumps of a surface around (x, z). */
export function stones(
  b: SurfaceBin,
  s: Surface,
  n: number,
  spread: number,
  size: readonly [number, number],
  rnd: () => number,
  ground: (x: number, z: number) => number,
  at: readonly [number, number] = [0, 0],
): void {
  for (let i = 0; i < n; i++) {
    const a = rnd() * PI * 2;
    const r = spread * Math.pow(rnd(), 0.8);
    const x = at[0] + Math.cos(a) * r;
    const z = at[1] + Math.sin(a) * r;
    const k = size[0] + (size[1] - size[0]) * rnd() * rnd();
    const g = roughen(
      new THREE.IcosahedronGeometry(k, k > 0.3 ? 2 : 1),
      k * 0.28,
      1.4 / k,
      Math.floor(rnd() * 1e6),
    );
    b.add(
      g,
      s,
      trs(x, ground(x, z) + k * 0.15, z, rnd() * 6, rnd() * 6, 0, 1, 0.65 + rnd() * 0.3, 1),
    );
  }
}
