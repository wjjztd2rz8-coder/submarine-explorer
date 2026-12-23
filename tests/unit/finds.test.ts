import { describe, expect, it } from 'vitest';
// @ts-expect-error Node types are intentionally absent from the browser tsconfig.
import fs from 'node:fs';
import * as THREE from 'three';
import { buildGeo, countGeo } from '../../src/world/props/geo/index.js';
import { buildCarbonateTower } from '../../src/world/props/finds/lostcity.js';
import { blob, cone, sculpt } from '../../src/world/props/finds/sculpt.js';
import { FIND_SETS } from '../../src/world/props/finds/index.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import type { PropDef } from '../../src/world/PropLoader.js';

const cfg = DEFAULT_CONFIG.props;

describe('find sets', () => {
  const placed = new Map<string, { site: string; dims: [number, number, number] }>();
  for (const site of fs.readdirSync('data/landmarks')) {
    const file = `data/landmarks/${site}/props.json`;
    if (!fs.existsSync(file)) continue;
    for (const p of JSON.parse(fs.readFileSync(file, 'utf8')).props)
      if (p.feature === 'find-set') placed.set(p.set, { site, dims: p.dimensions_m });
  }

  it('every set is used on a site', () => {
    expect([...FIND_SETS].filter((s) => !placed.has(s))).toEqual([]);
  });

  for (const set of FIND_SETS)
    for (const tier of ['low', 'high'])
      it(`${set} (${tier}) builds finite geometry within budget`, () => {
        const b = buildGeo({
          def: { feature: 'find-set', raw: { set } } as unknown as PropDef,
          dims: placed.get(set)?.dims ?? [4, 4, 2],
          seed: 7,
          cfg,
          tier,
          groundHeight: () => (x, z) => 0.1 * Math.sin(x) + 0.1 * Math.cos(z),
        });
        const n = countGeo(b.full);
        expect(n.triangles).toBeGreaterThan(200);
        expect(n.triangles).toBeLessThan(130_000);
        expect(n.draws).toBeLessThanOrEqual(8);
        expect(b.bounds.isEmpty()).toBe(false);
        b.full.traverse((o) => {
          const g = (o as THREE.Mesh).geometry;
          if (!g) return;
          const a = g.getAttribute('position').array as ArrayLike<number>;
          for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) throw new Error(o.name);
        });
      });
});

describe('sculpt', () => {
  it('meshes a closed skin whose normals point out of the stone', () => {
    const g = sculpt([cone([0, 0, 0], [0, 6, 0], 2, 0.5), blob([1.5, 1, 0], 1, 1, 1)], {
      min: [-3, -3, -3],
      max: [4, 8, 3],
      cell: 0.25,
    });
    const idx = g.index!.array;
    const edges = new Map<string, number>();
    for (let i = 0; i < idx.length; i += 3)
      for (const [a, b] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ] as const) {
        const [p, q] = [idx[i + a]!, idx[i + b]!];
        edges.set(`${p},${q}`, (edges.get(`${p},${q}`) ?? 0) + 1);
      }
    // Every edge is walked once each way: no holes, and one consistent facing.
    for (const [e, n] of edges) {
      const [p, q] = e.split(',');
      if (n !== edges.get(`${q},${p}`)) throw new Error(`open edge ${e}`);
    }
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    let out = 0;
    for (let i = 0; i < pos.count; i++)
      if (pos.getY(i) > 3 && pos.getX(i) * nor.getX(i) + pos.getZ(i) * nor.getZ(i) > 0) out++;
      else if (pos.getY(i) > 3) out--;
    expect(out).toBeGreaterThan(0);
  });

  for (const tier of ['low', 'medium', 'high'])
    it(`Poseidon on a slope stands its full height (${tier})`, () => {
      const b = buildCarbonateTower({
        def: { id: 'poseidon-tower' } as PropDef,
        dims: [100, 100, 60],
        seed: 5,
        cfg,
        tier,
        groundHeight: () => (x, z) => -0.32 * x + 0.18 * z,
      });
      expect(b.bounds.max.y).toBeGreaterThan(56);
      expect(b.bounds.max.y).toBeLessThan(63);
      expect(countGeo(b.full).triangles).toBeLessThan(tier === 'high' ? 90_000 : 60_000);
      expect(countGeo(b.impostor).triangles).toBeLessThan(12_000);
      expect(b.colliders!.length).toBeGreaterThan(5);
    });
});
