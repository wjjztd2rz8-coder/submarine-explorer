import { describe, expect, it } from 'vitest';
import { biomeFor } from '../../src/world/TerrainBiome.js';
import * as THREE from 'three';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { Terrain } from '../../src/world/Terrain.js';
import type { Tile } from '../../src/util/types.js';
import { lostCitySlopeTint } from '../../src/world/LostCityBands.js';

describe('lost-city biome', () => {
  const b = biomeFor('lost-city');
  it('scatters talus blocks and rubble larger than the default, on slopes', () => {
    const rubble = b.scatter.find((s) => s.kind === 'rubble');
    const boulder = b.scatter.find((s) => s.kind === 'boulder');
    expect(rubble?.sizeMul).toBeGreaterThan(1);
    expect(boulder?.sizeMul).toBeGreaterThan(1);
    expect(rubble!.slopeMaxDeg).toBeGreaterThanOrEqual(40);
  });
  it('bands its slopes', () => {
    expect(b.strata?.periodM).toBeGreaterThan(0);
    expect(b.strata?.amount).toBeGreaterThan(0);
  });

  it('reveals broad beds on gentle slopes while preserving level silt and a light floor', () => {
    // Level silt is unbanded (same tone at any depth) but carries sediment variation.
    const level = lostCitySlopeTint(0, -800, 0, 1);
    expect(lostCitySlopeTint(0, -790, 0, 1)).toEqual(level);
    for (const c of level) expect(c).toBeGreaterThan(0.7);
    for (const c of level) expect(c).toBeLessThan(1.3);
    const tones = Array.from({ length: 120 }, (_, i) =>
      lostCitySlopeTint(20, -800 + i * 0.25, 30, Math.cos((15 * Math.PI) / 180)),
    ).flat();
    expect(Math.max(...tones) - Math.min(...tones)).toBeGreaterThan(0.15);
    expect(Math.min(...tones)).toBeGreaterThan(0.7);
    expect(tones.reduce((sum, tone) => sum + tone, 0) / tones.length).toBeGreaterThan(0.94);
  });

  it('bakes Lost City and Monterey colour while retaining an uncoloured Hudson control and LOD budgets', () => {
    const makeTile = (id: string): Tile => ({
      meta: {
        id,
        cols: 9,
        rows: 9,
        cellsize_m_x: 20,
        cellsize_m_y: 20,
        center: { lat: 36.7872, lon: -122.0133 },
      } as Tile['meta'],
      heights: Float32Array.from({ length: 81 }, (_, i) => -800 + (i % 9) * 5),
    });
    const lost = new Terrain(makeTile('lost-city'), DEFAULT_CONFIG.terrain, 'low');
    const control = new Terrain(makeTile('monterey-canyon'), DEFAULT_CONFIG.terrain, 'low');
    const plain = new Terrain(makeTile('hudson-canyon'), DEFAULT_CONFIG.terrain, 'low');
    try {
      expect(lost.stats.vertices).toBe(control.stats.vertices);
      expect(lost.stats.triangles).toBe(control.stats.triangles);
      expect(lost.stats.chunks).toBe(control.stats.chunks);
      for (const child of [...lost.group.children, ...control.group.children]) {
        if (!(child instanceof THREE.Mesh)) continue;
        const colors = child.geometry.getAttribute('color');
        expect(colors.count).toBe(child.geometry.getAttribute('position').count);
        expect(colors.itemSize).toBe(3);
        expect(colors.array).toBeInstanceOf(Float32Array);
        expect(colors.normalized).toBe(false);
        expect((child.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
        expect(
          (child.material as THREE.MeshStandardMaterial).userData.uniforms.uStrata.value.y,
        ).toBe(0);
        expect(Array.from(colors.array).every(Number.isFinite)).toBe(true);
      }
      for (const child of plain.group.children) {
        if (child instanceof THREE.Mesh) {
          expect(child.geometry.getAttribute('color')).toBeUndefined();
          expect((child.material as THREE.MeshStandardMaterial).vertexColors).toBe(false);
        }
      }
    } finally {
      lost.dispose();
      control.dispose();
      plain.dispose();
    }
  });
});
