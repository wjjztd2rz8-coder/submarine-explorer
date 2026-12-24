/**
 * One instanced mesh per species: the model geometry (built once per detail
 * level), its animated material and a per-instance `iLife` attribute
 * (phase, unused, glow) that the renderer rewrites each frame.
 */

import * as THREE from 'three';
import { buildSpeciesGeometry } from './models/index.js';
import { createLifeMaterial } from './models/material.js';
import type { SpeciesDef } from './types.js';

export interface SpeciesMesh {
  def: SpeciesDef;
  /** The always-on glow this species carries in the dark (0 for most). */
  baseGlow: number;
  /** The material's `uBaseGlow` uniform (scaled by how dark the water is). */
  glowUniform: { value: number };
  mesh: THREE.InstancedMesh;
  life: THREE.InstancedBufferAttribute;
  capacity: number;
  /** The same animals from afar, in the lowest detail; null when that saves too little. */
  far: { mesh: THREE.InstancedMesh; life: THREE.InstancedBufferAttribute } | null;
}

/** Lighter models than this draw the same at any distance. */
const FAR_MIN_TRIANGLES = 1500;

const triangles = (g: THREE.BufferGeometry): number =>
  (g.index ? g.index.count : g.getAttribute('position').count) / 3;

export function createSpeciesMesh(
  def: SpeciesDef,
  detail: 0 | 1 | 2,
  capacity: number,
  withFar = false,
): SpeciesMesh {
  const geometry = buildSpeciesGeometry(def.model, def.look, def.size, detail);
  const look = def.look;
  const num = (k: string, d: number): number =>
    typeof look[k] === 'number' ? (look[k] as number) : d;
  const baseGlow = def.glow === 'steady' ? 0.9 : def.glow === 'photophores' ? 0.55 : 0;
  const material = createLifeMaterial({
    mode: def.anim,
    amp: def.amp,
    len: def.size,
    drawn: def.size * def.visScale,
    wave: num('wave', 4.5),
    vertical: def.vertical === true,
    glowColor: def.glowColor,
    baseGlow,
    tintGlow: look.tintGlow === true,
    translucent: typeof look.translucent === 'number' ? look.translucent : undefined,
    roughness: num('rough', 0.5),
    metalness: num('metal', 0.05),
  });
  const instanced = (
    shape: THREE.BufferGeometry,
  ): { mesh: THREE.InstancedMesh; life: THREE.InstancedBufferAttribute } => {
    const life = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    life.setUsage(THREE.DynamicDrawUsage);
    shape.setAttribute('iLife', life);
    const mesh = new THREE.InstancedMesh(shape, material, capacity);
    mesh.name = `life:${def.id}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    return { mesh, life };
  };
  const { mesh, life } = instanced(geometry);
  const far =
    withFar && detail > 0 && triangles(geometry) > FAR_MIN_TRIANGLES
      ? instanced(buildSpeciesGeometry(def.model, def.look, def.size, 0))
      : null;
  const uniforms = material.userData.life as { uBaseGlow: { value: number } };
  return { def, baseGlow, glowUniform: uniforms.uBaseGlow, mesh, life, capacity, far };
}

export function disposeSpeciesMesh(m: SpeciesMesh): void {
  m.mesh.geometry.dispose();
  (m.mesh.material as THREE.Material).dispose();
  m.mesh.dispose();
  m.far?.mesh.geometry.dispose();
  m.far?.mesh.dispose();
}
