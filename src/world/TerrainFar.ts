/**
 * Distant seabed in few draws. Neighbouring chunks that are all at their coarsest level draw as one
 * mesh holding the same triangles; a block with any nearer chunk draws its chunks one by one.
 */
import * as THREE from 'three';
import type { ChunkArrays, TerrainChunk } from './TerrainChunk.js';

/** A block's mesh as plain arrays. */
export interface FarArrays {
  /** Which chunks it stands in for. */
  members: number[];
  attributes: Array<{ name: string; size: number; array: Float32Array | Uint8Array }>;
  index: Uint16Array | Uint32Array;
}

export function farArrays(all: readonly ChunkArrays[], members: number[]): FarArrays {
  const chunks = members.map((i) => all[i]!);
  // Only the vertices the coarsest level uses.
  const kept: number[][] = [];
  const index: number[] = [];
  let total = 0;
  for (const chunk of chunks) {
    const at = new Map<number, number>();
    const list: number[] = [];
    for (const v of chunk.indices[chunk.indices.length - 1]!) {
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
  const gather = (
    name: string,
    size: number,
    of: (chunk: ChunkArrays) => Float32Array | Uint8Array,
  ): FarArrays['attributes'][number] => {
    const array = name === 'aCavity' ? new Uint8Array(total) : new Float32Array(total * size);
    let w = 0;
    chunks.forEach((chunk, c) => {
      const from = of(chunk);
      for (const v of kept[c]!) for (let i = 0; i < size; i++) array[w++] = from[v * size + i]!;
    });
    return { name, size, array };
  };
  return {
    members,
    attributes: [
      gather('position', 3, (c) => c.positions),
      gather('normal', 3, (c) => c.normals),
      gather('aCavity', 1, (c) => c.cavity),
      ...(chunks[0]!.colors ? [gather('color', 3, (c) => c.colors!)] : []),
    ],
    index: total > 65535 ? new Uint32Array(index) : new Uint16Array(index),
  };
}

export class TerrainFar {
  readonly mesh: THREE.Mesh;

  constructor(
    { attributes, index }: FarArrays,
    readonly chunks: readonly TerrainChunk[],
    material: THREE.Material,
  ) {
    const geometry = new THREE.BufferGeometry();
    for (const { name, size, array } of attributes)
      geometry.setAttribute(name, new THREE.BufferAttribute(array, size, name === 'aCavity'));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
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
