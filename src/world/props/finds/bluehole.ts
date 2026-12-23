/**
 * The floor of the Great Blue Hole. Divers in submarines in 2018 found conch shells here in their
 * dozens: animals that had strayed over the rim, and in water without oxygen could not climb out.
 */

import * as THREE from 'three';
import { S, SurfaceBin, mod, trs, type FindContext } from './kit.js';
import { crowd } from './surface.js';

const PI2 = Math.PI * 2;

/** A queen conch, 1 unit long, lying mouth down-side: spire to -Z, flared pink lip to +X. */
export function queenConch(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const pink: number[] = [];
  const whorls = 4.2;
  const nu = 84;
  const nv = 13;
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    const a = u * whorls * PI2;
    const g = Math.exp((u - 1) * 2.5); // growth
    const last = Math.max(0, (u - 0.8) / 0.2);
    const lip = Math.max(0, (u - 0.93) / 0.07);
    const R = 0.2 * g;
    const along = -0.52 + 0.5 * g; // the axis runs along z, spire first
    const knob = u > 0.45 ? Math.max(0, Math.cos(a * 4)) ** 5 * 0.11 * g : 0;
    for (let j = 0; j <= nv; j++) {
      const v = (j / nv) * PI2;
      // The body whorl draws out into a long canal toward +z; the lip sweeps wide.
      const cz = Math.cos(v);
      const cr = Math.sin(v);
      const len = (cz > 0 ? 0.22 + 0.3 * last * last : 0.15) * g;
      const shoulder = Math.exp(-(((v - 2.1) / 0.5) ** 2)) * knob;
      const wide = (0.15 + 0.03 * last) * g * (1 + 0.2 * Math.max(0, cr) * last);
      const rad = R + cr * wide + shoulder + lip * lip * 0.13 * Math.max(0, cr + 0.4);
      pos.push(
        Math.cos(a) * Math.max(0.004, rad),
        Math.sin(a) * Math.max(0.004, rad),
        along + cz * len,
      );
      pink.push(lip > 0.02 ? Math.min(1, lip * 1.4) : cr < -0.3 && last > 0.3 ? 0.8 : 0);
      if (i < nu && j < nv) {
        const k = i * (nv + 1) + j;
        idx.push(k, k + 1, k + nv + 1, k + 1, k + nv + 2, k + nv + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox!.min.y * 0.8, 0);
  const b = new SurfaceBin();
  const rose = new THREE.Color(0xe08a78);
  b.add(
    g,
    mod(S.china, { color: 0xb7a07c, rough: 0.6, relief: 0.006, freq: 26, worn: 0.45 }),
    undefined,
    (_x, _y, _z, c, i) => c.lerp(rose, pink[i]!),
  );
  return b.geometry()!;
}

function conchGraveyard(c: FindContext): void {
  const { rnd, ground } = c;
  const at: THREE.Matrix4[] = [];
  const tint: THREE.Color[] = [];
  const put = (x: number, z: number, s: number, up = false): void => {
    const sink = 0.02 + rnd() * 0.05;
    at.push(
      trs(
        x,
        ground(x, z) - sink * s,
        z,
        (rnd() - 0.5) * 0.7 + (up ? Math.PI * 0.85 : 0),
        rnd() * PI2,
        (rnd() - 0.5) * 0.9,
        s,
        s,
        s,
      ),
    );
    if (up) at[at.length - 1]!.elements[13]! += s * 0.32;
    tint.push(new THREE.Color().setScalar(0.65 + rnd() * 0.5));
  };
  // Three in front for the camera, then the drift of them where the slope let go.
  put(-0.34, 0.42, 0.3);
  put(0.36, 0.3, 0.28, true);
  put(0.06, -0.24, 0.27);
  for (let i = 0; i < Math.round(70 * c.detail); i++) {
    const a = rnd() * PI2;
    const r = 0.7 + rnd() ** 0.8 * 5.2;
    put(Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.8, 0.2 + rnd() * 0.11, rnd() < 0.2);
  }
  const m = crowd('conch-shells', queenConch(), at, tint);
  if (m) c.extra.push(m);
}

export const BLUE_HOLE_SETS = { 'conch-graveyard': conchGraveyard };
