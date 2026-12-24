/**
 * Distant seabed in few draws. Neighbouring chunks that are all at their coarsest level draw as one
 * mesh holding the same triangles; a block with any nearer chunk draws its chunks one by one.
 */
import * as THREE from 'three';
import type { TerrainChunk } from './TerrainChunk.js';

export class TerrainFar {
  readonly mesh: THREE.Mesh;

  constructor(
    readonly chunks: readonly TerrainChunk[],
    material: THREE.Material,
  ) {
    // Only the vertices the coarsest level uses.
    const kept: number[][] = [];
    const index: number[] = [];
    let total = 0;
    for (const chunk of chunks) {
      const at = new Map<number, number>();
      const list: number[] = [];
      for (const v of chunk.coarseIndex) {
        let to = at.get(v);
        if (to === undefined) {
          at.set(v, (to = total + list.length));
          list.push(v);
        }
        index.push(to);
      }
      kept.push(list);
      total += list.length;
    }
    const geometry = new THREE.BufferGeometry();
    for (const name of Object.keys(chunks[0]!.geometry.attributes)) {
      const first = chunks[0]!.geometry.getAttribute(name) as THREE.BufferAttribute;
      const size = first.itemSize;
      const Values = first.array.constructor as new (n: number) => Float32Array;
      const out = new Values(total * size);
      let w = 0;
      chunks.forEach((chunk, c) => {
        const from = chunk.geometry.getAttribute(name).array;
        for (const v of kept[c]!) for (let i = 0; i < size; i++) out[w++] = from[v * size + i]!;
      });
      geometry.setAttribute(name, new THREE.BufferAttribute(out, size, first.normalized));
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = `far_${chunks[0]!.mesh.name}`;
    this.mesh.visible = false;
    this.mesh.userData.noShadow = true;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Take over from the chunks when all of them are coarse. Call after their level and visibility. */
  update(coarsest: number): void {
    const far = this.chunks.every((chunk) => chunk.currentLod === coarsest);
    this.mesh.visible = far && this.chunks.some((chunk) => chunk.mesh.visible);
    if (far) for (const chunk of this.chunks) chunk.mesh.visible = false;
  }
}
