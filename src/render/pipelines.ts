/**
 * Which shaders have been drawn with. On the first draw with one the driver builds a pipeline, for the
 * program, the blending and the way the vertices are laid out: tens of milliseconds for a lit surface on a
 * Mac. Every later draw of the same kind is free, whatever the object.
 */
import type * as THREE from 'three';

const drawn = new Set<string>();

/** Note an object that has just been drawn; true if any of it was of a new kind. */
export function noteDrawn(renderer: THREE.WebGLRenderer, object: THREE.Object3D): boolean {
  const { material, geometry } = object as THREE.Mesh;
  const many = object as THREE.InstancedMesh;
  let fresh = false;
  for (const m of [material].flat()) {
    const { currentProgram } = renderer.properties.get(m) as {
      currentProgram?: { id: number; getAttributes(): Record<string, unknown> };
    };
    if (!currentProgram) continue;
    const attributes: Record<string, THREE.BufferAttribute> = {
      ...(geometry.attributes as Record<string, THREE.BufferAttribute>),
    };
    if (many.isInstancedMesh) {
      attributes.instanceMatrix = many.instanceMatrix;
      if (many.instanceColor) attributes.instanceColor = many.instanceColor;
    }
    // Only what the shader reads.
    const layout = Object.keys(currentProgram.getAttributes())
      .sort()
      .map((name) => {
        const a = attributes[name];
        return a ? `${name}${a.itemSize}${a.array.constructor.name}${a.normalized}` : `${name}-`;
      });
    const key = [currentProgram.id, m.blending, m.transparent, m.colorWrite, ...layout].join('/');
    if (!drawn.has(key)) fresh = true;
    drawn.add(key);
  }
  return fresh;
}
