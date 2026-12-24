/** Things people left on the deep floor on purpose, and a few they did not. */

import * as THREE from 'three';
import { boxCH } from '../geo/shared.js';
import {
  S,
  SurfaceBin,
  beam,
  fbm3,
  lathe,
  mod,
  roughen,
  slab,
  trs,
  tube,
  v3,
  type FindContext,
  type Surface,
} from './kit.js';
import { amphipodGeometry, anemone, squatLobster } from './life.js';
import { crowd, swarm, type Swimmer } from './surface.js';

const PI2 = Math.PI * 2;
type V = THREE.Vector3;

const bar = (b: SurfaceBin, m: THREE.Matrix4, a: V, c: V, r: number, s: Surface): void => {
  b.add(beam(a, c, r, r, 8), s, m);
};

/** A capped pressure housing along local y. */
function housing(b: SurfaceBin, m: THREE.Matrix4, r: number, l: number, s: Surface): void {
  b.add(
    lathe(
      [
        [0, -l / 2 - r * 0.12],
        [r * 0.95, -l / 2 - r * 0.12],
        [r * 1.12, -l / 2],
        [r * 1.12, -l / 2 + r * 0.28],
        [r, -l / 2 + r * 0.34],
        [r, l / 2 - r * 0.34],
        [r * 1.12, l / 2 - r * 0.28],
        [r * 1.12, l / 2],
        [r * 0.95, l / 2 + r * 0.12],
        [0, l / 2 + r * 0.12],
      ],
      22,
    ),
    s,
    m,
  );
}

/** A glass float in its ribbed plastic "hard hat". */
function hardHat(b: SurfaceBin, m: THREE.Matrix4, r: number, s: Surface = S.paintYellow): void {
  const g = new THREE.SphereGeometry(r, 28, 18);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const y = p.getY(i) / r;
    const f = 1 + 0.045 * Math.max(0, Math.cos(a * 8)) ** 4 * (1 - y * y);
    p.setXYZ(i, p.getX(i) * f, p.getY(i), p.getZ(i) * f);
  }
  g.computeVertexNormals();
  b.add(g, s, m);
  b.add(
    lathe(
      [
        [r * 0.98, -r * 0.05],
        [r * 1.2, -r * 0.05],
        [r * 1.2, r * 0.05],
        [r * 0.98, r * 0.05],
      ],
      28,
    ),
    s,
    m,
  );
}

/** A cable lying where it fell. */
function cable(
  c: FindContext,
  pts: readonly (readonly [number, number])[],
  r: number,
  s: Surface,
): void {
  c.big.add(
    tube(
      pts.map(([x, z]) => v3(x, c.ground(x, z) + r * 0.6, z)),
      r,
      pts.length * 12,
      7,
    ),
    s,
  );
}

/** Amphipods: a cloud of them round a scent, and a crust of them on it. */
function amphipodCloud(
  c: FindContext,
  at: V,
  reach: number,
  n: number,
  size: number,
  name = 'amphipods',
): void {
  const { rnd } = c;
  const list: Swimmer[] = [];
  for (let i = 0; i < Math.round(n * c.detail); i++) {
    const a = rnd() * PI2;
    const q = rnd() ** 0.7;
    const k = size * (0.7 + rnd() * 0.7);
    const p = at
      .clone()
      .add(
        v3(
          Math.cos(a) * reach * q * 0.5,
          (rnd() - 0.35) * reach * 0.7,
          Math.sin(a) * reach * q * 0.5,
        ),
      );
    p.y = Math.max(p.y, c.ground(p.x, p.z) + size * 0.5);
    list.push({
      at: new THREE.Matrix4().compose(
        p,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() - 0.5, 0, rnd() - 0.5)),
        v3(k, k, k),
      ),
      orbit: [
        (0.1 + rnd() * reach * 0.6) / k,
        (0.7 + rnd()) * (rnd() < 0.5 ? -1 : 1),
        rnd() * PI2,
        (0.05 + rnd() * 0.16) / k,
      ],
    });
  }
  const m = swarm(name, amphipodGeometry(), list);
  if (m) {
    m.userData.noShadow = true;
    c.extra.push(m);
  }
}

// ------------------------------------------------------------ Monterey Canyon

/** An instrument tripod, felled by a sediment flow and half buried where the flow dropped it. */
function felledTripod(c: FindContext): void {
  const { ground, rnd, seed } = c;
  const g = ground(0, 0);
  const b = new SurfaceBin();
  const id = new THREE.Matrix4();
  const steel = mod(S.titanium, { color: 0x9aa0a2, worn: 0.45 });
  const feet = [0, 1, 2].map((i) => {
    const a = (i / 3) * PI2 + 0.3;
    return v3(Math.cos(a) * 1.55, 0, Math.sin(a) * 1.55);
  });
  const heads = feet.map((f) => v3(f.x * 0.36, 2.5, f.z * 0.36));
  feet.forEach((f, i) => {
    const n = (i + 1) % 3;
    bar(b, id, f, heads[i]!, 0.048, steel);
    bar(b, id, heads[i]!, heads[n]!, 0.04, steel);
    const mid = (k: number, q: number) => feet[k]!.clone().lerp(heads[k]!, q);
    bar(b, id, mid(i, 0.32), mid(n, 0.32), 0.036, steel);
    bar(b, id, mid(i, 0.68), mid(n, 0.68), 0.032, steel);
    // Lead feet.
    b.add(
      new THREE.CylinderGeometry(0.24, 0.3, 0.2, 18),
      mod(S.iron, { worn: 0.8 }),
      trs(f.x, 0.05, f.z),
    );
  });
  housing(b, trs(0.05, 1.02, 0.28, 0, 0.4, Math.PI / 2), 0.13, 1.1, S.titanium);
  housing(b, trs(-0.1, 1.02, -0.3, 0, 0.2, Math.PI / 2), 0.13, 1, S.paintWhite);
  housing(b, trs(0, 1.85, 0), 0.17, 0.5, S.paintWhite);
  // A current profiler looking down: four angled faces.
  b.add(new THREE.CylinderGeometry(0.2, 0.16, 0.14, 20), S.rubber, trs(0, 1.52, 0));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI2;
    b.add(
      new THREE.CylinderGeometry(0.06, 0.06, 0.05, 14),
      S.paintOrange,
      trs(Math.cos(a) * 0.1, 1.44, Math.sin(a) * 0.1, Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4),
    );
  }
  for (const [x, z] of [
    [0.3, 0.12],
    [-0.28, 0.14],
    [0, -0.32],
  ] as const)
    hardHat(b, trs(x, 2.78, z), 0.23, S.paintOrange);
  // It lies on one side, head down-canyon, a leg in the air.
  const lay = trs(-0.9, g + 0.62, 0.2, 0.1, 0.5, -1.32);
  c.big.addBin(b, lay);
  c.solids.push(boxCH(0.3, g + 0.8, 0, 1.6, 0.8, 1.2));
  cable(
    c,
    [
      [0.9, 0.9],
      [1.7, 1.6],
      [1.5, 2.6],
      [2.6, 3],
      [3.8, 2.4],
    ],
    0.028,
    S.rubber,
  );
  for (let i = 0; i < Math.round(26 * c.detail); i++) {
    const a = rnd() * PI2;
    const q = 1.4 + rnd() * 3.4;
    const s = 0.05 + rnd() ** 2 * 0.24;
    const x = Math.cos(a) * q;
    const z = Math.sin(a) * q;
    c.fine.add(
      roughen(new THREE.IcosahedronGeometry(s, 2), s * 0.35, 1 / s, seed + i),
      S.basalt,
      trs(x, ground(x, z) + s * 0.3, z),
    );
  }
}

/** MBARI's "smart boulder": a motion recorder in a ball, dug in so that the next flow will carry it. */
function smartBoulder(c: FindContext): void {
  const { ground, rnd, seed } = c;
  const ball = (x: number, z: number, r: number, lift: number, yaw: number, s: Surface): void => {
    const m = trs(x, ground(x, z) + r * lift, z, 0.35, yaw, -0.3);
    const g = new THREE.SphereGeometry(r, 48, 32);
    const p = g.getAttribute('position');
    // Two halves bolted at a flange.
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / r;
      const f = Math.abs(y) < 0.05 ? 1.07 : 1;
      p.setXYZ(i, p.getX(i) * f, p.getY(i), p.getZ(i) * f);
    }
    g.computeVertexNormals();
    c.big.add(g, s, m);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * PI2;
      for (const y of [-1, 1])
        c.big.add(
          new THREE.CylinderGeometry(r * 0.035, r * 0.035, r * 0.05, 6),
          S.titanium,
          m.clone().multiply(trs(Math.cos(a) * r * 1.03, y * r * 0.075, Math.sin(a) * r * 1.03)),
        );
    }
    // Acoustic pinger port and a lifting bail on top.
    c.big.add(
      new THREE.CylinderGeometry(r * 0.13, r * 0.15, r * 0.2, 18),
      S.rubber,
      m.clone().multiply(trs(0, r * 1.02, 0)),
    );
    c.big.add(
      tube(
        [
          v3(-r * 0.4, r * 0.9, 0),
          v3(-r * 0.3, r * 1.28, 0),
          v3(r * 0.3, r * 1.28, 0),
          v3(r * 0.4, r * 0.9, 0),
        ],
        r * 0.035,
        20,
        7,
      ),
      S.titanium,
      m,
    );
  };
  ball(0, 0, 0.42, 0.42, 0.5, mod(S.paintOrange, { worn: 0.5 }));
  c.jobs.push(
    (function* () {
      const n = Math.round(90 * c.detail);
      for (let i = 0; i < n; i++) {
        if (i > 0 && i % 6 === 0) yield;
        const a = rnd() * PI2;
        const q = 0.55 + rnd() ** 0.8 * 3.4;
        const s = 0.03 + rnd() ** 2.4 * 0.3;
        const x = Math.cos(a) * q * 1.3;
        const z = Math.sin(a) * q;
        c.fine.add(
          roughen(new THREE.IcosahedronGeometry(s, 2), s * 0.3, 0.8 / s, seed + i),
          rnd() < 0.3 ? mod(S.ash, { relief: 0.01 }) : mod(S.basalt, { relief: 0.01, freq: 12 }),
          trs(x, ground(x, z) + s * 0.25, z, 0, rnd() * PI2, 0, 1.2, 0.75, 1),
        );
      }
    })(),
  );
}

/** The MARS node: titanium housings under a low sloping frame that trawl gear rides over. */
function marsNode(c: FindContext): void {
  const { ground, rnd } = c;
  const g = Math.max(ground(1.6, 1.6), ground(-1.6, -1.6), ground(0, 0));
  const b = c.big;
  const at = trs(0, g, 0);
  const paint = mod(S.paintOrange, { color: 0xc9791c, worn: 0.45 });
  const [X, Z, x1, z1, h] = [2.3, 1.85, 1.25, 0.9, 1.2];
  const low = [v3(-X, 0.06, -Z), v3(X, 0.06, -Z), v3(X, 0.06, Z), v3(-X, 0.06, Z)];
  const top = [v3(-x1, h, -z1), v3(x1, h, -z1), v3(x1, h, z1), v3(-x1, h, z1)];
  for (let i = 0; i < 4; i++) {
    const n = (i + 1) % 4;
    bar(b, at, low[i]!, low[n]!, 0.085, paint);
    bar(b, at, top[i]!, top[n]!, 0.07, paint);
    bar(b, at, low[i]!, top[i]!, 0.08, paint);
    const bars = i % 2 ? 4 : 6;
    for (let k = 1; k < bars; k++)
      bar(
        b,
        at,
        low[i]!.clone().lerp(low[n]!, k / bars),
        top[i]!.clone().lerp(top[n]!, k / bars),
        0.036,
        paint,
      );
    const f = (q: number, t: number) =>
      low[i]!.clone().lerp(low[n]!, q).lerp(top[i]!.clone().lerp(top[n]!, q), t);
    bar(b, at, f(0, 0.5), f(1, 0.5), 0.04, paint);
    // Feet pads.
    b.add(
      new THREE.CylinderGeometry(0.3, 0.36, 0.1, 18),
      S.titanium,
      at.clone().multiply(trs(low[i]!.x, 0.03, low[i]!.z)),
    );
  }
  // Lids over the top, one swung open.
  for (const s of [-1, 1])
    b.add(
      slab(
        [
          [-x1 * 0.96, -z1 * 0.46],
          [x1 * 0.96, -z1 * 0.46],
          [x1 * 0.96, z1 * 0.46],
          [-x1 * 0.96, z1 * 0.46],
        ],
        0.035,
        0.012,
      ),
      mod(S.paintWhite, { worn: 0.5 }),
      at
        .clone()
        .multiply(
          s < 0
            ? trs(0, h + 0.05, -z1 * 0.5, Math.PI / 2, 0, 0)
            : trs(0, h + 0.4, z1 * 0.98, 0.25, 0, 0),
        ),
    );
  // Two big housings side by side, and the wet-mate panel facing the ROV.
  for (const [x, z, r, l] of [
    [-0.35, 0.05, 0.3, 1.9],
    [0.55, 0.08, 0.26, 1.7],
  ] as const)
    housing(b, at.clone().multiply(trs(x, 0.55, z, Math.PI / 2, 0, 0)), r, l * 0.8, S.titanium);
  for (let i = 0; i < 8; i++) {
    const x = -1.05 + i * 0.3;
    const m = at.clone().multiply(trs(x, 0.62, Z * 0.76, -0.62, 0, 0));
    b.add(
      new THREE.CylinderGeometry(0.07, 0.07, 0.22, 16).rotateX(Math.PI / 2),
      i % 3 ? S.titanium : S.paintYellow,
      m,
    );
    b.add(
      new THREE.TorusGeometry(0.1, 0.014, 6, 18),
      S.paintYellow,
      m.clone().multiply(trs(0, 0, 0.13)),
    );
    // A status lamp on each live port.
    if (i < 5)
      b.add(
        new THREE.SphereGeometry(0.018, 8, 6),
        { color: 0x35ff7a, rough: 0.3, glow: 1.1 },
        m.clone().multiply(trs(0, 0.13, 0.06)),
      );
  }
  // Extension cords run out to the experiments; the shore cable, thicker, comes in behind.
  cable(
    c,
    [
      [-0.75, 1.6],
      [-1.2, 2.6],
      [-2.8, 3.4],
      [-4.6, 3.1],
      [-6.5, 4],
    ],
    0.022,
    S.paintOrange,
  );
  cable(
    c,
    [
      [0.15, 1.6],
      [0.5, 2.8],
      [1.9, 3.9],
      [4.2, 3.7],
      [6.4, 4.8],
    ],
    0.022,
    S.paintYellow,
  );
  cable(
    c,
    [
      [1.8, -1.7],
      [3, -2.5],
      [5, -2.4],
      [8, -3.6],
    ],
    0.05,
    S.rubber,
  );
  // An experiment on its own little stand.
  const ex = trs(4.1, ground(4.1, 2.8), 2.8, 0, 0.5, 0);
  for (const [x, z] of [
    [-0.35, -0.3],
    [0.35, -0.3],
    [0, 0.4],
  ] as const)
    bar(b, ex, v3(x * 1.5, 0, z * 1.5), v3(x * 0.6, 1, z * 0.6), 0.024, S.titanium);
  housing(b, ex.clone().multiply(trs(0, 0.75, 0)), 0.13, 0.75, S.paintYellow);
  hardHat(b, ex.clone().multiply(trs(0, 1.25, 0)), 0.17);
  // Years on the bottom make it somebody's reef.
  for (let i = 0; i < 22; i++) {
    const e = Math.floor(rnd() * 4);
    const p = low[e]!.clone()
      .lerp(top[e]!, rnd())
      .lerp(low[(e + 1) % 4]!, rnd() < 0.5 ? 0 : rnd());
    anemone(
      c.fine,
      at.clone().multiply(trs(p.x, p.y + 0.06, p.z)),
      0.05 + rnd() * 0.07,
      rnd() < 0.5 ? 0xe9e2d6 : 0xc97a4a,
      rnd,
    );
  }
  squatLobster(c.fine, at.clone().multiply(trs(0.6, h + 0.1, -0.4, 0, 0.8, 0)), 0.1, 0xd07a4a);
  c.solids.push(boxCH(0, g + h / 2, 0, X, h / 2 + 0.1, Z));
}

// ------------------------------------------------------------ Challenger Deep

/** A free-falling lander at true size, its bait can boiling with amphipods. */
function baitLander(c: FindContext): void {
  const { ground, rnd } = c;
  const g = ground(0, 0);
  const b = c.big;
  const at = trs(0, g, 0);
  const alu = mod(S.titanium, { color: 0xa9aeb0, worn: 0.2 });
  // Two frames either side of a stack of glass spheres.
  for (const [x, z] of [
    [-0.45, -0.32],
    [0.45, -0.32],
    [0.45, 0.32],
    [-0.45, 0.32],
  ] as const) {
    bar(b, at, v3(x * 1.35, 0.04, z * 1.35), v3(x, 0.55, z), 0.026, alu);
    bar(b, at, v3(x, 0.55, z), v3(x * 0.85, 2.15, z * 0.85), 0.026, alu);
    b.add(
      new THREE.CylinderGeometry(0.11, 0.11, 0.025, 16),
      S.rubber,
      at.clone().multiply(trs(x * 1.35, 0.02, z * 1.35)),
    );
  }
  for (const [y, k] of [
    [0.55, 1],
    [1.1, 0.95],
    [1.65, 0.9],
    [2.15, 0.85],
  ] as const) {
    const p = [
      v3(-0.45 * k, y, -0.32 * k),
      v3(0.45 * k, y, -0.32 * k),
      v3(0.45 * k, y, 0.32 * k),
      v3(-0.45 * k, y, 0.32 * k),
    ];
    p.forEach((q, i) => bar(b, at, q, p[(i + 1) % 4]!, 0.02, alu));
  }
  for (const y of [0.83, 1.38, 1.9]) hardHat(b, at.clone().multiply(trs(0, y, 0)), 0.23);
  // Recovery flag, strobe and a drop weight on its release.
  bar(b, at, v3(0.3, 2.15, 0), v3(0.32, 3.1, 0), 0.012, alu);
  b.add(
    slab(
      [
        [0, 0],
        [0.42, 0.05],
        [0.42, 0.33],
        [0, 0.3],
      ],
      0.008,
    ),
    mod(S.paintOrange, { sway: 0.05 }),
    at.clone().multiply(trs(0.32, 2.78, 0)),
  );
  b.add(
    new THREE.SphereGeometry(0.05, 14, 10),
    { color: 0xffe9b0, rough: 0.2, glow: 0.9 },
    at.clone().multiply(trs(-0.3, 2.24, 0)),
  );
  b.add(
    new THREE.CylinderGeometry(0.17, 0.17, 0.16, 20),
    S.iron,
    at.clone().multiply(trs(0, 0.3, 0)),
  );
  // Camera and lamp on a boom, looking at the bait arm.
  bar(b, at, v3(0, 0.75, 0.32), v3(0, 1.15, 0.82), 0.022, alu);
  housing(b, at.clone().multiply(trs(0, 1.1, 0.86, 0.5, 0, 0)), 0.065, 0.3, S.titanium);
  b.add(
    new THREE.SphereGeometry(0.05, 14, 8),
    { color: 0xfff3da, rough: 0.2, glow: 1.4 },
    at.clone().multiply(trs(0.18, 1.02, 0.92)),
  );
  bar(b, at, v3(0, 0.55, 0.32), v3(0, 0.2, 1.5), 0.018, alu);
  bar(b, at, v3(-0.25, 0.2, 1.5), v3(0.25, 0.2, 1.5), 0.012, S.paintWhite);
  // The bait: a mackerel lashed to the bar, stripped as we watch.
  const fish = new THREE.SphereGeometry(1, 20, 12);
  const p = fish.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const k = (1 - x * x * 0.4) * (x > 0.75 ? 0.55 : 1);
    p.setXYZ(i, x * 0.23, p.getY(i) * 0.055 * k, p.getZ(i) * 0.035 * k);
  }
  fish.computeVertexNormals();
  const pale = new THREE.Color(0xd9dcd6);
  b.add(
    fish,
    { color: 0x3f5a62, rough: 0.25, metal: 0.3, relief: 0.003, freq: 40, worn: 0.2 },
    at.clone().multiply(trs(0, 0.155, 1.5)),
    (_x, y, _z, k) => {
      if (y < g + 0.15) k.copy(pale);
    },
  );
  const on: THREE.Matrix4[] = [];
  for (let i = 0; i < Math.round(150 * c.detail); i++) {
    const near = rnd() < 0.45;
    const a = rnd() * PI2;
    const q = near ? rnd() * 0.1 : 0.2 + rnd() ** 1.6 * 1.7;
    const x = near ? (rnd() - 0.5) * 0.5 : Math.cos(a) * q;
    const z = 1.5 + (near ? Math.sin(a) * 0.05 : Math.sin(a) * q);
    const y = near ? g + 0.17 + rnd() * 0.05 : ground(x, z) + 0.015;
    on.push(
      trs(
        x,
        y,
        z,
        near ? rnd() * 2 : 0,
        rnd() * PI2,
        near ? rnd() * 2 : (rnd() < 0.5 ? 1 : -1) * 1.3,
        0.05,
        0.05,
        0.05,
      ),
    );
  }
  const crust = crowd('bait-amphipods', amphipodGeometry(), on);
  if (crust) {
    crust.userData.noShadow = true;
    c.extra.push(crust);
  }
  amphipodCloud(c, v3(0, g + 0.35, 1.5), 1.3, 260, 0.055);
  c.solids.push(boxCH(0, g + 1.1, 0, 0.5, 1.1, 0.4));
}

/** What a sounding left behind: the iron sinkers that dropped off the rod when it touched bottom. */
function soundingSinkers(c: FindContext): void {
  const { ground, rnd, seed } = c;
  const iron = mod(S.rustDark, { relief: 0.012, freq: 16, worn: 0.75 });
  const sinker = (x: number, z: number, rx: number, ry: number, rz: number, lift: number): void => {
    const g = lathe(
      [
        [0.05, -0.13],
        [0.13, -0.135],
        [0.165, -0.1],
        [0.175, 0],
        [0.165, 0.1],
        [0.13, 0.135],
        [0.05, 0.13],
        [0.05, -0.13],
      ],
      30,
    );
    roughen(g, 0.012, 12, seed + Math.round(x * 100));
    c.big.add(g, iron, trs(x, ground(x, z) + lift, z, rx, ry, rz));
  };
  // Four from one cast: three still half threaded together, one rolled clear.
  sinker(0, 0, 0, 0, 1.5, 0.1);
  sinker(0.29, 0.03, 0, 0.12, 1.42, 0.1);
  sinker(-0.31, 0.02, 0.1, -0.14, 1.63, 0.09);
  sinker(0.74, 0.46, 0.15, 0.6, 0.18, 0.06);
  // The wire sling that held them, sprung open.
  c.big.add(
    tube(
      [
        v3(-0.52, 0.05, 0.16),
        v3(-0.2, 0.3, 0.2),
        v3(0.2, 0.34, 0.12),
        v3(0.56, 0.1, 0.1),
        v3(0.72, 0.02, -0.14),
        v3(0.5, 0.01, -0.34),
      ].map((p) => p.setY(p.y + ground(p.x, p.z))),
      0.007,
      50,
      6,
    ),
    mod(S.rustDark, { relief: 0.002 }),
  );
  // Hemp line, a fathom or two, settled in loops.
  const line: V[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const a = t * 15;
    const r = 0.26 + 0.2 * Math.sin(t * 7) + t * 0.18;
    const x = -0.75 + Math.cos(a) * r + t * 0.3;
    const z = 0.55 + Math.sin(a) * r * 0.7;
    line.push(v3(x, ground(x, z) + 0.014 + 0.012 * (i % 5 === 0 ? 1 : 0), z));
  }
  c.big.add(tube(line, 0.011, 260, 5), {
    color: 0x77664a,
    rough: 1,
    relief: 0.004,
    freq: 90,
    worn: 0.5,
  });
  for (const [x, z] of [
    [1.2, -0.3],
    [-1.1, -0.5],
  ] as const) {
    const m = crowd(
      `sinker-amphipods-${x}`,
      amphipodGeometry(),
      Array.from({ length: 9 }, () => {
        const px = x + (rnd() - 0.5) * 0.7;
        const pz = z + (rnd() - 0.5) * 0.7;
        return trs(px, ground(px, pz) + 0.014, pz, 0, rnd() * PI2, 1.3, 0.05, 0.05, 0.05);
      }),
    );
    if (m) c.extra.push(m);
  }
}

/** A sunken log, bored and splintered, with the amphipods whose enzymes can digest it. */
function woodFall(c: FindContext): void {
  const { ground, rnd, seed } = c;
  const log = (x: number, z: number, l: number, r: number, yaw: number, dip: number): void => {
    const g = new THREE.CylinderGeometry(r * 0.78, r, l, 30, 40);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [px, y, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
      const a = Math.atan2(pz, px);
      const q = Math.hypot(px, pz) / r;
      const grain = fbm3(Math.cos(a) * 7, y * 0.8, Math.sin(a) * 7, seed, 3) - 0.5;
      const rot = Math.max(
        0,
        fbm3(Math.cos(a) * 1.4 + 5, y * 0.9, Math.sin(a) * 1.4, seed ^ 3, 2) - 0.52,
      );
      const f = 1 + (grain * 0.5 - rot * 2.4) * Math.min(1, q * 1.2);
      // The ends are splintered along the grain.
      const e = Math.abs(y) > l * 0.47 ? (fbm3(px * 14, 1, pz * 14, seed, 2) - 0.5) * r * 1.6 : 0;
      p.setXYZ(i, px * f, y + e, pz * f);
    }
    g.computeVertexNormals();
    c.big.add(
      g,
      { color: 0x33261a, rough: 0.95, relief: 0.03, freq: 9, worn: 0.65 },
      trs(x, ground(x, z) + r * 0.62, z, 0, yaw, Math.PI / 2 + dip),
      (px, y, pz, k) => k.multiplyScalar(0.55 + 0.9 * fbm3(px * 5, y * 5, pz * 5, seed, 2)),
    );
    c.solids.push(boxCH(x, ground(x, z) + r * 0.6, z, l * 0.4, r, r * 1.6));
  };
  log(0, 0, 3.4, 0.27, 0.3, 0.05);
  log(1.5, 0.9, 1.1, 0.13, -0.7, -0.05);
  for (const [t, a, l] of [
    [-0.9, 0.7, 0.75],
    [0.35, -0.5, 0.5],
  ] as const) {
    const x = Math.cos(0.3) * t;
    const z = -Math.sin(0.3) * t;
    const y = ground(x, z) + 0.3;
    c.big.add(beam(v3(x, y, z), v3(x + a * 0.5, y + l, z + 0.2), 0.055, 0.02, 9), {
      color: 0x33261a,
      rough: 0.95,
      relief: 0.01,
      freq: 14,
      worn: 0.6,
    });
  }
  const on: THREE.Matrix4[] = [];
  for (let i = 0; i < Math.round(130 * c.detail); i++) {
    const t = (rnd() - 0.5) * 3.2;
    const a = rnd() * Math.PI;
    const x = Math.cos(0.3) * t + Math.sin(0.3) * Math.cos(a) * 0.26;
    const z = -Math.sin(0.3) * t + Math.cos(0.3) * Math.cos(a) * 0.26;
    on.push(
      trs(
        x,
        ground(x, z) + 0.17 + Math.sin(a) * 0.26,
        z,
        rnd() - 0.5,
        rnd() * PI2,
        Math.cos(a) * -1.2,
        0.05,
        0.05,
        0.05,
      ),
    );
  }
  const m = crowd('wood-amphipods', amphipodGeometry(), on);
  if (m) {
    m.userData.noShadow = true;
    c.extra.push(m);
  }
  amphipodCloud(c, v3(0, ground(0, 0) + 0.6, 0), 1.6, 110, 0.05, 'wood-swimmers');
}

/** A plastic bag, filmed at 10,898 m in this trench: half full of mud, slack, still whole. */
function plasticBag(c: FindContext): void {
  const { ground, rnd, seed } = c;
  const g = new THREE.SphereGeometry(1, 64, 44);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const crease = Math.abs(fbm3(x * 3 + 4, y * 2.4, z * 3, seed, 3) - 0.5) * 2;
    const slack = 1 + 0.3 * (crease - 0.3) * (y > -0.3 ? 1 : 0.4);
    const flat = y < 0 ? 0.35 : 1;
    p.setXYZ(
      i,
      x * 0.34 * slack,
      (y * 0.19 * flat + 0.04) * slack + 0.07 * Math.max(0, x) * (y > 0 ? 1 : 0),
      z * 0.25 * slack,
    );
  }
  g.computeVertexNormals();
  const at = trs(0, ground(0, 0), 0, 0, 0.4, 0);
  const film: Surface = { color: 0xe9ece8, rough: 0.22, relief: 0.008, freq: 22, worn: 0.35 };
  const print = new THREE.Color(0x2b62a8);
  c.big.add(g, film, at, (x, y, z, k) => {
    // Faded print across the side.
    if (y > ground(0, 0) + 0.08 && Math.abs(Math.sin(x * 21 + z * 4)) > 0.72 && Math.abs(z) > 0.05)
      k.lerp(print, 0.75);
  });
  // Two carrying handles, one floating up.
  for (const [s, lift] of [
    [-1, 0.26],
    [1, 0.05],
  ] as const) {
    const w = 11;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= w; i++) {
      const t = i / w;
      const a = t * Math.PI;
      const x = 0.3 + Math.sin(a) * 0.27;
      const y = 0.09 + Math.sin(a) * lift;
      const z = s * 0.12 + Math.cos(a) * 0.08;
      pos.push(x, y, z - 0.026, x + 0.012, y + 0.018 * Math.sin(t * 19), z + 0.026);
      if (i < w) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const h = new THREE.BufferGeometry();
    h.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    h.setIndex(idx);
    h.computeVertexNormals();
    c.big.add(h, mod(film, { sway: 0.05 }), at);
  }
  amphipodCloud(c, v3(0, ground(0, 0) + 0.2, 0), 0.7, 40, 0.045, 'bag-amphipods');
  void rnd;
}

export const INSTRUMENT_SETS = {
  'felled-tripod': felledTripod,
  'smart-boulder': smartBoulder,
  'mars-node': marsNode,
  'bait-lander': baitLander,
  'sounding-sinkers': soundingSinkers,
  'wood-fall': woodFall,
  'plastic-bag': plasticBag,
};
