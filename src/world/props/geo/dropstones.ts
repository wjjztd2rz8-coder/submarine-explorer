/**
 * Dropstones: rocks the ice carried out and let fall, far from any cliff. Grey, broken and worn
 * boulders of every size scattered singly over soft mud. dims = [length, width, largest stone].
 */

import * as THREE from 'three';
import { S, SurfaceBin, mod, rock, trs } from '../finds/kit.js';
import { anemone } from '../finds/life.js';
import { geoDetail } from './detail.js';
import { boxCH, mulberry32, type BuiltProp } from './shared.js';
import type { GeoBuildInput } from './types.js';

const TONES = [0x4b4a46, 0x5d564c, 0x37383a, 0x584338];

export function buildDropstones(input: GeoBuildInput): BuiltProp {
  const { dims, seed, tier } = input;
  const gnd = input.groundHeight() ?? ((): number => 0);
  const d = geoDetail(tier);
  const [L, W, H] = dims;
  const rnd = mulberry32(seed);
  const bin = new SurfaceBin();
  const colliders: THREE.Box3[] = [];
  const n = Math.round(26 * d.growth) + 6;
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const q = i === 0 ? 0 : 0.12 + rnd() ** 0.6 * 0.88;
    const x = Math.cos(a) * q * L * 0.5;
    const z = Math.sin(a) * q * W * 0.5;
    const s = i === 0 ? H : H * (0.07 + rnd() ** 3 * 0.55);
    const y = gnd(x, z) + s * 0.16;
    const wide = s * (0.9 + rnd() * 0.6);
    bin.add(
      rock(
        wide,
        s * (0.6 + rnd() * 0.3),
        s * (0.8 + rnd() * 0.4),
        seed + i,
        7 + (i % 6),
        s > H * 0.3 ? 9 : 3,
      ),
      mod(S.basalt, { color: TONES[i % 4]!, relief: 0.03, freq: 5, worn: 0.6 }),
      trs(x, y, z, rnd() * 0.5, rnd() * 6.28, rnd() * 0.5),
    );
    if (s > 0.8) colliders.push(boxCH(x, y, z, wide * 0.45, s * 0.35, s * 0.45));
    if (s > H * 0.25)
      for (let k = 0; k < 3; k++)
        anemone(
          bin,
          trs(x + (rnd() - 0.5) * wide * 0.5, y + s * 0.3, z + (rnd() - 0.5) * s * 0.4),
          0.06 + rnd() * 0.05,
          [0xe6d8c4, 0xd9875a, 0xc9b8c8][k]!,
          rnd,
        );
  }
  const mesh = bin.mesh('dropstones')!;
  const full = new THREE.Group();
  full.name = 'dropstones';
  full.add(mesh);
  const impostor = new THREE.Group();
  impostor.add(new THREE.Mesh(mesh.geometry, mesh.material));
  return { full, impostor, bounds: mesh.geometry.boundingBox!.clone(), colliders };
}
