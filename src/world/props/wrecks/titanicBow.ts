/**
 * RMS Titanic, bow section (2010 WHOI / RMS Titanic Inc. mapping; 2022
 * Magellan / Atlantic Productions photogrammetry; Ballard 1987).
 *
 * 143 m long, upright, heading north, the prow dug ~18 m into the mud so the
 * anchors sit just above it. From the stem aft: the forecastle with its anchor
 * crane, capstans, chain runs, bollards and No. 1 hatch; the forward well deck
 * with its cranes and the open No. 2 hatch (its cover was blown off); the
 * foremast, fallen back across the well deck onto the port side of the bridge;
 * the flattened bridge with only the telemotor stand left where the wheelhouse
 * was; the officers' quarters with their roof pushed in; the No. 1 funnel
 * opening; the Grand Staircase well as a dark void (anchor `interior-entry`);
 * the open expansion joint; the gymnasium on the starboard side; No. 2 funnel
 * opening; and the torn aft end where the hull broke, decks sagging and plates
 * peeled outward. Portholes in rows, promenade windows on A deck, bent
 * railings, davits, and rusticles hanging from every edge.
 *
 * Proportions follow the ship's plans (beam 28.2 m, deck-to-deck ~2.7 m) with
 * the visible height set by the mud line. Local frame: s = distance from the
 * stem, z = s - L/2 (-Z forward), +X starboard, y = 0 at the mud line.
 */

import * as THREE from 'three';
import { sliced, type Steps } from '../../../util/slices.js';
import { assembleWreck, meshOf, type WreckBuilt, type WreckParts } from './assemble.js';
import type { WreckDetail } from './detail.js';
import {
  InstanceList,
  barGeometry,
  hangRusticle,
  makeInstanced,
  portholeGeometry,
  railing,
  makeRusticles,
  windowGeometry,
  facingMatrix,
} from './instances.js';
import {
  PartBin,
  beam,
  curl,
  deckStrip,
  jitter,
  loftCap,
  loftPoint,
  loftSides,
  makeStations,
  projectUVs,
  strut,
  trs,
  v3,
  type LoftSpec,
} from './kit.js';
import {
  WRECK_COLORS as C,
  openingMaterial,
  paintWreck,
  silhouetteMaterial,
  stainedSteel,
  steelMaterial,
  voidMaterial,
} from './materials.js';
import {
  bollards,
  capstan,
  cowlVent,
  deckHouse,
  edgePath,
  hullFrame,
  openingRow,
  rusticlesAlong,
  HEAVY_RUSTICLES,
  stocklessAnchor,
  welinDavit,
} from './ship.js';
import { mudDrift } from './mudDrift.js';
import { HullStains, plateRelief, platedSides, weepHull, type PlatingSpec } from './plating.js';
import { mulberry32, valueNoise3, type LocalHeightFn } from './shared.js';

/** Stations along the bow section (m from the stem). */
const TITANIC_BOW = {
  forecastleEnd: 39,
  wellEnd: 58,
  bridge: 60.5,
  officersEnd: 85,
  funnel1: 89,
  staircase: [93.5, 102] as const,
  expansionJoint: 104.2,
  gym: [106, 116.5] as const,
  funnel2: 114,
  tornStart: 124,
  forecastleY: 11,
  wellY: 8.3,
  boatDeckY: 13.7,
  pitchM: -1,
  rake: 0.32,
  rakeEnd: 30,
} as const;

/** The anchor recess, as stations and heights on the hull: centre s, y and half sizes. */
const WELL = { s: 9.6, y: 7, hs: 2, hy: 2.3, deep: 1.7 } as const;

/** Station of a point of the side plating: undoes the rake of the stem. */
function stationOf(z: number, y: number, L: number): number {
  const T = TITANIC_BOW;
  let s = z + L / 2;
  for (let k = 0; k < 4; k++)
    s = z + L / 2 + T.rake * Math.max(0, y) * Math.pow(Math.max(0, 1 - s / T.rakeEnd), 2);
  return s;
}

/** How near (0..1) a point of the side is to an anchor recess, where the plating is stiff. */
const byWell = (s: number, y: number): number =>
  Math.max(
    0,
    1 - Math.max(0, Math.abs(s - WELL.s) - WELL.hs - 2.2, Math.abs(y - WELL.y) - WELL.hy - 1.6) / 2,
  );

/**
 * One side's anchor in its recess: a doubling plate round the opening, walls going in, the hawse
 * pipe in the roof with the shank drawn up into it, and the flukes lying against the lip.
 */
function anchorWell(hull: PartBin, dark: PartBin, spec: LoftSpec, side: -1 | 1): void {
  const { s, y, hs, hy, deep } = WELL;
  const n0 = hullFrame(spec, s, y, side).n;
  const rim: [number, number][] = [];
  const N = 6;
  for (let i = 0; i < N; i++) rim.push([-1 + (2 * i) / N, -1]);
  for (let i = 0; i < N; i++) rim.push([1, -1 + (2 * i) / N]);
  for (let i = 0; i < N; i++) rim.push([1 - (2 * i) / N, 1]);
  for (let i = 0; i < N; i++) rim.push([-1, 1 - (2 * i) / N]);
  const at = (u: number, v: number, a: number, b: number, off: number): THREE.Vector3 => {
    const f = hullFrame(spec, s + u * (hs + a), y + v * (hy + b), side);
    return f.p.addScaledVector(f.n, off);
  };
  // Rings from the hull in to the back of the recess.
  const rings = [
    rim.map(([u, v]) => at(u, v, 1.3, 1.0, 0.02)),
    rim.map(([u, v]) => at(u, v, 1.24, 0.94, 0.12)),
    rim.map(([u, v]) => at(u, v, 0.32, 0.32, 0.13)),
    rim.map(([u, v]) => at(u, v, 0.26, 0.26, 0.32)),
    rim.map(([u, v]) => at(u, v, 0, 0, 0.32)),
    rim.map(([u, v]) => at(u * 0.96, v * 0.97, 0, 0, 0).addScaledVector(n0, -deep * 0.5)),
    rim.map(([u, v]) => at(u * 0.88, v * 0.94, 0, 0, 0).addScaledVector(n0, -deep)),
  ];
  const tri: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): void => {
    const q = side > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    for (const p of q) tri.push(p.x, p.y, p.z);
  };
  const M = rim.length;
  for (let r = 0; r + 1 < rings.length; r++)
    for (let i = 0; i < M; i++) {
      const j = (i + 1) % M;
      quad(rings[r]![j]!, rings[r]![i]!, rings[r + 1]![i]!, rings[r + 1]![j]!);
    }
  const back = rings[rings.length - 1]!;
  const mid = back.reduce((a, p) => a.add(p), v3(0, 0, 0)).divideScalar(M);
  for (let i = 0; i < M; i++) quad(back[(i + 1) % M]!, back[i]!, mid, mid);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
  g.computeVertexNormals();
  hull.add(g, C.blackPaint);

  // The anchor: Hall's stockless pattern, 7 t, housed with its shank up the pipe.
  const p = hullFrame(spec, s, y - hy * 0.62, side).p.addScaledVector(n0, -0.35);
  stocklessAnchor(hull, p, n0, 1.45, C.rustDark);
  const roof = hullFrame(spec, s, y + hy * 0.72, side).p.addScaledVector(n0, -0.45);
  const face = facingMatrix(roof, v3(n0.x * 0.5, -1.5, n0.z * 0.5).normalize(), 1, 1);
  hull.add(new THREE.TorusGeometry(0.62, 0.2, 8, 20).applyMatrix4(face), C.rustDark);
  dark.add(new THREE.CircleGeometry(0.6, 16).applyMatrix4(face), 0);
}

/** Build the Titanic bow; dims = [length, beam, height] from props.json. */
export function buildTitanicBow(
  dims: readonly [number, number, number],
  seed: number,
  detail: WreckDetail,
  ground?: LocalHeightFn,
): WreckBuilt {
  const T = TITANIC_BOW;
  const L = dims[0];
  const B = dims[1];
  const rnd = mulberry32(seed);
  const halfB = B / 2;
  const pitch = (s: number): number => (T.pitchM * s) / L;
  const sheer = (s: number): number => 1.9 * Math.pow(Math.max(0, 1 - s / 42), 2);
  const tornT = (s: number): number =>
    THREE.MathUtils.clamp((s - T.tornStart) / (L - T.tornStart), 0, 1);

  const top = (s: number): number => {
    if (s < T.forecastleEnd) return T.forecastleY + sheer(s) + pitch(s);
    if (s < T.wellEnd) return T.forecastleY + pitch(s);
    return T.boatDeckY + pitch(s);
  };
  const half = (s: number, y: number): number => {
    const yh = THREE.MathUtils.clamp(y / 11, 0, 1);
    const entry = 48 + 14 * (1 - yh); // fine below, full (flared) at deck level
    const u = THREE.MathUtils.clamp(s / entry, 0, 1);
    return halfB * (1 - Math.pow(1 - u, 2.3));
  };
  // The torn end: upper decks sag, plating splays, the break is ragged.
  const deform = (p: THREE.Vector3, s: number, y: number, side: -1 | 1): void => {
    // Raked stem: the prow leans forward with height, so the bow reads as a rising profile.
    if (s < T.rakeEnd) p.z -= T.rake * Math.max(0, y) * Math.pow(1 - s / T.rakeEnd, 2);
    const t = tornT(s);
    if (t <= 0) return;
    const n = valueNoise3(s * 0.12, y * 0.18, side * 3.3, seed);
    const n2 = valueNoise3(s * 0.3, y * 0.4, side * 1.7, seed ^ 0x2d);
    p.y -= Math.pow(t, 1.6) * Math.max(0, y - 3) * 0.3 * (0.5 + n);
    p.x *= 1 + 0.14 * Math.pow(t, 1.4) * THREE.MathUtils.clamp((y - 2) / 10, 0, 1) * (0.4 + n2);
    const jag =
      9 *
      THREE.MathUtils.smoothstep(t, 0.55, 1) *
      valueNoise3(y * 0.35, side * 2.1, 4.4, seed ^ 0x61);
    p.z -= jag;
    p.x += (n2 - 0.5) * 0.9 * t;
  };

  const d = detail.meshDensity;
  const spec: LoftSpec = {
    L,
    stations: makeStations(
      L,
      5 / d,
      1.4 / d,
      [
        [0, 22],
        [T.tornStart - 2, L],
      ],
      [T.forecastleEnd, T.wellEnd],
    ),
    yBottom: -2.5,
    levels: Math.max(6, Math.round(14 * d)),
    top,
    half,
    deform,
  };

  const hull = new PartBin();
  const dark = new PartBin();
  /** A costly fitting made once, in a step of its own, however often the builder starts again. */
  const apart = <T>(work: (to: PartBin, voids: PartBin) => T): T => {
    const made = sliced(
      function* () {
        const to = new PartBin();
        const voids = new PartBin();
        const value = work(to, voids);
        yield;
        return { solid: to.merge(), hollow: voids.merge(), value };
      },
      (m) => m,
    );
    if (made.solid) hull.addPainted(made.solid);
    if (made.hollow) dark.addPainted(made.hollow);
    return made.value;
  };
  const fit = C.blackPaint;
  const white = C.whitePaint;

  // ---- hull body: sides, torn-end cap, decks
  // Seven strakes from the mud to the forecastle's line, then the superstructure's two.
  const shell = (s: number): number => T.forecastleY + sheer(s) + pitch(s);
  const grid = 1 / d;
  const plating: PlatingSpec = {
    seams: (s) => Array.from({ length: 8 }, (_, k) => -2.5 + ((shell(s) + 2.5) * k) / 7),
    step: (s) => (s < T.wellEnd + 6 ? 0.5 : 0.95) * grid,
    rows: d > 0.8 ? 3 : d > 0.5 ? 2 : 1,
    // The section broke its back as the bow dug in: the sides are crumpled below the bridge.
    buckle: (s, y) =>
      0.04 +
      0.34 * Math.exp(-(((s - 60) / 9) ** 2)) * THREE.MathUtils.clamp(1.2 - y / 11, 0, 1) +
      0.25 * tornT(s),
    loose: (s, y) =>
      THREE.MathUtils.smoothstep(s, 0.5, 4) *
      THREE.MathUtils.smoothstep(top(s) - y, 0.1, 1.2) *
      (1 - byWell(s, y)),
    open: (s, y) => Math.abs(s - WELL.s) < WELL.hs + 0.45 && Math.abs(y - WELL.y) < WELL.hy + 0.45,
  };
  const upper: PlatingSpec = {
    ...plating,
    from: T.wellEnd + 0.02,
    to: L,
    seams: (s) => {
      const y = shell(s);
      return [y, (y + top(s)) / 2, top(s)];
    },
    rows: 1,
  };
  const sides = [platedSides(spec, plating, seed), platedSides(spec, upper, seed ^ 0x9)];
  for (const part of sides) hull.add(part.geometry, C.blackPaint);
  const deckY = (s: number): number => top(s) - 0.02;
  hull.add(deckStrip(spec, 0, T.forecastleEnd, deckY, 0, 3), C.blackPaint);
  hull.add(
    deckStrip(spec, T.forecastleEnd, T.wellEnd, (s) => T.wellY + pitch(s), 0.3, 3),
    C.blackPaint,
  );
  hull.add(
    deckStrip(spec, T.wellEnd, L - BREAK_M, deckY, 0, 6, (p, s) => {
      const t = tornT(s);
      if (t > 0)
        p.y -=
          Math.pow(t, 1.6) * (p.y - 3) * 0.3 * (0.5 + valueNoise3(s * 0.12, p.x * 0.1, 1.1, seed));
    }),
    white,
  );
  // Forecastle break and superstructure front: cross walls down to the well deck.
  crossWall(
    hull,
    spec,
    T.forecastleEnd,
    T.wellY + pitch(T.forecastleEnd),
    top(T.forecastleEnd - 0.1),
    fit,
  );
  crossWall(hull, spec, T.wellEnd, T.wellY + pitch(T.wellEnd), top(T.wellEnd + 0.1), white);

  // ---- forecastle fittings
  const fcY = (s: number): number => top(s);
  const zOf = (s: number): number => s - L / 2;
  const crane = v3(0, fcY(6.5), zOf(6.5));
  hull.add(beam(crane, v3(0, crane.y + 2.1, crane.z), 0.45, 0.35, 10), fit);
  hull.add(
    beam(v3(0, crane.y + 1.9, crane.z), v3(0.2, crane.y + 0.5, zOf(13.5)), 0.2, 0.14, 6),
    fit,
  );
  dark.add(new THREE.BoxGeometry(1.3, 0.1, 2.2).translate(0, fcY(3) + 0.03, zOf(3)), 0);
  for (const x of [-2.8, 2.8]) capstan(hull, x, fcY(12), zOf(12), 0.62, fit);
  capstan(hull, 0, fcY(17.5), zOf(17.5), 0.62, fit);
  for (const x of [-6.5, 6.5]) capstan(hull, x, fcY(31), zOf(31), 0.5, fit);
  // Anchor chains from the hawse pipes aft to the capstans and down the chain pipes.
  for (const side of [-1, 1] as const) {
    const hx = side * half(3.2, 10) * 0.8;
    dark.add(
      new THREE.CylinderGeometry(0.4, 0.4, 0.1, 10).translate(hx, fcY(3.2) + 0.02, zOf(3.2)),
      0,
    );
    const a = v3(hx, fcY(3.2) + 0.15, zOf(3.2));
    const b = v3(side * 2.8, fcY(12) + 0.2, zOf(12));
    const c = v3(side * 1.6, fcY(15.5) + 0.15, zOf(15.5));
    apart((to) =>
      cable(
        to,
        [
          a,
          a
            .clone()
            .lerp(b, 0.5)
            .setY(a.y - 0.05),
          b,
          c,
        ],
        0.52,
      ),
    );
    dark.add(new THREE.CylinderGeometry(0.35, 0.35, 0.1, 8).translate(c.x, c.y - 0.1, c.z), 0);
    for (const s of [8, 20, 33]) {
      const p = loftPoint(spec, s, fcY(s), side, new THREE.Vector3());
      bollards(hull, p.x - side * 1.3, fcY(s), p.z, 0, fit);
    }
    cowlVent(hull, side * 5, fcY(34), zOf(34), 0.45, 1.6, side * 0.6 + Math.PI, fit);
  }
  // The centre anchor in its well at the stem, under the crane that once swung it out.
  {
    const ay = fcY(3.4) + 0.16;
    const az = zOf(3.6);
    // It lies on its back, crown to the stem, flukes flat along the shank.
    stocklessAnchor(hull, v3(0, ay + 0.1, az - 1.6), v3(0, 1, 0), 1.35, fit, v3(0, 0, 1));
  }
  // The windlass bedplates and warping gear between the capstans.
  for (const x of [-2.8, 2.8]) {
    hull.add(new THREE.BoxGeometry(2.4, 0.25, 3.2).translate(x, fcY(12) + 0.12, zOf(12.6)), fit);
    hull.add(
      new THREE.CylinderGeometry(0.85, 1, 0.4, 20).translate(x, fcY(12) + 0.4, zOf(12)),
      C.rustDark,
    );
  }
  for (let i = 0; i < 6; i++) {
    const x = (i % 2 ? 1 : -1) * (1.6 + (i >> 1) * 1.9);
    cowlVent(hull, x, fcY(22 + i * 1.6), zOf(22 + i * 1.6), 0.28, 0.9, i * 1.3, fit);
  }
  // No. 1 hatch, cover still on.
  hull.add(new THREE.BoxGeometry(4.6, 0.8, 4.6).translate(0, fcY(27) + 0.4, zOf(27)), fit);
  hull.add(new THREE.BoxGeometry(4.2, 0.15, 4.2).translate(0, fcY(27) + 0.85, zOf(27)), fit);
  // Foremast stump and the fallen mast, lying aft across the well deck onto the bridge's port side.
  const mastBase = v3(0, fcY(37.6) + 0.9, zOf(37.6));
  hull.add(beam(v3(0, fcY(37.6), zOf(37.6)), mastBase, 0.55, 0.5, 10), fit);
  const mastTop = v3(-6.2, T.boatDeckY + pitch(66) + 1.4, zOf(66));
  hull.add(beam(mastBase, mastTop, 0.46, 0.24, 10), fit);
  // Its crosstree and a couple of stays still hanging off it.
  const along = mastTop.clone().sub(mastBase);
  const tree = mastBase.clone().addScaledVector(along, 0.78);
  hull.add(
    beam(
      tree.clone().add(v3(-2.2, 0.3, 0.4)),
      tree.clone().add(v3(2.2, -0.3, -0.4)),
      0.12,
      0.12,
      5,
    ),
    fit,
  );
  for (const [f, tx, ts] of [
    [0.55, -12.5, 44],
    [0.7, 11.5, 50],
    [0.9, -13, 57],
  ] as const) {
    const from = mastBase.clone().addScaledVector(along, f);
    const to = v3(tx, T.forecastleY + pitch(ts) + 0.2, zOf(ts));
    catenary(hull, from, to, 1.8, 0.05, fit);
  }

  // ---- well deck: No. 2 hatch open (cover blown off), four cargo cranes
  const wY = (s: number): number => T.wellY + pitch(s);
  hull.add(ringBox(4.8, 0.9, 5.4, 0.35).translate(0, wY(48) + 0.45, zOf(48)), fit);
  dark.add(new THREE.BoxGeometry(4.2, 0.2, 4.8).translate(0, wY(48) + 0.2, zOf(48)), 0);
  for (const [s, x, yaw] of [
    [41.5, -5, 2.4],
    [41.5, 5, -2.2],
    [55, -5, 0.9],
    [55, 5, -0.6],
  ] as const) {
    const y0 = wY(s);
    hull.add(new THREE.BoxGeometry(1.4, 2.4, 1.4).translate(x, y0 + 1.2, zOf(s)), fit);
    const root = v3(x, y0 + 2.6, zOf(s));
    const tip = root.clone().add(v3(Math.sin(yaw) * 6.5, 3.2, Math.cos(yaw) * 6.5));
    hull.add(strut(root, tip, 0.45, 0.35), fit);
    hull.add(new THREE.BoxGeometry(1.6, 1.0, 2.2).translate(x, y0 + 3, zOf(s)), fit);
  }

  // ---- boat deck: flattened bridge, telemotor, officers' quarters, funnels,
  // Grand Staircase, expansion joint, gymnasium
  const bY = (s: number): number => T.boatDeckY + pitch(s);
  // Bridge wings across the full width, with wreckage where the wheelhouse was.
  hull.add(
    new THREE.BoxGeometry(B * 0.98, 0.3, 2.2).translate(0, bY(T.bridge) + 0.15, zOf(T.bridge)),
    white,
  );
  for (let i = 0; i < 7; i++) {
    const x = (rnd() - 0.5) * 12;
    const w = 1 + rnd() * 3;
    const g = new THREE.BoxGeometry(w, 0.4 + rnd() * 0.8, 0.25, 3, 1, 1);
    g.rotateY((rnd() - 0.5) * 0.6);
    g.rotateZ((rnd() - 0.5) * 0.3);
    g.translate(x, bY(T.bridge + 1.5) + 0.35, zOf(T.bridge + 1 + rnd() * 2.5));
    hull.add(jitter(g, 0.12, 1.3, seed + i), white);
  }
  // The telemotor stand: all that is left of the wheelhouse.
  const tel = v3(0, bY(T.bridge + 1.6), zOf(T.bridge + 1.6));
  hull.add(
    new THREE.CylinderGeometry(0.2, 0.32, 1.05, 10).translate(tel.x, tel.y + 0.52, tel.z),
    C.brass,
  );
  hull.add(new THREE.BoxGeometry(0.55, 0.45, 0.45).translate(tel.x, tel.y + 1.25, tel.z), C.brass);
  hull.add(
    new THREE.CylinderGeometry(0.34, 0.34, 0.1, 12)
      .rotateX(Math.PI / 2)
      .translate(tel.x, tel.y + 1.25, tel.z - 0.28),
    C.brass,
  );
  // Officers' quarters, roof pushed in.
  deckHouse(
    hull,
    0,
    bY(63),
    zOf((63 + T.officersEnd) / 2),
    17,
    2.7,
    T.officersEnd - 63,
    white,
    0.9,
  );
  // Funnel openings: a torn casing stub around a dark hole.
  for (const s of [T.funnel1, T.funnel2]) {
    const y0 = bY(s);
    const casing = new THREE.CylinderGeometry(1, 1, 1.4, 20, 2, true);
    casing.scale(3.7, 1, 2.9);
    casing.translate(0, y0 + 0.7, zOf(s));
    hull.add(jitter(casing, v3(0.15, 0.45, 0.15), 0.9, seed ^ Math.round(s)), C.rustDark);
    dark.add(
      new THREE.CircleGeometry(1, 20)
        .rotateX(-Math.PI / 2)
        .scale(3.5, 1, 2.7)
        .translate(0, y0 + 0.08, zOf(s)),
      0,
    );
  }
  // Grand Staircase well: a black chasm framed by the remains of the dome's coaming.
  const [g0, g1] = T.staircase;
  const gs = (g0 + g1) / 2;
  const gW = 9;
  dark.add(new THREE.BoxGeometry(gW, 0.12, g1 - g0).translate(0, bY(gs) + 0.05, zOf(gs)), 0);
  hull.add(ringBox(gW + 0.8, 1.1, g1 - g0 + 0.8, 0.4).translate(0, bY(gs) + 0.55, zOf(gs)), white);
  for (let i = 0; i < 5; i++) {
    // Broken dome ribs sticking up from the coaming.
    const x = (i / 4 - 0.5) * gW * 0.9;
    const a = v3(x, bY(gs) + 1.1, zOf(g0 + 0.2));
    hull.add(beam(a, a.clone().add(v3(0, 1 + rnd() * 1.4, 1 + rnd() * 1.5)), 0.07, 0.05, 4), fit);
  }
  const entry = new THREE.Object3D();
  entry.name = 'interior-entry';
  entry.position.set(0, bY(gs), zOf(gs));
  entry.userData = { kind: 'interior-entry', wreck: 'titanic-bow', note: 'Grand Staircase well' };
  // Expansion joint: an open dark gap across the deck and down both sides.
  const ej = T.expansionJoint;
  dark.add(new THREE.BoxGeometry(B * 0.96, 0.1, 0.7).translate(0, bY(ej) + 0.03, zOf(ej)), 0);
  for (const side of [-1, 1] as const) {
    const { p, n } = hullFrame(spec, ej, 11.5, side);
    dark.add(new THREE.BoxGeometry(0.1, 5.5, 0.5).translate(p.x + n.x * 0.05, p.y, p.z), 0);
  }
  // Gymnasium, starboard side, walls pushed inward, big windows (added below).
  const [y0g, y1g] = T.gym;
  const gymG = new THREE.BoxGeometry(8.5, 3.1, y1g - y0g, 4, 2, 6);
  gymG.translate(8.2, bY(y0g) + 1.55, zOf((y0g + y1g) / 2));
  hull.add(jitter(gymG, v3(0.35, 0.2, 0.2), 0.35, seed ^ 0x6e), white);
  // Aft deck houses and vents short of the break.
  deckHouse(hull, -7, bY(106), zOf(111), 7, 2.6, 9, white, 0.5);
  deckHouse(hull, 0, bY(118), zOf(121), 10, 2.4, 6, white, 0.7);
  for (const [s, x] of [
    [67, -9.5],
    [67, 9.5],
    [100, -9],
    [108, 3.5],
    [120, -9.5],
  ] as const) {
    cowlVent(hull, x, bY(s), zOf(s), 0.4, 1.4, rnd() * 6, fit);
  }
  // Lifeboat davits along the boat-deck edge (the boats themselves are long gone).
  for (const side of [-1, 1] as const) {
    for (const s of [64, 71, 78, 85, 119]) {
      const p = loftPoint(spec, s, bY(s), side, new THREE.Vector3());
      welinDavit(hull, p.x - side * 0.8, bY(s), p.z, side, rnd() * 0.6, fit);
    }
  }

  // ---- anchor wells: dark recesses in the flare below the forecastle, an anchor resting in each
  for (const side of [-1, 1] as const) apart((to, voids) => anchorWell(to, voids, spec, side));

  // ---- bow rail: solid top rail, mid rail and posts in the hull mesh, so it reads at every distance
  // It has leaned and sagged between its stanchions; a length on the port bow has fallen away.
  type Bar = [THREE.Vector3, THREE.Vector3];
  const bowRail = (to: PartBin, side: -1 | 1): Bar[] => {
    const bars: Bar[] = [];
    const pts = edgePath(spec, 0.4, T.forecastleEnd, 0.75, fcY, side, 0.3);
    const gone = (p: THREE.Vector3): boolean => {
      const s = stationOf(p.z, p.y, L);
      return side < 0 && s > 5.2 && s < 9.8;
    };
    const at = (i: number, h: number): THREE.Vector3 => {
      const p = pts[i]!;
      const lean = 0.5 * (valueNoise3(i * 0.09, side * 4.4, 0.5, seed ^ 0x66) - 0.42);
      const sag = i % 2 ? 0.05 + 0.13 * valueNoise3(i * 0.7, side, 3.5, seed ^ 0x67) : 0;
      return p.clone().add(v3(side * lean * h, h * (1 - 0.25 * Math.abs(lean)) - sag * h, 0));
    };
    for (let i = 0; i < pts.length; i++) {
      if (gone(pts[i]!)) continue;
      if (i % 2 === 0) to.add(beam(pts[i]!, at(i, 1.12), 0.07, 0.055, 5), C.whitePaint);
      if (i + 1 >= pts.length || gone(pts[i + 1]!)) continue;
      for (const [h, r] of [
        [1.1, 0.06],
        [0.74, 0.035],
        [0.38, 0.035],
      ] as const) {
        const bar: Bar = [at(i, h), at(i + 1, h)];
        bars.push(bar);
        to.add(beam(...bar, r, r, 5), C.whitePaint);
      }
    }
    return bars;
  };
  const bars = ([-1, 1] as const).flatMap((side) => apart((to) => bowRail(to, side)));

  const torn = sliced(
    () => tornEnd(spec, L - BREAK_M, bY, pitch, halfB, seed),
    (t) => t,
  );
  hull.addPainted(torn.geometry);
  const { lips } = torn;

  // ---- merge + paint
  const hullGeom = hull.merge()!;
  const endShade = (_x: number, _y: number, z: number): number => {
    const s = z + L / 2;
    return 0.24 * THREE.MathUtils.lerp(1, 0.45, THREE.MathUtils.smoothstep(s, L - 16, L - 2));
  };
  paintWreck(hullGeom, {
    seed,
    rustiness: 0.85,
    growth: 0.25,
    silt: 0.55,
    mudBand: 3.4,
    muted: 0.2,
    plates: [1.9, 5.5, 1.4],
    shadeAt: endShade,
  });
  projectUVs(hullGeom, 8);
  const plateUv = hullGeom.getAttribute('uv').array as Float32Array;
  let platedCount = 0;
  for (const part of sides) {
    plateUv.set(part.uv, platedCount * 2);
    platedCount += part.uv.length / 2;
  }
  const stains = new HullStains(L, -2.5, 16);
  stains.attach(hullGeom, platedCount, (z, y) => stationOf(z, y, L));

  /** Seat fittings on the plating as it really lies, not on the fair hull under it. */
  const seat =
    (side: -1 | 1) =>
    (s: number, y: number): number => {
      const [o, sd] = y < shell(s) ? [plating, seed] : [upper, seed ^ 0x9];
      const q = o.seams(s);
      let row = 0;
      while (row < q.length - 2 && y > q[row + 1]!) row++;
      return plateRelief(o, s, y, side, row, sd) + 0.02;
    };

  // ---- near detail: openings, railings, rusticles
  const near: THREE.InstancedMesh[] = [];
  const portholes = new InstanceList();
  const windows = new InstanceList();
  const under: THREE.Vector3[] = [];
  for (const side of [-1, 1] as const) {
    under.push(
      ...openingRow(
        portholes,
        spec,
        side,
        7,
        T.tornStart - 2,
        (s) => 3.9 + pitch(s),
        2.3,
        0.46,
        0.46,
        rnd,
        0.3,
        seat(side),
      ),
      ...openingRow(
        portholes,
        spec,
        side,
        5,
        T.tornStart - 2,
        (s) => 6.4 + pitch(s),
        2.1,
        0.46,
        0.46,
        rnd,
        0.2,
        seat(side),
      ),
      ...openingRow(
        portholes,
        spec,
        side,
        3,
        T.forecastleEnd - 2,
        (s) => 8.9 + pitch(s),
        2.4,
        0.46,
        0.46,
        rnd,
        0.25,
        seat(side),
      ),
      ...openingRow(
        windows,
        spec,
        side,
        T.wellEnd + 2,
        T.tornStart - 1,
        (s) => 9.9 + pitch(s),
        2.4,
        0.8,
        0.95,
        rnd,
        0.15,
        seat(side),
      ),
    );
    // A-deck promenade: the long run of big openings under the boat deck.
    openingRow(
      windows,
      spec,
      side,
      T.wellEnd + 2,
      T.tornStart,
      (s) => 12.3 + pitch(s),
      1.95,
      1.35,
      1.5,
      rnd,
      0.08,
      seat(side),
    );
  }
  // No scuttles in the anchor recesses or under their doubling plates.
  for (const list of [portholes, windows])
    list.drop((p) => byWell(stationOf(p.z, p.y, L), p.y) >= 1);
  for (let i = under.length - 1; i >= 0; i--) {
    const p = under[i]!;
    if (byWell(stationOf(p.z, p.y, L), p.y) >= 1) under.splice(i, 1);
  }
  // Superstructure front, facing the well deck.
  for (const y of [9.9, 12.3]) {
    for (let x = -11; x <= 11; x += 2.2) {
      if (rnd() < 0.2) continue;
      const p = v3(x, y + pitch(T.wellEnd), zOf(T.wellEnd) - 0.06);
      windows.push(facingMatrix(p, v3(0, 0, -1), 0.9, 1.1));
    }
  }
  // Gymnasium windows (outboard and forward walls).
  for (let s = y0g + 1.2; s < y1g - 0.8; s += 2.1) {
    windows.push(facingMatrix(v3(12.5, bY(s) + 1.7, zOf(s)), v3(1, 0, 0), 1.5, 2.0));
  }
  // ---- where the rust has run: from every opening, the laps, the deck edge, the hawse
  weepHull(stains, {
    seed: seed ^ 0x5d1,
    s0: 0,
    s1: T.tornStart,
    top,
    openings: under.map((p) => [stationOf(p.z, p.y, L), p.y, p.x > 0 ? 1 : -1] as const),
    // Off the lower edge of each outer strake.
    laps: (s) => plating.seams(s).filter((_, k) => k % 2 === 1 && k < 7),
    edge: 0.75,
  });
  const drip = mulberry32(seed ^ 0x5d2);
  for (const side of [-1, 1] as const)
    for (let i = 0; i < 14; i++) {
      const s = WELL.s + (drip() - 0.5) * 2 * WELL.hs;
      stains.run(s, WELL.y - WELL.hy, side, 2 + 5 * drip(), 0.4 + 0.5 * drip(), 0.9, drip);
    }
  const stainMap = stains.texture();
  const hullMesh = meshOf(hullGeom, stainedSteel(detail, stainMap), 'titanic-bow-hull')!;

  // Without the modelled ones, plain dark discs in the void's own mesh: no extra draw.
  if (!detail.openings)
    for (const [list, sides, r] of [
      [portholes, 6, 0.5],
      [windows, 4, 0.62],
    ] as const)
      for (const m of list.matrices)
        dark.add(new THREE.CircleGeometry(r, sides, Math.PI / sides).applyMatrix4(m), 0);
  const voidMesh = meshOf(dark.merge(), voidMaterial(), 'titanic-bow-void')!;
  if (detail.openings) {
    const ph = makeInstanced(
      portholeGeometry(),
      openingMaterial(),
      portholes,
      'titanic-bow-portholes',
    );
    const wi = makeInstanced(windowGeometry(), openingMaterial(), windows, 'titanic-bow-windows');
    if (ph) near.push(ph);
    if (wi) near.push(wi);
  }

  const rails = new InstanceList();
  const outward = (p: THREE.Vector3): THREE.Vector3 => v3(Math.sign(p.x) || 1, 0, 0);
  if (detail.railings) {
    // Forecastle break rail and superstructure-front rail.
    for (const [s, y] of [
      [T.forecastleEnd - 0.3, fcY(T.forecastleEnd - 0.3)],
      [T.wellEnd + 0.3, bY(T.wellEnd + 0.3)],
    ] as const) {
      const w = half(s, 10) - 0.4;
      railing(rails, [v3(-w, y, zOf(s)), v3(w, y, zOf(s))], rnd, {
        outward: () => v3(0, 0, -1),
        bend: 0.3,
      });
    }
    for (const side of [-1, 1] as const) {
      railing(
        rails,
        edgePath(spec, T.forecastleEnd, T.wellEnd, 2, (s) => top(s), side, 0.2),
        rnd,
        { outward, bend: 0.4 },
      );
      railing(rails, edgePath(spec, T.wellEnd + 0.5, T.tornStart, 2, bY, side, 0.3), rnd, {
        outward,
        bend: 0.9,
        missing: 0.18,
      });
    }
    const rm = makeInstanced(barGeometry(), steelMaterial(detail), rails, 'titanic-bow-railings');
    if (rm) near.push(rm);
  }

  // Rows of them under the laps, where water once stood between the plates.
  // No `rnd` calls follow this block, so slicing keeps the exact same stream without rerunning on mudDrift.
  const builtRust = sliced(
    function* (): Steps<InstanceList> {
      const list = new InstanceList();
      for (const side of [-1, 1] as const) {
        for (let i = 0; i < 620; i++) {
          if (i > 0 && i % 160 === 0) yield;
          const s = 1.5 + (T.tornStart - 3) * rnd() ** 1.35;
          const y = plating.seams(s)[1 + 2 * Math.floor(rnd() * 3)]!;
          if (valueNoise3(s * 0.3, y * 0.7, side, seed ^ 0x83) < 0.46 || byWell(s, y) > 0.6)
            continue;
          const f = hullFrame(spec, s, y, side);
          hangRusticle(list, f.p.addScaledVector(f.n, 0.09), 0.15 + 1.1 * rnd() ** 2.4, rnd, 1.5);
        }
        yield;
      }
      // Rusticles: deck edges, the stem, under portholes, the torn end.
      for (const side of [-1, 1] as const) {
        const o = v3(side, 0, 0);
        rusticlesAlong(
          list,
          edgePath(spec, 0.5, T.forecastleEnd, 1, fcY, side, -0.05),
          1.3,
          0.3,
          1.8,
          rnd,
          o,
          HEAVY_RUSTICLES,
        );
        yield;
        rusticlesAlong(
          list,
          edgePath(spec, T.forecastleEnd, T.wellEnd, 1, top, side, -0.05),
          1.1,
          0.3,
          1.4,
          rnd,
          o,
          HEAVY_RUSTICLES,
        );
        yield;
        rusticlesAlong(
          list,
          edgePath(spec, T.wellEnd, T.tornStart + 10, 1, bY, side, -0.05),
          1.1,
          0.3,
          1.6,
          rnd,
          o,
          HEAVY_RUSTICLES,
        );
        yield;
        rusticlesAlong(
          list,
          edgePath(spec, T.wellEnd, T.tornStart, 1, (s) => 11 + pitch(s), side, -0.08),
          0.5,
          0.2,
          0.9,
          rnd,
          o,
          HEAVY_RUSTICLES,
        );
        yield;
      }
      // The rail itself: the icicles of rust everyone knows, from both bars, thickest at the stem.
      for (const [a, b] of bars) {
        const near = 1 - THREE.MathUtils.smoothstep(a.z + L / 2, 4, 34);
        for (let k = 0; k < 3; k++)
          if (rnd() < 0.3 + 0.45 * near)
            hangRusticle(
              list,
              v3(0, 0, 0).lerpVectors(a, b, rnd()),
              0.1 + rnd() ** 2 * (0.4 + 0.7 * near),
              rnd,
              HEAVY_RUSTICLES,
            );
      }
      yield;
      // Long curtains from the deck edge down the flare, and a fringe under each anchor recess.
      for (const side of [-1, 1] as const) {
        // Each is a bundle of thin strands of uneven length, not one thick cone.
        const lay = (s: number, y: number, len: number): void => {
          const n = 2 + Math.round(Math.min(5, len * 1.6));
          for (let k = 0; k < n; k++) {
            const f = hullFrame(spec, s + (rnd() - 0.5) * 0.5, y + (rnd() - 0.5) * 0.15, side);
            const l = len * (k ? 0.3 + 0.6 * rnd() : 1);
            hangRusticle(list, f.p.addScaledVector(f.n, 0.1), l, rnd, 0.95 / (1 + 0.9 * l));
          }
        };
        for (let i = 0; i < 150; i++) {
          const s = 1 + 36 * rnd();
          const clump = valueNoise3(s * 0.55, side, 2, seed);
          if (clump < 0.42) continue;
          lay(s, fcY(s) - 0.1 - rnd() * 0.3, 0.5 + rnd() ** 2 * 5.5 * clump);
        }
        yield;
        for (const y of [9.2, 5.1])
          for (let i = 0; i < 46; i++) lay(3 + 34 * rnd(), y, 0.3 + rnd() ** 2 * 2.2);
        for (let i = 0; i < 26; i++)
          lay(
            WELL.s + (rnd() - 0.5) * 2 * (WELL.hs + 0.2),
            WELL.y + (i % 3 ? -WELL.hy - 0.15 : WELL.hy + 0.3),
            0.3 + rnd() * (i % 3 ? 1.6 : 0.9),
          );
        yield;
      }
      for (let y = 1; y < T.forecastleY; y += 0.6)
        hangRusticle(list, v3(0, y, -L / 2 - 0.05), 0.3 + rnd() * 0.9, rnd, HEAVY_RUSTICLES);
      for (const p of under)
        if (rnd() < 0.8)
          hangRusticle(
            list,
            p.clone().add(v3(0, -0.28, 0)),
            0.25 + rnd() * 0.9,
            rnd,
            HEAVY_RUSTICLES,
          );
      yield;
      // From the broken edge of every deck, in clumps.
      for (const p of lips)
        if (valueNoise3(p.x * 0.45, p.y, 3.5, seed ^ 0x91) > 0.42)
          for (let k = 0; k < 3; k++)
            hangRusticle(
              list,
              p.clone().add(v3((rnd() - 0.5) * 0.7, -0.05, -rnd() * 0.3)),
              0.2 + rnd() ** 2 * 1.5,
              rnd,
              HEAVY_RUSTICLES,
            );
      for (let i = 0; i < 60; i++) {
        // Along the well-deck crane jibs and the fallen mast.
        const p = mastBase
          .clone()
          .lerp(mastTop, rnd())
          .add(v3(0, -0.4, 0));
        hangRusticle(list, p, 0.3 + rnd() * 1.1, rnd, HEAVY_RUSTICLES);
      }
      list.thin(detail.growth * 0.57);
      return list;
    },
    (done) => done,
  );
  near.push(...makeRusticles(builtRust, 'titanic-bow'));

  // ---- far silhouette: coarse loft + the superstructure block
  const coarse: LoftSpec = {
    ...spec,
    stations: makeStations(L, 12, 6, [[0, 30]], [T.forecastleEnd, T.wellEnd]),
    levels: 2,
    deform,
  };
  const sil = new PartBin();
  sil.add(loftSides(coarse), 0xffffff);
  sil.add(loftCap(coarse, L, 1), 0xffffff);
  sil.add(
    deckStrip(coarse, 0, L, (s) => top(s) - 0.02, 0, 1),
    0xffffff,
  );
  sil.add(new THREE.BoxGeometry(17, 2.7, 60).translate(0, bY(90) + 1.35, zOf(92)), 0xffffff);
  const far = new THREE.Mesh(sil.merge()!, silhouetteMaterial(0x4a2618));

  // ---- colliders (local): the fine bow, the full-beam body, the deck houses
  const colliders = [
    new THREE.Box3(v3(-halfB * 0.45, -2.5, -L / 2), v3(halfB * 0.45, T.forecastleY + 1, zOf(18))),
    new THREE.Box3(
      v3(-halfB * 0.85, -2.5, zOf(18)),
      v3(halfB * 0.85, T.forecastleY + 0.6, zOf(T.forecastleEnd)),
    ),
    new THREE.Box3(
      v3(-halfB, -2.5, zOf(T.forecastleEnd)),
      v3(halfB, T.wellY + 0.5, zOf(T.wellEnd)),
    ),
    new THREE.Box3(v3(-halfB, -2.5, zOf(T.wellEnd)), v3(halfB, T.boatDeckY, L / 2 - 4)),
    new THREE.Box3(v3(-9, T.boatDeckY, zOf(62)), v3(12.6, T.boatDeckY + 2.6, zOf(122))),
  ];

  const drift =
    ground && mudDrift(spec, ground, seed, L - 6, 1 / d, (s) => 0.35 + 0.75 * Math.exp(-s / 30));
  const parts: WreckParts = {
    core: [hullMesh, voidMesh],
    near,
    always: drift ? [drift] : [],
    far,
    colliders,
    anchors: [entry],
  };
  return { ...assembleWreck('titanic-bow', parts, detail), ownedTextures: [stainMap] };
}

/** How far forward of the nominal end the decks give way (m). */
const BREAK_M = 13;

interface TornEnd {
  geometry: THREE.BufferGeometry;
  /** Points along the broken deck edges. */
  lips: THREE.Vector3[];
}

/**
 * Where the hull broke: the decks have come down on one another like a hand of cards, each running
 * out further aft than the one above, their edges ragged and folded over, on what is left of the
 * stanchions and bulkheads that held them apart. Returns points along the broken edges.
 */
function* tornEnd(
  spec: LoftSpec,
  s0: number,
  boatY: (s: number) => number,
  pitch: (s: number) => number,
  halfB: number,
  seed: number,
): Steps<TornEnd> {
  const bin = new PartBin();
  const L = spec.L;
  const rnd = mulberry32(seed ^ 0x7e4);
  const zOf = (s: number): number => s - L / 2;
  const S = THREE.MathUtils.smoothstep;
  // Dark inside, and the backs of the side plating with their frames.
  bin.add(loftCap(spec, s0 + 0.5, 1), 0x000000);
  const p = v3(0, 0, 0);
  for (const side of [-1, 1] as const) {
    const pos: number[] = [];
    const n = 9;
    const m = 8;
    const at = (i: number, j: number): number[] => {
      const s = s0 + ((L - s0) * i) / n;
      loftPoint(spec, s, -2.5 + (spec.top(s) + 2.5) * (j / m), side, p);
      return [p.x - side * 0.14, p.y, p.z];
    };
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)] as const;
        const o = side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const k of o) pos.push(...q[k]!);
      }
    yield;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    bin.add(g, C.rustDark);
    for (let s = s0 + 1; s < L - 1; s += 1.8) {
      yield;
      const top = spec.top(s) * (0.72 + 0.26 * rnd());
      for (let j = 0; j < 4; j++) {
        const a = loftPoint(spec, s, (top * j) / 4, side, v3(0, 0, 0));
        const b = loftPoint(spec, s, (top * (j + 1)) / 4, side, v3(0, 0, 0));
        a.x -= side * 0.3;
        b.x -= side * 0.3;
        bin.add(strut(a, b, 0.3, 0.1), C.rustDark);
      }
    }
  }

  /** Decks from the top down: height at s0, how far they fall, where they end, how far they bow. */
  const decks = [
    { y: (s: number) => boatY(s) - 0.05, fall: 6.4, end: L - 5.5, color: C.whitePaint },
    { y: (s: number) => 10.6 + pitch(s), fall: 4.6, end: L - 4, color: C.whitePaint },
    { y: (s: number) => 8 + pitch(s), fall: 3.1, end: L - 2.4, color: C.blackPaint },
    { y: (s: number) => 5.4 + pitch(s), fall: 1.7, end: L - 0.8, color: C.blackPaint },
    { y: (s: number) => 2.9 + pitch(s), fall: 0.9, end: L + 1.6, color: C.blackPaint },
  ];
  const edgeOf = (k: number, x: number): number =>
    decks[k]!.end +
    5.2 * (valueNoise3(x * 0.16, k * 3.3, 0.5, seed ^ 0x31) - 0.5) +
    2.2 * (valueNoise3(x * 0.95, k * 7.1, 2.5, seed ^ 0x32) - 0.5);
  // The whole stack has gone down furthest to one side of the centreline.
  const drop = (k: number, x: number, s: number): number => {
    const t = Math.max(0, (s - s0) / (L - s0));
    const lie = 0.55 + 0.75 * valueNoise3(x * 0.11 + 4, 1.5, 0.5, seed ^ 0x33);
    const own =
      0.5 * (valueNoise3(x * 0.35, k * 2.7, s * 0.3, seed ^ 0x34) - 0.5) +
      0.45 * (valueNoise3(x * 0.85, k * 2.7, s * 0.8, seed ^ 0x37) - 0.5);
    return decks[k]!.fall * Math.pow(t, 1.35) * lie + own * S(t, 0.05, 0.4);
  };
  const nx = 26;
  const ns = 9;
  const lips: THREE.Vector3[] = [];
  for (const [k, d] of decks.entries()) {
    const wide = (s: number): number => {
      const y = d.y(Math.min(s, L));
      return Math.abs(loftPoint(spec, Math.min(s, L), y, 1, p).x) - 0.2;
    };
    const point = (i: number, j: number, low: number): THREE.Vector3 => {
      const u = (i / nx) * 2 - 1;
      const e = edgeOf(k, u * halfB);
      const t = j / ns;
      const s = s0 + (e - s0) * t;
      const x = u * wide(s);
      // The last of it is folded: plate bent down, or here and there up.
      const lip = S(t, 0.8, 1);
      const fold = 1.7 * (valueNoise3(x * 0.4, k * 5.5, 1.5, seed ^ 0x35) - 0.68);
      return v3(x, d.y(s0) - drop(k, x, s) + lip * fold - low, zOf(s) - 0.5 * lip * Math.abs(fold));
    };
    const pos: number[] = [];
    const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3): void => {
      for (const q of [a, b, c, a, c, e]) pos.push(q.x, q.y, q.z);
    };
    // A strip here and there has torn right out of the edge.
    const gap = (i: number, j: number): boolean => {
      const n = valueNoise3(i * 0.9, k * 4.1, 0.5, seed ^ 0x36);
      return n > 0.7 && j >= 8 - Math.floor((n - 0.7) * 16);
    };
    for (let i = 0; i < nx; i++) {
      if (i % 3 === 0) yield;
      for (let j = 0; j < ns; j++) {
        if (gap(i, j)) continue;
        const [a, b, c, e] = [
          point(i, j, 0),
          point(i, j + 1, 0),
          point(i + 1, j + 1, 0),
          point(i + 1, j, 0),
        ];
        const h = 0.16;
        const [a1, b1, c1, e1] = [a, b, c, e].map((q) => v3(q.x, q.y - h, q.z)) as [
          THREE.Vector3,
          THREE.Vector3,
          THREE.Vector3,
          THREE.Vector3,
        ];
        face(a, b, c, e);
        face(a1, e1, c1, b1);
        if (j === ns - 1 || gap(i, j + 1)) face(b, b1, c1, c);
        if (i + 1 === nx || gap(i + 1, j)) face(c, c1, e1, e);
        if (i === 0 || gap(i - 1, j)) face(a, a1, b1, b);
        if (j === ns - 1) lips.push(b1);
      }
    }
    yield;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    bin.add(g, d.color);
    // Deck beams under the plating, snapped off at different lengths.
    for (let i = 1; i < nx; i += 2) {
      if (i % 4 === 1) yield;
      const reach = 5 + Math.floor(rnd() * 5);
      for (let j = 3; j < Math.min(reach, ns); j++) {
        const a = point(i, j, 0.3);
        const b = point(i, j + 1, 0.3);
        bin.add(strut(a, b, 0.09, 0.26), C.rustDark);
      }
    }
    // What stood between this deck and the next: stanchions and bulkhead plate, leaning and crushed.
    if (k + 1 === decks.length) continue;
    for (let i = 0; i < 9; i++) {
      if (i % 3 === 0) yield;
      const x = (rnd() * 2 - 1) * halfB * 0.86;
      const s = s0 + 2.5 + rnd() * (edgeOf(k, x) - s0 - 3.5);
      const head = v3(x, d.y(s0) - drop(k, x, s) - 0.1, zOf(s));
      const next = decks[k + 1]!.y(s0);
      const foot = v3(x + (rnd() - 0.5) * 1.6, 0, zOf(s + (rnd() - 0.5) * 1.8));
      foot.y = next - drop(k + 1, foot.x, foot.z + L / 2);
      if (head.y - foot.y < 0.3) continue;
      if (i % 3) bin.add(beam(foot, head, 0.09, 0.08, 6), C.rustDark);
      else {
        const w = 1.4 + rnd() * 2.6;
        const h = head.y - foot.y;
        const wall = new THREE.BoxGeometry(w, h, 0.07, 6, 4, 1).translate(0, h / 2, 0);
        jitter(wall, v3(0.12, 0.05, 0.5), 0.9, seed ^ (k * 31 + i));
        bin.add(wall, d.color, trs(foot.x, foot.y, foot.z, 0, (rnd() - 0.5) * 1.8, 0));
      }
    }
  }

  // Side plating bent outward, each sheet torn to its own outline.
  for (let i = 0; i < 6; i++) {
    yield;
    const side = (i % 2 === 0 ? -1 : 1) as -1 | 1;
    const s = L - 5 - rnd() * 6;
    const { p: at } = hullFrame(spec, s, 2.5 + rnd() * 6.5, side);
    const len = 3 + rnd() * 3.5;
    const g = new THREE.BoxGeometry(2.4 + rnd() * 1.8, 0.07, len, 7, 1, 7).translate(0, 0, len / 2);
    const pos = g.getAttribute('position');
    for (let q = 0; q < pos.count; q++) {
      const x = pos.getX(q);
      const t = pos.getZ(q) / len;
      pos.setZ(q, pos.getZ(q) * (0.55 + 0.75 * valueNoise3(x * 1.3, i * 3.7, 0.5, seed ^ 0x41)));
      pos.setX(q, x * (1 - 0.45 * t * valueNoise3(i, t * 3, x > 0 ? 1.5 : 7.5, seed ^ 0x42)));
    }
    curl(g, len, side * (0.6 + rnd()));
    jitter(g, 0.2, 0.8, seed ^ (i * 31));
    g.applyMatrix4(
      trs(at.x, at.y, at.z, Math.PI / 2 - 0.3 + rnd() * 0.5, side * (0.2 + rnd() * 0.5), 0),
    );
    bin.add(g, C.blackPaint);
  }
  // Pipes and cables hanging out of the break, from the edges of the decks.
  for (let i = 0; i < 11; i++) {
    if (i % 4 === 0) yield;
    const from = lips[Math.floor(rnd() * lips.length)]!;
    const to = from.clone().add(v3((rnd() - 0.5) * 3, -0.8 - rnd() * 2.6, 0.3 + rnd() * 1.8));
    catenary(
      bin,
      from.clone().add(v3(0, 0.05, -0.6)),
      to,
      0.35 + rnd() * 0.4,
      0.035 + rnd() * 0.05,
      C.rustDark,
      8,
    );
  }
  yield;
  return { geometry: bin.merge()!, lips };
}

/** Anchor cable: real links, alternately on edge, along a curve. */
function cable(bin: PartBin, pts: THREE.Vector3[], link: number): void {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.2);
  const n = Math.round(curve.getLength() / (link * 0.72));
  const fwd = v3(1, 0, 0);
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  for (let i = 0; i <= n; i++) {
    q.setFromUnitVectors(fwd, curve.getTangentAt(i / n));
    q.multiply(roll.setFromAxisAngle(fwd, (i % 2) * (Math.PI / 2) + 0.35));
    bin.add(
      new THREE.TorusGeometry(link * 0.32, link * 0.11, 5, 9).scale(1.5, 1, 1),
      C.rustDark,
      new THREE.Matrix4().compose(curve.getPointAt(i / n), q, v3(1, 1, 1)),
    );
  }
}

/** A wall across the hull at station s from y0 to y1 (forecastle break, superstructure front). */
function crossWall(
  bin: PartBin,
  spec: LoftSpec,
  s: number,
  y0: number,
  y1: number,
  color: number,
): void {
  const w0 = spec.half(s, y0) * 2;
  const w1 = spec.half(s, y1) * 2;
  const g = new THREE.BoxGeometry(1, 1, 0.35, 6, 3, 1);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getY(i) + 0.5;
    const w = THREE.MathUtils.lerp(w0, w1, u);
    pos.setXYZ(i, pos.getX(i) * w, y0 + (y1 - y0) * u, pos.getZ(i) + s - spec.L / 2);
  }
  g.computeVertexNormals();
  bin.add(g, color);
}

/** A hatch coaming: four walls of a w x l box, `t` thick, `h` tall, centred at the origin. */
export function ringBox(w: number, h: number, l: number, t: number): THREE.BufferGeometry {
  const parts = [
    new THREE.BoxGeometry(w, h, t).translate(0, 0, -l / 2 + t / 2),
    new THREE.BoxGeometry(w, h, t).translate(0, 0, l / 2 - t / 2),
    new THREE.BoxGeometry(t, h, l - 2 * t).translate(-w / 2 + t / 2, 0, 0),
    new THREE.BoxGeometry(t, h, l - 2 * t).translate(w / 2 - t / 2, 0, 0),
  ].map((g) => g.toNonIndexed());
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const g of parts) {
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nrm.push(...(g.getAttribute('normal').array as Float32Array));
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return out;
}

/** A sagging wire or cable from a to b as a few straight segments. */
export function catenary(
  bin: PartBin,
  a: THREE.Vector3,
  b: THREE.Vector3,
  sag: number,
  r: number,
  color: number,
  segments = 6,
): void {
  let prev = a.clone();
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    p.y -= sag * 4 * t * (1 - t);
    bin.add(beam(prev, p, r, r, 4), color);
    prev = p;
  }
}
