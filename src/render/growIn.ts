/**
 * Small instanced pieces that would pop into view at some distance grow out of nothing instead, each by
 * its own distance from the camera. In the vertex shader: no crossfade, no discarded pixels (dear on
 * Apple's tiled GPUs), nothing to do per frame.
 */
import * as THREE from 'three';

/** Make `material` draw instances at full size within `fullM` and at no size from `goneM`. */
export function growIn<M extends THREE.Material>(material: M, fullM: number, goneM: number): M {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const range = { value: new THREE.Vector2(fullM, goneM) };
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uGrow = range;
    shader.vertexShader = `uniform vec2 uGrow;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      `#ifdef USE_INSTANCING
  transformed *= 1.0 - smoothstep(uGrow.x, uGrow.y,
    distance((modelMatrix * instanceMatrix[3]).xyz, cameraPosition));
#endif
#include <project_vertex>`,
    )}`;
  };
  material.customProgramCacheKey = () => `${key}-grow`;
  return material;
}

const grown = new WeakMap<THREE.Material, Map<string, THREE.Material>>();

/** A twin of a shared material that grows in; the same twin for the same range. */
export function growingTwin(
  material: THREE.Material,
  fullM: number,
  goneM: number,
): THREE.Material {
  let twins = grown.get(material);
  if (!twins) grown.set(material, (twins = new Map()));
  const range = `${fullM}/${goneM}`;
  let twin = twins.get(range);
  if (!twin) {
    twin = material.clone();
    // clone() leaves these behind, and turns live uniforms into dead copies.
    twin.userData = material.userData;
    twin.onBeforeCompile = material.onBeforeCompile;
    twin.customProgramCacheKey = material.customProgramCacheKey;
    twins.set(range, growIn(twin, fullM, goneM));
  }
  return twin;
}
