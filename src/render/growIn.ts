/**
 * Small instanced pieces that would pop into view at some distance grow out of nothing instead, each by
 * its own distance from the camera. In the vertex shader: no crossfade, no discarded pixels (dear on
 * Apple's tiled GPUs), nothing to do per frame. Every instanced lit surface carries the lines (see
 * `waterOptics.ts`, which patches them in), so growing or not is a number and not another shader.
 */
import * as THREE from 'three';

/** In place of `project_vertex`, for Three's standard material. */
export const GROW_PARS = /* glsl */ `
#if defined(STANDARD) && defined(USE_INSTANCING)
  uniform vec2 uGrow;
#endif
`;
export const GROW = /* glsl */ `
#if defined(STANDARD) && defined(USE_INSTANCING)
  transformed *= 1.0 - smoothstep(uGrow.x, uGrow.y,
    distance((modelMatrix * instanceMatrix[3]).xyz, cameraPosition));
#endif
`;
/** What does not grow is full size to the end of the world. */
export const NO_GROW = new THREE.Vector2(1e8, 2e8);

/** Make `material` draw instances at full size within `fullM` and at no size from `goneM`. */
export function growIn<M extends THREE.Material>(material: M, fullM: number, goneM: number): M {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const range = { value: new THREE.Vector2(fullM, goneM) };
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uGrow = range;
  };
  material.customProgramCacheKey = () => key;
  return material;
}

const withDefaults = (m: THREE.Material): unknown =>
  (m as { defaultAttributeValues?: unknown }).defaultAttributeValues;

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
    Object.assign(twin, { defaultAttributeValues: withDefaults(material) });
    twins.set(range, growIn(twin, fullM, goneM));
  }
  return twin;
}
