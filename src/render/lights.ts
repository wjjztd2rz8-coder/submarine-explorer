/**
 * The number of lights of each sort is part of every lit shader. So every scene has the same ones, lit
 * or dark: one sun, one sky, four points, and three spots of which one casts a shadow and one carries the
 * caustics. Then a boat or a fish has one shader wherever it is drawn, and the ones made for the first
 * picture serve every dive after it. A dark light costs a test per pixel (`compactLight.ts`).
 */
import * as THREE from 'three';
import type { GraphicsTier, WaterConfig } from '../core/Config.js';
import { atmosphereTier } from './Atmosphere.js';

/** Glows a site may light besides the boat's own. */
export const GLOW_LIGHT_POOL_SIZE = 3;

/** What the graphics tier leaves out. */
export interface LightSorts {
  shadows: boolean;
  caustics: boolean;
}

export const lightSorts = (water: WaterConfig, tier: GraphicsTier): LightSorts => ({
  shadows: water.lamp.shadowSize[tier] > 0,
  caustics: atmosphereTier(water, tier).causticsSize > 0,
});

/** The dive's lights, dark, for a scene that is not a dive. */
export class StageLights {
  readonly sun = new THREE.DirectionalLight(0xffffff, 0);
  readonly sky = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  /** A second sun: a spot with no fall-off that never leaves its cone. */
  readonly rim = new THREE.SpotLight(0xffffff, 0, 0, Math.PI / 2, 1, 0);
  readonly spill = new THREE.PointLight(0xffffff, 0);
  readonly key = new THREE.SpotLight(0xffffff, 0);
  private readonly web: THREE.DataTexture | null = null;
  private readonly all: THREE.Light[] = [this.sun, this.sky, this.rim, this.spill];

  constructor(scene: THREE.Scene, { shadows, caustics }: LightSorts) {
    const { key } = this;
    if (shadows) {
      key.castShadow = true;
      key.shadow.mapSize.set(1, 1);
      key.shadow.autoUpdate = false;
      key.shadow.needsUpdate = true;
    }
    this.all.push(key);
    if (caustics) {
      this.web = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      this.web.needsUpdate = true;
      const light = new THREE.SpotLight(0xffffff, 0);
      light.map = this.web;
      this.all.push(light);
    }
    for (let i = 0; i < GLOW_LIGHT_POOL_SIZE; i++) this.all.push(new THREE.PointLight(0xffffff, 0));
    for (const light of this.all) {
      scene.add(light);
      const { target } = light as THREE.SpotLight;
      if (target) scene.add(target);
    }
  }

  dispose(): void {
    for (const light of this.all) {
      (light as THREE.SpotLight).target?.removeFromParent();
      light.removeFromParent();
      light.dispose();
    }
    this.web?.dispose();
  }
}

/**
 * Give a mesh the vertex layout of an instanced one: a single copy of itself, in its own colours. Whether
 * something is drawn once or many times is otherwise a shader of its own.
 */
export function asMany(mesh: THREE.Mesh, coloured = true): void {
  const many = mesh as THREE.InstancedMesh;
  if (!many.isInstancedMesh) {
    Object.setPrototypeOf(many, THREE.InstancedMesh.prototype as object);
    (many as { isInstancedMesh: boolean }).isInstancedMesh = true;
    many.instanceMatrix = new THREE.InstancedBufferAttribute(
      new Float32Array(new THREE.Matrix4().elements),
      16,
    );
    many.instanceColor = null;
    many.morphTexture = null;
    many.count = 1;
    many.boundingBox = many.boundingSphere = null;
  }
  if (coloured && !many.instanceColor)
    many.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(many.instanceMatrix.count * 3).fill(1),
      3,
    );
}

/** `asMany` for every piece of a site that shares its surface with others. */
export function shareShaders(root: THREE.Object3D): void {
  root.traverse((o) => {
    const { material, isMesh } = o as THREE.Mesh;
    if (isMesh && !Array.isArray(material) && SHARED.test(material.name)) asMany(o as THREE.Mesh);
  });
}
const SHARED = /^(relic$|wreck-(steel|timber|wood)|plain$)/;

/**
 * Anything with a colour and nothing else: silt, fittings, far shapes, secrets, soft growth. One shader
 * for all of it, so colours come from the vertices (white where there are none) and both sides are drawn.
 */
export function plainSurface(
  o: Pick<THREE.MeshStandardMaterialParameters, 'color' | 'roughness' | 'metalness'>,
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    ...o,
    vertexColors: true,
    side: THREE.DoubleSide,
    shadowSide: THREE.BackSide,
  });
  m.name = 'plain';
  (m as unknown as { defaultAttributeValues: object }).defaultAttributeValues = {
    color: [1, 1, 1],
  };
  return m;
}
